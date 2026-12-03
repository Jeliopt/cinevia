use super::{PlayerStatus, Track};
use anyhow::{anyhow, Result};
use std::path::PathBuf;

/// Implementación vacía para plataformas sin backend todavía. Existe para que
/// el resto del núcleo compile igual en cualquier destino: cuando se añada
/// Media3, este archivo se sustituye por la rama de Android.
pub struct Player {
    _path: PathBuf,
}

impl Player {
    pub fn new(_mpv_path: PathBuf, _log_path: Option<PathBuf>) -> Self {
        Self {
            _path: _mpv_path,
        }
    }

    pub fn set_languages(&self, _audio: &str, _subs: &str) {}
    pub fn set_parent(&self, _hwnd: i64) {}
    pub fn ensure_surface(&self) -> i64 {
        0
    }
    pub async fn layout(&self, _x: i32, _y: i32, _width: i32, _height: i32) {}
    pub async fn show_surface(&self, _visible: bool) {}

    pub async fn ensure_running(&self) -> Result<()> {
        Err(anyhow!("este sistema todavía no tiene reproductor integrado"))
    }
    pub async fn load(
        &self,
        _url: &str,
        _start_at: f64,
        _headers: &[(String, String)],
    ) -> Result<()> {
        Err(anyhow!("este sistema todavía no tiene reproductor integrado"))
    }
    pub async fn pause(&self, _paused: bool) -> Result<()> {
        Err(anyhow!("este sistema todavía no tiene reproductor integrado"))
    }
    pub async fn seek(&self, _position: f64) -> Result<()> {
        Err(anyhow!("este sistema todavía no tiene reproductor integrado"))
    }
    pub async fn set_property(&self, _name: &str, _value: serde_json::Value) -> Result<()> {
        Err(anyhow!("este sistema todavía no tiene reproductor integrado"))
    }
    pub async fn status(&self) -> PlayerStatus {
        PlayerStatus::default()
    }
    pub async fn tracks(&self) -> Vec<Track> {
        Vec::new()
    }
    pub async fn set_track(&self, _kind: &str, _id: i64) -> Result<()> {
        Err(anyhow!("este sistema todavía no tiene reproductor integrado"))
    }
    pub async fn stop(&self) {}
    pub fn shutdown(&self) {}
}
