//! Reproductor. La app habla con esta fachada; debajo hay una implementación
//! por plataforma. Añadir Android es añadir un archivo y una rama `cfg`.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayerStatus {
    pub active: bool,
    pub position: f64,
    pub duration: f64,
    pub paused: bool,
    pub title: Option<String>,
    pub audio_track: Option<String>,
    pub sub_track: Option<String>,
    pub buffer_seconds: f64,
}

/// Una pista de audio o subtítulo del contenedor.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub kind: String,
    pub lang: Option<String>,
    pub title: Option<String>,
    pub codec: Option<String>,
    pub selected: bool,
}

#[cfg(windows)]
mod mpv_windows;
#[cfg(windows)]
pub use mpv_windows::Player;

#[cfg(not(windows))]
mod unsupported;
#[cfg(not(windows))]
pub use unsupported::Player;
