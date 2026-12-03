use crate::net::NetWatch;
use crate::store::Db;
use crate::torrent::{Engine, DOWNLOAD_METADATA_LIMIT};
use crate::wake::Awake;
use anyhow::anyhow;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const MAX_ACTIVE: usize = 2;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRow {
    pub id: i64,
    pub media_id: String,
    pub video_id: Option<String>,
    pub title: String,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub state: String,
    pub bytes_done: u64,
    pub size_bytes: u64,
    pub path: Option<String>,
    pub error: Option<String>,
}

pub struct Job {
    pub id: i64,
    pub info_hash: String,
    pub file_idx: usize,
    pub folder: String,
}

fn find_matching(root: &Path, wanted: &str, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            find_matching(&path, wanted, depth + 1, out);
        } else if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case(wanted))
        {
            out.push(path);
        }
    }
}

/// Busca el archivo terminado en disco. librqbit mete los torrents de varios
/// archivos en una subcarpeta con el nombre del torrent, así que la ruta
/// exacta no se puede componer a mano: se comprueba y, si no está, se busca.
pub fn resolve_path(folder: &str, relative: &str) -> Option<String> {
    let root = PathBuf::from(folder);
    let direct = root.join(relative);
    if direct.is_file() {
        return Some(direct.to_string_lossy().to_string());
    }
    let wanted = Path::new(relative)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(relative);
    let mut found = Vec::new();
    find_matching(&root, wanted, 0, &mut found);
    found
        .into_iter()
        .max_by_key(|p| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0))
        .map(|p| p.to_string_lossy().to_string())
}

pub struct Downloads {
    engine: Arc<Engine>,
    db: Arc<Db>,
    net: NetWatch,
    awake: Arc<Awake>,
    active: Mutex<HashSet<i64>>,
}

impl Downloads {
    pub fn new(engine: Arc<Engine>, db: Arc<Db>, net: NetWatch, awake: Arc<Awake>) -> Self {
        Self {
            engine,
            db,
            net,
            awake,
            active: Mutex::new(HashSet::new()),
        }
    }

    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        // Fuera de un contexto de runtime: setup corre en el hilo principal.
        tauri::async_runtime::spawn(async move {
            loop {
                me.pump().await;
                tokio::time::sleep(Duration::from_millis(900)).await;
            }
        });
    }

    fn running(&self) -> usize {
        self.active.lock().unwrap_or_else(|e| e.into_inner()).len()
    }

    async fn pump(self: &Arc<Self>) {
        // Con datos móviles y el ahorro activado no se arrancan trabajos
        // nuevos; los que ya están en marcha terminan sin cortar el archivo.
        if self.net.metered() && !self.db.get_bool("allow_metered", false) {
            return;
        }

        let free = MAX_ACTIVE.saturating_sub(self.running());
        if free == 0 {
            return;
        }

        let Ok(jobs) = self.db.pending_downloads(free) else {
            return;
        };

        for job in jobs {
            {
                let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
                if !active.insert(job.id) {
                    continue;
                }
            }
            let me = self.clone();
            tauri::async_runtime::spawn(async move {
                me.run_job(job).await;
            });
        }
    }

    async fn run_job(self: Arc<Self>, job: Job) {
        // Mientras el trabajo viva, el proceso no se puede congelar: en Android
        // eso significa un servicio en primer plano.
        self.awake.acquire().await;
        let result = self.run_inner(&job).await;

        match result {
            Ok(path) => {
                let _ = self.db.finish_download(job.id, path.as_deref());
            }
            Err(error) => {
                let _ = self.db.fail_download(job.id, &error.to_string());
            }
        }

        self.active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&job.id);
        self.awake.release().await;
    }

    async fn run_inner(&self, job: &Job) -> anyhow::Result<Option<String>> {
        let folder = PathBuf::from(&job.folder);
        std::fs::create_dir_all(&folder)?;

        let handle = self
            .engine
            .ensure(&job.info_hash, Some(vec![job.file_idx]), Some(folder.clone()), true)
            .await?;

        self.db
            .set_download_state(job.id, "downloading", None, None)?;

        let mut last_total = 0u64;
        let mut paused_by_metered = false;
        loop {
            // Si la conexión pasa a datos móviles y el usuario no lo permite,
            // se pausa el torrent (no se descarta): al volver el WiFi sigue
            // donde estaba, con el archivo parcial intacto.
            let blocked = self.net.metered() && !self.db.get_bool("allow_metered", false);
            if blocked && !paused_by_metered {
                self.engine.pause(&handle).await;
                let _ = self.db.set_download_state(job.id, "paused", None, None);
                paused_by_metered = true;
            } else if !blocked && paused_by_metered {
                self.engine.unpause(&handle).await;
                let _ = self.db.set_download_state(job.id, "downloading", None, None);
                paused_by_metered = false;
            }

            if blocked {
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }

            let (done, total, finished) = self.engine.progress(&handle);
            if total > 0 {
                last_total = total;
                self.db.update_download_progress(job.id, done, total)?;
            }
            if finished {
                break;
            }
            tokio::time::sleep(Duration::from_millis(900)).await;
        }

        let files = self.engine.files(&handle, DOWNLOAD_METADATA_LIMIT).await?;
        let relative = files
            .into_iter()
            .find(|(idx, _, _)| *idx == job.file_idx)
            .map(|(_, name, _)| name)
            .ok_or_else(|| anyhow!("el archivo descargado ya no está en el torrent"))?;

        let path = resolve_path(&job.folder, &relative);
        let final_size = path
            .as_deref()
            .and_then(|p| std::fs::metadata(p).ok())
            .map(|m| m.len())
            .unwrap_or(last_total);

        self.db.update_download_progress(job.id, final_size, final_size)?;
        Ok(path)
    }
}
