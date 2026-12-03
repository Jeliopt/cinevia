use anyhow::{anyhow, Context};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use super::{PlayerStatus, Track};

use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, RegisterClassW, SetWindowPos, ShowWindow, SWP_NOACTIVATE,
    SWP_SHOWWINDOW, SW_HIDE, SW_SHOW, WNDCLASSW, WS_CHILD, WS_CLIPCHILDREN, WS_VISIBLE,
};

#[derive(Debug, Clone)]
struct Conn {
    writer: mpsc::Sender<String>,
}

pub struct Player {
    mpv_path: PathBuf,
    log_path: Option<PathBuf>,
    pipe: String,
    child: Mutex<Option<Child>>,
    conn: Mutex<Option<Conn>>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    counter: AtomicU64,
    video_hwnd: AtomicI64,
    parent_hwnd: AtomicI64,
    rect: Mutex<(i32, i32, i32, i32)>,
    audio_lang: Mutex<String>,
    sub_lang: Mutex<String>,
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn ensure_video_window(parent: HWND) -> HWND {
    let class = wide("CineviaVideoPane");
    let instance = GetModuleHandleW(std::ptr::null());

    let mut wc: WNDCLASSW = std::mem::zeroed();
    wc.lpfnWndProc = Some(DefWindowProcW);
    wc.hInstance = instance;
    wc.lpszClassName = class.as_ptr();
    // Registrar dos veces devuelve 0 en la segunda: no es un error real.
    RegisterClassW(&wc);

    CreateWindowExW(
        0,
        class.as_ptr(),
        class.as_ptr(),
        WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN,
        0,
        0,
        16,
        16,
        parent,
        std::ptr::null_mut(),
        instance,
        std::ptr::null(),
    )
}

impl Player {
    pub fn new(mpv_path: PathBuf, log_path: Option<PathBuf>) -> Self {
        let pipe = format!(
            "\\\\.\\pipe\\cinevia-mpv-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        );

        Self {
            mpv_path,
            log_path,
            pipe,
            child: Mutex::new(None),
            conn: Mutex::new(None),
            pending: Arc::new(Mutex::new(HashMap::new())),
            counter: AtomicU64::new(1),
            video_hwnd: AtomicI64::new(0),
            parent_hwnd: AtomicI64::new(0),
            rect: Mutex::new((0, 0, 16, 16)),
            audio_lang: Mutex::new("es".into()),
            sub_lang: Mutex::new("es".into()),
        }
    }

    pub fn set_languages(&self, audio: &str, subs: &str) {
        *self.audio_lang.lock().unwrap_or_else(|e| e.into_inner()) = audio.to_string();
        *self.sub_lang.lock().unwrap_or_else(|e| e.into_inner()) = subs.to_string();
    }

    pub fn set_parent(&self, hwnd: i64) {
        self.parent_hwnd.store(hwnd, Ordering::Relaxed);
    }

    /// Crea (una sola vez) la superficie nativa donde mpv dibuja. Es una
    /// ventana hija: el vídeo queda por encima del webview, así que la barra
    /// de controles tiene que vivir fuera de su rectángulo.
    pub fn ensure_surface(&self) -> i64 {
        let existing = self.video_hwnd.load(Ordering::Relaxed);
        if existing != 0 {
            return existing;
        }
        let parent = self.parent_hwnd.load(Ordering::Relaxed) as HWND;
        if parent.is_null() {
            return 0;
        }
        let hwnd = unsafe { ensure_video_window(parent) };
        let value = hwnd as i64;
        self.video_hwnd.store(value, Ordering::Relaxed);
        value
    }

    pub async fn layout(&self, x: i32, y: i32, width: i32, height: i32) {
        *self.rect.lock().unwrap_or_else(|e| e.into_inner()) = (x, y, width, height);
        let hwnd = self.ensure_surface();
        if hwnd == 0 {
            return;
        }
        unsafe {
            SetWindowPos(
                hwnd as HWND,
                std::ptr::null_mut(),
                x,
                y,
                width.max(16),
                height.max(16),
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }

    pub async fn show_surface(&self, visible: bool) {
        self.set_surface_visible(visible);
    }

    fn set_surface_visible(&self, visible: bool) {
        let hwnd = self.video_hwnd.load(Ordering::Relaxed);
        if hwnd == 0 {
            return;
        }
        unsafe {
            ShowWindow(hwnd as HWND, if visible { SW_SHOW } else { SW_HIDE });
        }
    }

    fn spawn_process(&self) -> anyhow::Result<()> {
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_some() {
            return Ok(());
        }

        let surface = self.ensure_surface();
        if surface == 0 {
            return Err(anyhow!("la ventana del reproductor no existe todavía"));
        }

        let audio = self
            .audio_lang
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let subs = self
            .sub_lang
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();

        let alang = if audio == "es" {
            "spa,es,es-MX,es-ES,lat,eng".to_string()
        } else if audio == "en" {
            "eng,en,spa,es".to_string()
        } else {
            format!("{audio},spa,es,eng")
        };
        let slang = if subs == "none" {
            "no".to_string()
        } else if subs == "es" {
            "spa,es,es-MX,es-ES".to_string()
        } else {
            format!("{subs},spa,es")
        };

        let mut args: Vec<String> = vec![
            format!("--wid={surface}"),
            format!("--input-ipc-server={}", self.pipe),
            "--idle=yes".into(),
            "--keep-open=no".into(),
            "--osc=no".into(),
            "--input-default-bindings=no".into(),
            "--input-vo-keyboard=no".into(),
            "--vo=gpu-next".into(),
            "--gpu-api=d3d11".into(),
            "--d3d11-flip=yes".into(),
            "--hwdec=auto-safe".into(),
            "--video-sync=display-resample".into(),
            "--cache=yes".into(),
            "--demuxer-max-bytes=512MiB".into(),
            "--demuxer-max-back-bytes=256MiB".into(),
            "--demuxer-readahead-secs=60".into(),
            "--hr-seek=yes".into(),
            "--hr-seek-framedrop=yes".into(),
            "--force-seekable=yes".into(),
            "--sub-auto=fuzzy".into(),
            "--osd-level=0".into(),
            if self.log_path.is_some() {
                "--msg-level=all=info".into()
            } else {
                "--msg-level=all=warn".into()
            },
            "--user-agent=Cinevia/0.1".into(),
            format!("--alang={alang}"),
            format!("--slang={slang}"),
        ];
        args.push("--force-window=no".into());
        args.push("--no-config".into());
        args.push("--terminal=no".into());

        // `--log-file` escribe directo a disco: sobrevive a que matemos mpv.
        if let Some(path) = &self.log_path {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            args.push(format!("--log-file={}", path.to_string_lossy()));
            args.push("--msg-level=all=v".into());
        }
        args.shrink_to_fit();

        let child = Command::new(&self.mpv_path)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(self.log_stdio())
            .stderr(self.log_stdio())
            .spawn()
            .context("no se pudo lanzar mpv")?;

        *guard = Some(child);
        Ok(())
    }

    fn log_stdio(&self) -> Stdio {
        // Sin esto, cuando mpv falla no queda rastro de nada: la pantalla se
        // queda negra y no hay forma de saber si fue el vídeo, el audio o la
        // ventana.
        let Some(path) = &self.log_path else {
            return Stdio::null();
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::OpenOptions::new().create(true).append(true).open(path) {
            Ok(file) => match file.try_clone() {
                Ok(clone) => Stdio::from(clone),
                Err(_) => Stdio::null(),
            },
            Err(_) => Stdio::null(),
        }
    }

    async fn connect(&self) -> anyhow::Result<()> {
        {
            let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
            if conn.is_some() {
                return Ok(());
            }
        }

        let mut stream = None;
        for _ in 0..80 {
            match tokio::net::windows::named_pipe::ClientOptions::new().open(&self.pipe) {
                Ok(client) => {
                    stream = Some(client);
                    break;
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
            }
        }
        let stream = stream.ok_or_else(|| anyhow!("mpv no abrió el canal de control"))?;

        let (read_half, mut write_half) = tokio::io::split(stream);
        let (tx, mut rx) = mpsc::channel::<String>(64);

        let pending = self.pending.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(read_half).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(value) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if let Some(id) = value.get("request_id").and_then(Value::as_u64) {
                    let sender = pending
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&id);
                    if let Some(sender) = sender {
                        let _ = sender.send(value);
                    }
                }
            }
        });

        tokio::spawn(async move {
            while let Some(payload) = rx.recv().await {
                if write_half.write_all(payload.as_bytes()).await.is_err() {
                    break;
                }
                if write_half.write_all(b"\n").await.is_err() {
                    break;
                }
                let _ = write_half.flush().await;
            }
        });

        let mut conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        *conn = Some(Conn { writer: tx });
        Ok(())
    }

    async fn request(&self, command: Value) -> anyhow::Result<Value> {
        let id = self.counter.fetch_add(1, Ordering::Relaxed);
        let payload = json!({ "command": command, "request_id": id }).to_string();

        let (tx, rx) = oneshot::channel();
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, tx);

        // El guard del Mutex no puede vivir a través del await: el futuro
        // dejaría de ser Send y Tauri no podría moverlo entre hilos.
        let sender = {
            let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
            conn.as_ref().map(|inner| inner.writer.clone())
        };
        let sender = sender.ok_or_else(|| anyhow!("sin conexión con el reproductor"))?;
        sender
            .send(payload)
            .await
            .map_err(|_| anyhow!("el reproductor cerró el canal"))?;

        match tokio::time::timeout(Duration::from_secs(5), rx).await {
            Ok(Ok(value)) => Ok(value),
            _ => Err(anyhow!("el reproductor no respondió")),
        }
    }

