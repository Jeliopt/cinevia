//! Puente con el plugin nativo de Android (`CineviaPlayerPlugin`).
//!
//! El núcleo es el mismo en escritorio y en el teléfono; lo único que cambia es
//! quién pinta el vídeo. En Windows lo hace mpv en una superficie nativa; en
//! Android, ExoPlayer/Media3 dentro de una vista que este puente coloca. Las
//! órdenes viajan por el canal de plugins móviles de Tauri y el plugin responde
//! en el hilo de UI.

use crate::models::Insets;
use anyhow::{anyhow, Result};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::OnceLock;
use tauri::plugin::PluginHandle;
use tauri::{AppHandle, Wry};

/// Nombre con el que `lib.rs` registra el plugin.
pub const PLUGIN_NAME: &str = "cinevia-player";

/// El handle no se puede buscar por nombre en Tauri 2: se guarda cuando el
/// plugin se registra y el resto del núcleo lo reutiliza.
static PLAYER_HANDLE: OnceLock<PluginHandle<Wry>> = OnceLock::new();

pub fn set_handle(handle: PluginHandle<Wry>) {
    let _ = PLAYER_HANDLE.set(handle);
}

/// Devuelve el handle del plugin de vídeo, si ya se registró. En Android el
/// setup del plugin corre antes que el de la app, así que siempre está.
pub fn player_handle_for(_app: &AppHandle) -> Option<PluginHandle<Wry>> {
    PLAYER_HANDLE.get().cloned()
}

pub struct Bridge {
    handle: Option<PluginHandle<Wry>>,
}

impl Bridge {
    pub fn new(app: &AppHandle) -> Self {
        Self {
            handle: player_handle_for(app),
        }
    }

    async fn call<T, P>(&self, method: &str, payload: P) -> Result<T>
    where
        T: DeserializeOwned,
        P: Serialize,
    {
        let handle = self
            .handle
            .as_ref()
            .ok_or_else(|| anyhow!("el plugin de vídeo no está registrado"))?;
        handle
            .run_mobile_plugin_async(method, payload)
            .await
            .map_err(|error| anyhow!("{error}"))
    }

    /// Estado real de la red: `NetworkCapabilities` distingue WiFi de datos.
    pub async fn network(&self) -> Result<NetworkInfo> {
        self.call("network", ()).await
    }

    /// Sujeta el proceso con un servicio en primer plano mientras haya
    /// reproducción o descargas. Sin esto Android mata el motor al apagar la
    /// pantalla y el torrent se queda sin pares.
    pub async fn keep_awake(&self, active: bool) {
        let _ = self
            .call::<Value, _>("keepAwake", json!({ "active": active }))
            .await;
    }

    pub async fn insets(&self) -> Insets {
        self.call("insets", ()).await.unwrap_or_default()
    }

    pub async fn set_fullscreen(&self, active: bool) {
        let _ = self
            .call::<Value, _>("setFullscreen", json!({ "active": active }))
            .await;
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInfo {
    pub online: bool,
    pub metered: bool,
}

pub async fn insets(app: &AppHandle) -> Insets {
    Bridge::new(app).insets().await
}

pub async fn set_fullscreen(app: &AppHandle, active: bool) {
    Bridge::new(app).set_fullscreen(active).await;
}
