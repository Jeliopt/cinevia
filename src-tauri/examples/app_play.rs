// Reproduce de verdad dentro de una ventana Win32, por la misma ruta que usa
// la app: motor → servidor con rangos → Player (mpv con --wid) → estado.
// Al final hace una captura de la ventana para comprobar que hay imagen.
//   cargo run --example app_play [imdbId]
use anyhow::{anyhow, Context};
use cinevia_lib::player::Player;
use cinevia_lib::ranking::{self, Prefs};
use cinevia_lib::streamer::Streamer;
use cinevia_lib::torrent::Engine;
use std::ffi::c_void;
use std::ptr::{null, null_mut};
use std::sync::Arc;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Graphics::Gdi::COLOR_WINDOW;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, GetClientRect, GetWindowRect, RegisterClassW, ShowWindow,
    CW_USEDEFAULT, SW_SHOW, WNDCLASSW, WS_OVERLAPPEDWINDOW, WS_VISIBLE,
};

const DEFAULT_ID: &str = "tt0111161";

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn mpv() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("mpv")
        .join("mpv.exe")
}

unsafe fn make_window() -> HWND {
    let class = wide("CineviaPlayProbe");
    let title = wide("Cinevia — prueba de reproducción");
    let instance = GetModuleHandleW(null());

    let mut wc: WNDCLASSW = std::mem::zeroed();
    wc.lpfnWndProc = Some(DefWindowProcW);
    wc.hInstance = instance;
    wc.lpszClassName = class.as_ptr();
    wc.hbrBackground = (COLOR_WINDOW as usize + 1) as *mut c_void;
    RegisterClassW(&wc);

    let hwnd = CreateWindowExW(
        0,
        class.as_ptr(),
        title.as_ptr(),
        WS_OVERLAPPEDWINDOW | WS_VISIBLE,
        CW_USEDEFAULT,
        CW_USEDEFAULT,
        1280,
        800,
        null_mut(),
        null_mut(),
        instance,
        null(),
    );
    ShowWindow(hwnd, SW_SHOW);
    hwnd
}

