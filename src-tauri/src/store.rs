use crate::error::Result;
use serde_json::Value;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS addons (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    url           TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    manifest_json TEXT NOT NULL,
    added_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS http_cache (
    key        TEXT PRIMARY KEY,
    payload    TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS progress (
    media_id   TEXT NOT NULL,
    video_id   TEXT NOT NULL,
    position   REAL NOT NULL,
    duration   REAL NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (media_id, video_id)
);

CREATE TABLE IF NOT EXISTS watchlist (
    media_id     TEXT PRIMARY KEY,
    media_type   TEXT NOT NULL,
    name         TEXT NOT NULL,
    poster       TEXT,
    backdrop     TEXT,
    release_info TEXT,
    added_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS downloads (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id     TEXT NOT NULL,
    video_id     TEXT,
    title        TEXT NOT NULL,
    season       INTEGER,
    episode      INTEGER,
    info_hash    TEXT,
    file_idx     INTEGER,
    size_bytes   INTEGER NOT NULL DEFAULT 0,
    bytes_done   INTEGER NOT NULL DEFAULT 0,
    state        TEXT NOT NULL DEFAULT 'queued',
    candidate    TEXT,
    folder       TEXT,
    path         TEXT,
    error        TEXT,
    created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_downloads_state ON downloads(state);
"#;

pub struct Db {
    conn: Mutex<rusqlite::Connection>,
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = rusqlite::Connection::open(path)?;
        // WAL: lecturas concurrentes mientras la UI escribe progreso.
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.execute_batch(SCHEMA)?;
        // Bases creadas en la fase 1: se les añaden las columnas nuevas sin
        // perder lo que el usuario ya tenga descargado.
        let _ = conn.execute("ALTER TABLE downloads ADD COLUMN folder TEXT", []);
        let _ = conn.execute("ALTER TABLE downloads ADD COLUMN path TEXT", []);
        // El progreso empezó guardando solo posición; para pintar "Continuar"
        // hace falta saber qué título era sin volver a pedir la ficha.
        let _ = conn.execute("ALTER TABLE progress ADD COLUMN name TEXT", []);
        let _ = conn.execute("ALTER TABLE progress ADD COLUMN poster TEXT", []);
        let _ = conn.execute("ALTER TABLE progress ADD COLUMN backdrop TEXT", []);
        let _ = conn.execute("ALTER TABLE progress ADD COLUMN media_type TEXT", []);
        let _ = conn.execute("ALTER TABLE progress ADD COLUMN season INTEGER", []);
        let _ = conn.execute("ALTER TABLE progress ADD COLUMN episode INTEGER", []);
        // Una descarga pausada por datos móviles no se pierde al cerrar la app:
        // vuelve a la cola y solo arranca cuando la red lo permite.
        let _ = conn.execute(
            "UPDATE downloads SET state = 'queued' WHERE state = 'paused'",
            [],
        );
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    // Un panic dentro de un command no debe envenenar la base para el resto
    // de la sesión: se recupera el guard en vez de propagar el panic.
    fn lock(&self) -> MutexGuard<'_, rusqlite::Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn get_setting(&self, key: &str) -> Option<String> {
        self.lock()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get::<_, String>(0)
            })
            .ok()
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.lock().execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![key, value],
        )?;
        Ok(())
    }

    pub fn get_bool(&self, key: &str, default: bool) -> bool {
        match self.get_setting(key) {
            Some(v) => v == "1" || v.eq_ignore_ascii_case("true"),
            None => default,
        }
    }

    pub fn cache_get(&self, key: &str, ttl_secs: i64) -> Option<Value> {
        let conn = self.lock();
        let row = conn
            .query_row(
                "SELECT payload, fetched_at FROM http_cache WHERE key = ?1",
                [key],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
            )
            .ok()?;
        if now() - row.1 > ttl_secs {
            return None;
        }
        serde_json::from_str(&row.0).ok()
    }

    pub fn cache_put(&self, key: &str, value: &Value) -> Result<()> {
        let payload = serde_json::to_string(value)?;
        self.lock().execute(
            "INSERT INTO http_cache (key, payload, fetched_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at",
            rusqlite::params![key, payload, now()],
        )?;
        Ok(())
    }

    /// Guarda metadatos de addon ya validados. Devuelve el id asignado.
    pub fn upsert_addon(&self, url: &str, name: &str, manifest: &Value) -> Result<i64> {
        let payload = serde_json::to_string(manifest)?;
        let conn = self.lock();
        conn.execute(
            "INSERT INTO addons (url, name, manifest_json, added_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(url) DO UPDATE SET name = excluded.name, manifest_json = excluded.manifest_json",
            rusqlite::params![url, name, payload, now()],
        )?;
        Ok(conn.query_row("SELECT id FROM addons WHERE url = ?1", [url], |r| {
            r.get::<_, i64>(0)
        })?)
    }

    pub fn addons(&self) -> Result<Vec<(i64, String, String, Value)>> {
        let conn = self.lock();
        let mut stmt = conn.prepare("SELECT id, url, name, manifest_json FROM addons ORDER BY id")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;

        let mut out = Vec::new();
        for row in rows {
            let (id, url, name, raw) = row?;
            let manifest = serde_json::from_str(&raw).unwrap_or(Value::Null);
            out.push((id, url, name, manifest));
        }
        Ok(out)
    }

    pub fn remove_addon(&self, id: i64) -> Result<()> {
        self.lock().execute("DELETE FROM addons WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn download_dir(&self) -> String {
        self.get_setting("download_dir").unwrap_or_default()
    }

    pub fn insert_download(
        &self,
        media_id: &str,
        video_id: Option<&str>,
        title: &str,
        season: Option<i64>,
        episode: Option<i64>,
        info_hash: &str,
        file_idx: i64,
        size_bytes: i64,
    ) -> Result<i64> {
        let folder = self.download_dir();
        let conn = self.lock();
        conn.execute(
            "INSERT INTO downloads
             (media_id, video_id, title, season, episode, info_hash, file_idx, size_bytes, state, folder, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'queued',?9,?10)",
            rusqlite::params![
                media_id,
                video_id,
                title,
                season,
                episode,
                info_hash,
                file_idx,
                size_bytes,
                folder,
                now()
            ],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn pending_downloads(&self, limit: usize) -> Result<Vec<crate::download::Job>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id, title, info_hash, file_idx, folder FROM downloads
             WHERE state = 'queued' ORDER BY id LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit as i64], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<i64>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;

        let mut out = Vec::new();
        for row in rows.flatten() {
            let (id, hash, file_idx, folder) = row;
            let (Some(hash), Some(file_idx), Some(folder)) = (hash, file_idx, folder) else {
                continue;
            };
            if folder.is_empty() || hash.is_empty() {
                continue;
            }
            out.push(crate::download::Job {
                id,
                info_hash: hash,
                file_idx: file_idx.max(0) as usize,
                folder,
            });
        }
        Ok(out)
    }

    pub fn update_download_progress(&self, id: i64, done: u64, total: u64) -> Result<()> {
        self.lock().execute(
            "UPDATE downloads SET bytes_done = ?2, size_bytes = ?3 WHERE id = ?1",
            rusqlite::params![id, done as i64, total as i64],
        )?;
        Ok(())
    }

    pub fn set_download_state(
        &self,
        id: i64,
        state: &str,
        error: Option<&str>,
        path: Option<&str>,
    ) -> Result<()> {
        self.lock().execute(
            "UPDATE downloads SET state = ?2, error = ?3, path = COALESCE(?4, path) WHERE id = ?1",
            rusqlite::params![id, state, error, path],
        )?;
        Ok(())
    }

    pub fn finish_download(&self, id: i64, path: Option<&str>) -> Result<()> {
        self.set_download_state(id, "done", None, path)
    }

    pub fn fail_download(&self, id: i64, error: &str) -> Result<()> {
        self.set_download_state(id, "error", Some(error), None)
    }

    pub fn list_downloads(&self) -> Result<Vec<crate::download::DownloadRow>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id, media_id, video_id, title, season, episode, state,
                    bytes_done, size_bytes, path, error
             FROM downloads ORDER BY id DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(crate::download::DownloadRow {
                id: row.get(0)?,
                media_id: row.get(1)?,
                video_id: row.get(2)?,
                title: row.get(3)?,
                season: row.get(4)?,
                episode: row.get(5)?,
                state: row.get(6)?,
                bytes_done: row.get::<_, i64>(7)?.max(0) as u64,
                size_bytes: row.get::<_, i64>(8)?.max(0) as u64,
                path: row.get(9)?,
                error: row.get(10)?,
            })
        })?;
        Ok(rows.flatten().collect())
    }

    pub fn remove_download(&self, id: i64) -> Result<()> {
        self.lock()
            .execute("DELETE FROM downloads WHERE id = ?1", [id])?;
        Ok(())
    }

    // ------------------------------------------------------------ progreso

    pub fn save_progress(
        &self,
        ctx: &crate::models::PlayContext,
        position: f64,
        duration: f64,
    ) -> Result<()> {
        if duration <= 0.0 || position.is_nan() {
            return Ok(());
        }
        let video_key = ctx.video_id.clone().unwrap_or_default();
        self.lock().execute(
            "INSERT INTO progress
             (media_id, video_id, position, duration, updated_at, name, poster, backdrop, media_type, season, episode)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
             ON CONFLICT(media_id, video_id) DO UPDATE SET
                position = excluded.position,
                duration = excluded.duration,
                updated_at = excluded.updated_at,
                name = excluded.name,
                poster = excluded.poster,
                backdrop = excluded.backdrop,
                media_type = excluded.media_type,
                season = excluded.season,
                episode = excluded.episode",
            rusqlite::params![
                ctx.media_id,
                video_key,
                position,
                duration,
                now(),
                ctx.name,
                ctx.poster,
                ctx.backdrop,
                ctx.media_type,
                ctx.season,
                ctx.episode
            ],
        )?;
        Ok(())
    }

    pub fn get_progress(&self, media_id: &str, video_id: Option<&str>) -> Option<crate::models::Progress> {
        let key = video_id.unwrap_or("");
        self.lock()
            .query_row(
                "SELECT media_id, video_id, position, duration FROM progress
                 WHERE media_id = ?1 AND video_id = ?2",
                rusqlite::params![media_id, key],
                |row| {
                    let stored: String = row.get(1)?;
                    Ok(crate::models::Progress {
                        media_id: row.get(0)?,
                        video_id: if stored.is_empty() { None } else { Some(stored) },
                        position: row.get(2)?,
                        duration: row.get(3)?,
                    })
                },
            )
            .ok()
    }

    pub fn list_continue(&self, limit: usize) -> Result<Vec<crate::models::ContinueItem>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT media_id, video_id, position, duration, name, poster, backdrop,
                    media_type, season, episode
             FROM progress
             WHERE duration > 0 AND position > 25 AND position < duration * 0.93
             ORDER BY updated_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit as i64], |row| {
            let video: String = row.get(1)?;
            Ok(crate::models::ContinueItem {
                media_id: row.get(0)?,
                media_type: row.get::<_, Option<String>>(7)?.unwrap_or_else(|| "movie".into()),
                name: row.get::<_, Option<String>>(4)?.unwrap_or_else(|| "Sin título".into()),
                poster: row.get(5)?,
                backdrop: row.get(6)?,
                position: row.get(2)?,
                duration: row.get(3)?,
                season: row.get(8)?,
                episode: row.get(9)?,
                video_id: if video.is_empty() { None } else { Some(video) },
            })
        })?;
        Ok(rows.flatten().collect())
    }

    // ------------------------------------------------------------ mi lista

    pub fn watchlist_has(&self, media_id: &str) -> bool {
        self.lock()
            .query_row(
                "SELECT 1 FROM watchlist WHERE media_id = ?1",
                [media_id],
                |_| Ok(()),
            )
            .is_ok()
    }

    /// Devuelve el estado nuevo: `true` si quedó dentro.
    pub fn watchlist_toggle(
        &self,
        media_id: &str,
        media_type: &str,
        name: &str,
        poster: Option<&str>,
        backdrop: Option<&str>,
        release_info: Option<&str>,
    ) -> Result<bool> {
        if self.watchlist_has(media_id) {
            self.lock()
                .execute("DELETE FROM watchlist WHERE media_id = ?1", [media_id])?;
            return Ok(false);
        }
        self.lock().execute(
            "INSERT INTO watchlist (media_id, media_type, name, poster, backdrop, release_info, added_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            rusqlite::params![media_id, media_type, name, poster, backdrop, release_info, now()],
        )?;
        Ok(true)
    }

    pub fn list_watchlist(&self) -> Result<Vec<crate::models::WatchItem>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT media_id, media_type, name, poster, backdrop, release_info, added_at
             FROM watchlist ORDER BY added_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(crate::models::WatchItem {
                media_id: row.get(0)?,
                media_type: row.get(1)?,
                name: row.get(2)?,
                poster: row.get(3)?,
                backdrop: row.get(4)?,
                release_info: row.get(5)?,
                added_at: row.get(6)?,
            })
        })?;
        Ok(rows.flatten().collect())
    }
}