    pub async fn ensure_running(&self) -> anyhow::Result<()> {
        self.spawn_process()?;
        self.connect().await
    }

    pub async fn load(
        &self,
        url: &str,
        start_at: f64,
        headers: &[(String, String)],
    ) -> anyhow::Result<()> {
        self.ensure_running().await?;
        let (x, y, w, h) = *self.rect.lock().unwrap_or_else(|e| e.into_inner());
        self.layout(x, y, w, h).await;
        self.show_surface(true).await;

        // Los hosters piden Referer/User-Agent y sin ellos devuelven 403. Se
        // limpia siempre: una cabecera vieja no debe viajar al siguiente archivo.
        let fields = headers
            .iter()
            .map(|(name, value)| format!("{name}: {value}"))
            .collect::<Vec<_>>()
            .join(",");
        let _ = self
            .request(json!(["set_property", "http-header-fields", fields]))
            .await;

        let reply = self.request(json!(["loadfile", url, "replace"])).await?;
        if let Some(error) = reply.get("error").and_then(Value::as_str) {
            if error != "success" {
                return Err(anyhow!("mpv rechazó el archivo: {error}"));
            }
        }
        tokio::time::sleep(Duration::from_millis(180)).await;
        if start_at > 1.0 {
            let _ = self
                .request(json!(["seek", start_at, "absolute"]))
                .await;
        }
        let _ = self.request(json!(["set_property", "pause", false])).await;
        self.apply_languages().await;
        Ok(())
    }