fn shot(hwnd: HWND, path: &str) -> anyhow::Result<()> {
    unsafe {
        let mut rect = std::mem::zeroed();
        GetWindowRect(hwnd, &mut rect);
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w < 100 || h < 100 {
            return Err(anyhow!("ventana sin tamaño"));
        }
        // Bitmap de 32 bits compatible con la pantalla.
        let screen = windows_sys::Win32::Graphics::Gdi::GetDC(null_mut());
        let bmp = windows_sys::Win32::Graphics::Gdi::CreateCompatibleBitmap(screen, w, h);
        let mem = windows_sys::Win32::Graphics::Gdi::CreateCompatibleDC(screen);
        let old = windows_sys::Win32::Graphics::Gdi::SelectObject(mem, bmp as *mut c_void);
        windows_sys::Win32::Graphics::Gdi::BitBlt(
            mem,
            0,
            0,
            w,
            h,
            screen,
            rect.left,
            rect.top,
            windows_sys::Win32::Graphics::Gdi::SRCCOPY,
        );

        // Volcar a PNG con GDI+ no está disponible: se guarda como BMP crudo.
        let mut info: windows_sys::Win32::Graphics::Gdi::BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize =
            std::mem::size_of::<windows_sys::Win32::Graphics::Gdi::BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = 0;

        let mut buffer = vec![0u8; (w * h * 4) as usize];
        windows_sys::Win32::Graphics::Gdi::GetDIBits(
            mem,
            bmp,
            0,
            h as u32,
            buffer.as_mut_ptr() as *mut c_void,
            &mut info,
            windows_sys::Win32::Graphics::Gdi::DIB_RGB_COLORS,
        );

        windows_sys::Win32::Graphics::Gdi::SelectObject(mem, old);
        windows_sys::Win32::Graphics::Gdi::DeleteObject(bmp as *mut c_void);
        windows_sys::Win32::Graphics::Gdi::DeleteDC(mem);
        windows_sys::Win32::Graphics::Gdi::ReleaseDC(null_mut(), screen);

        // Cabecera BMP de 54 bytes sobre los píxeles BGRA.
        let size = (buffer.len() + 54) as u32;
        let mut out = Vec::with_capacity(size as usize);
        out.extend_from_slice(b"BM");
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&[0, 0, 0, 0]);
        out.extend_from_slice(&54u32.to_le_bytes());
        out.extend_from_slice(&40u32.to_le_bytes());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&(-h).to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&32u16.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&buffer.len().to_le_bytes());
        out.extend_from_slice(&[0u8; 16]);
        out.extend_from_slice(&buffer);
        std::fs::write(path, out)?;

        // Señal de vida: contar píxeles que no son negro puro.
        let bright = buffer
            .chunks_exact(4)
            .filter(|px| px[0] as u32 + px[1] as u32 + px[2] as u32 > 60)
            .count();
        println!(
            "  captura: {}x{}  píxeles con luz: {:.1}%",
            w,
            h,
            bright as f64 * 100.0 / (w * h) as f64
        );
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let imdb = std::env::args().nth(1).unwrap_or_else(|| DEFAULT_ID.to_string());

    println!("== 1. resolver ==");
    let url = format!("https://torrentio.strem.fun/stream/movie/{imdb}.json");
    let raw: serde_json::Value = reqwest::get(&url).await?.json().await?;
    let prefs = Prefs {
        audio_lang: "es".into(),
        wanted_resolution: "1080p".into(),
        allow_cam: false,
    };
    let ranked = ranking::rank(&raw, &prefs);
    let candidate = ranked
        .iter()
        .find(|c| c.kind == "torrent" && c.info_hash.is_some())
        .cloned()
        .context("sin torrents utilizables")?;
    println!("  elegido: {}", candidate.resolution.clone().unwrap_or_default());

    println!("== 2. motor y torrent ==");
    let base = std::env::temp_dir().join("cinevia-app-play");
    let engine = Arc::new(Engine::start(base.join("cache"), false).await?);
    let hash = candidate.info_hash.clone().unwrap();
    let idx = candidate.file_idx.unwrap_or(0);
    let handle = engine.ensure(&hash, Some(vec![idx]), None, true).await?;
    let files = engine.files(&handle, Duration::from_secs(60)).await?;
    let (_, name, len) = files
        .iter()
        .find(|(i, _, _)| *i == idx)
        .cloned()
        .context("archivo inexistente")?;
    println!("  {name}  ({} MB)", len / 1_048_576);

    println!("== 2b. abriendo FileStream directo ==");
    let t0 = Instant::now();
    let mut probe = engine.stream(&handle, idx).await?;
    println!("  stream() en {:.2}s", t0.elapsed().as_secs_f32());
    use tokio::io::AsyncReadExt;
    let mut buf = vec![0u8; 65_536];
    let n = probe.read(&mut buf).await?;
    println!("  primera lectura: {n} bytes a los {:.2}s", t0.elapsed().as_secs_f32());

    println!("== 3. servidor con rangos ==");
    let streamer = Arc::new(Streamer::start(engine.clone()).await?);
    let key = format!("app-{idx}");
    streamer.register(&key, handle.clone(), idx, len, &name);
    let stream_url = streamer.url(&key);
    println!("  {stream_url}");

    println!("== 4. ventana y reproductor ==");
    let hwnd = unsafe { make_window() };
    if hwnd.is_null() {
        return Err(anyhow!("no se pudo crear la ventana"));
    }

    let log = std::env::temp_dir().join("cinevia-mpv.log");
    let _ = std::fs::remove_file(&log);
    let player = Player::new(mpv(), Some(log.clone()));
    player.set_parent(hwnd as i64);
    let (w, h) = unsafe {
        let mut r = std::mem::zeroed();
        GetClientRect(hwnd, &mut r);
        (r.right - r.left, r.bottom - r.top)
    };
    player.layout(0, 0, w, h);
    println!("  superficie: {w}x{h} en hwnd {hwnd:?}");

    player.load(&stream_url, 0.0).await?;
    println!("  mpv lanzado; esperando posición…");

    let started = Instant::now();
    let mut last = -1.0f64;
    let mut advanced = false;
    while started.elapsed() < Duration::from_secs(75) {
        let status = player.status().await;
        if status.active && (status.position - last).abs() > 0.5 {
            last = status.position;
            println!(
                "  t={:>6.1}s / {:>6.1}s  buffer={:.1}s  pausa={}",
                status.position, status.duration, status.buffer_seconds, status.paused
            );
        }
        if status.position > 6.0 {
            advanced = true;
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }

    println!("== 5. captura de la ventana ==");
    let path = std::env::temp_dir().join("cinevia-app-play.bmp");
    shot(hwnd, &path.to_string_lossy())?;
    println!("  {}", path.display());

    player.stop().await;
    player.shutdown();

    if !advanced {
        println!("\n--- log de mpv ---");
        if let Ok(text) = std::fs::read_to_string(&log) {
            println!("{}", text.chars().take(4000).collect::<String>());
        } else {
            println!("(no se escribió log)");
        }
        return Err(anyhow!(
            "el reproductor no avanzó: mpv no está pintando en la ventana"
        ));
    }

    println!("\nOK: vídeo reproduciéndose dentro de una ventana real.");
    Ok(())
}
