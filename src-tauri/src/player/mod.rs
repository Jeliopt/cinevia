//! Reproductor. La app habla con esta fachada; debajo hay una implementación
//! por plataforma: mpv en Windows, Media3/ExoPlayer en Android.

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

#[cfg(target_os = "android")]
mod media3;
#[cfg(target_os = "android")]
pub use media3::Player;

#[cfg(not(any(windows, target_os = "android")))]
mod unsupported;
#[cfg(not(any(windows, target_os = "android")))]
pub use unsupported::Player;