    async fn apply_languages(&self) {
        let Ok(value) = self
            .request(json!(["get_property", "track-list"]))
            .await
        else {
            return;
        };
        let Some(tracks) = value.get("data").and_then(Value::as_array) else {
            return;
        };

        let audio = self
            .audio_lang
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let subs = self
            .sub_lang
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();

        let pick = |kind: &str, lang: &str| -> Option<i64> {
            let mut fallback = None;
            for track in tracks {
                if track.get("type").and_then(Value::as_str) != Some(kind) {
                    continue;
                }
                let id = track.get("id").and_then(Value::as_i64)?;
                let track_lang = track
                    .get("lang")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if fallback.is_none() {
                    fallback = Some(id);
                }
                let hit = match lang {
                    "es" => track_lang.starts_with("es") || track_lang == "spa",
                    "en" => track_lang.starts_with("en") || track_lang == "eng",
                    "" => false,
                    other => track_lang.starts_with(other),
                };
                if hit {
                    return Some(id);
                }
            }
            fallback
        };

        if audio != "original" {
            if let Some(id) = pick("audio", &audio) {
                let _ = self.request(json!(["set_property", "aid", id])).await;
            }
        }
        if subs != "none" {
            if let Some(id) = pick("sub", &subs) {
                let _ = self.request(json!(["set_property", "sid", id])).await;
            }
        }
    }

    pub async fn pause(&self, paused: bool) -> anyhow::Result<()> {
        self.request(json!(["set_property", "pause", paused])).await?;
        Ok(())
    }

    pub async fn seek(&self, position: f64) -> anyhow::Result<()> {
        self.request(json!(["seek", position, "absolute"]))
            .await?;
        Ok(())
    }

    pub async fn set_property(&self, name: &str, value: Value) -> anyhow::Result<()> {
        self.request(json!(["set_property", name, value])).await?;
        Ok(())
    }

    async fn get(&self, name: &str) -> Option<Value> {
        let value = self.request(json!(["get_property", name])).await.ok()?;
        value.get("data").cloned()
    }

    pub async fn status(&self) -> PlayerStatus {
        let connected = {
            let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
            conn.is_some()
        };
        if !connected {
            return PlayerStatus::default();
        }

        let position = self.get("time-pos").await.and_then(|v| v.as_f64());
        let duration = self.get("duration").await.and_then(|v| v.as_f64());
        let paused = self.get("pause").await.and_then(|v| v.as_bool());
        let title = self
            .get("media-title")
            .await
            .and_then(|v| v.as_str().map(str::to_string));
        let buffer = self
            .get("demuxer-cache-duration")
            .await
            .and_then(|v| v.as_f64());
        let audio_track = self
            .get("current-tracks/audio/lang")
            .await
            .and_then(|v| v.as_str().map(str::to_string));
        let sub_track = self
            .get("current-tracks/sub/lang")
            .await
            .and_then(|v| v.as_str().map(str::to_string));

        PlayerStatus {
            active: position.is_some(),
            position: position.unwrap_or(0.0),
            duration: duration.unwrap_or(0.0),
            paused: paused.unwrap_or(false),
            title,
            audio_track,
            sub_track,
            buffer_seconds: buffer.unwrap_or(0.0),
        }
    }

    pub async fn tracks(&self) -> Vec<Track> {
        let Ok(value) = self.request(json!(["get_property", "track-list"])).await else {
            return Vec::new();
        };
        let Some(list) = value.get("data").and_then(Value::as_array) else {
            return Vec::new();
        };

        let mut out = Vec::new();
        for track in list {
            let kind = track.get("type").and_then(Value::as_str).unwrap_or("");
            if kind != "audio" && kind != "sub" {
                continue;
            }
            let Some(id) = track.get("id").and_then(Value::as_i64) else {
                continue;
            };
            out.push(Track {
                id,
                kind: kind.to_string(),
                lang: track
                    .get("lang")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                title: track
                    .get("title")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                codec: track
                    .get("codec")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                selected: track
                    .get("selected")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            });
        }
        out
    }

    /// `id` 0 desactiva la pista en mpv (sin audio o sin subtítulos).
    pub async fn set_track(&self, kind: &str, id: i64) -> anyhow::Result<()> {
        let property = if kind == "audio" { "aid" } else { "sid" };
        self.request(json!(["set_property", property, id])).await?;
        Ok(())
    }

    pub async fn stop(&self) {
        let _ = self.request(json!(["stop"])).await;
        self.show_surface(false).await;
    }

    pub fn shutdown(&self) {
        if let Some(mut child) = self
            .child
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
        {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.set_surface_visible(false);
    }
}
