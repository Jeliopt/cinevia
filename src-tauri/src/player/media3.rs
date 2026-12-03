//! Reproductor de Android. La superficie y el decodificado los pone Media3
//! (ExoPlayer) en una vista nativa que el plugin Kotlin coloca encima del
//! webview. Aquí solo se traduce la fachada común a órdenes del plugin.
//!
//! El servidor local del torrent sirve `http://127.0.0.1:<puerto>` con rangos,
//! exactamente igual que para mpv: ExoPlayer pide trozos y el seek es real, no
//! una descarga desde cero.

use super::{PlayerStatus, Track};
use crate::wake::Awake;
use anyhow::{anyhow, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::plugin::PluginHandle;
use tauri::{AppHandle, Wry};

pub struct Player {
    handle: Option<PluginHandle<Wry>>,
    languages: Mutex<(String, String)>,
    awake: Arc<Awake>,
    awake_held: AtomicBool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StatusPayload {
    active: bool,
    position: f64,
    duration: f64,
    paused: bool,
    title: Option<String>,
    audio_track: Option<String>,
    sub_track: Option<String>,
    buffer_seconds: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrackPayload {
    id: i64,
    kind: String,
    lang: Option<String>,
    title: Option<String>,
    codec: Option<String>,
    selected: bool,
}

impl Player {
    pub fn new(app: &AppHandle, awake: Arc<Awake>) -> Self {
        Self {
            handle: crate::mobile::player_handle_for(app),
            languages: Mutex::new(("es".into(), "es".into())),
            awake,
            awake_held: AtomicBool::new(false),
        }
    }

    pub fn set_languages(&self, audio: &str, subs: &str) {
        *self.languages.lock().unwrap_or_else(|e| e.into_inner()) =
            (audio.to_string(), subs.to_string());
    }

    pub fn set_parent(&self, _hwnd: i64) {}

    /// En Android la vista pertenece a la actividad; no hay handle que devolver.
    pub fn ensure_surface(&self) -> i64 {
        0
    }

    async fn call<T, P>(&self, method: &str, payload: P) -> Result<T>
    where
        T: serde::de::DeserializeOwned,
        P: serde::Serialize,
    {
        let handle = self
            .handle
            .as_ref()
            .ok_or_else(|| anyhow!("el reproductor de Android no está registrado"))?;
        handle
            .run_mobile_plugin_async(method, payload)
            .await
            .map_err(|error| anyhow!("{error}"))
    }

    pub async fn layout(&self, x: i32, y: i32, width: i32, height: i32) {
        let _ = self
            .call::<Value, _>(
                "layout",
                json!({ "x": x, "y": y, "width": width, "height": height }),
            )
            .await;
    }

    pub async fn show_surface(&self, visible: bool) {
        let _ = self
            .call::<Value, _>("show", json!({ "visible": visible }))
            .await;
    }

    pub async fn ensure_running(&self) -> Result<()> {
        Ok(())
    }

    pub async fn load(
        &self,
        url: &str,
        start_at: f64,
        headers: &[(String, String)],
    ) -> Result<()> {
        if !self.awake_held.swap(true, Ordering::SeqCst) {
            self.awake.acquire().await;
        }

        let (audio, subs) = self
            .languages
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let headers: HashMap<&str, &str> = headers
            .iter()
            .map(|(name, value)| (name.as_str(), value.as_str()))
            .collect();

        let result = self
            .call::<Value, _>(
                "load",
                json!({
                    "url": url,
                    "startAt": start_at,
                    "headers": headers,
                    "audioLang": audio,
                    "subLang": subs,
                }),
            )
            .await;

        if result.is_err() {
            // Un archivo que no arranca no debe dejar el servicio encendido ni
            // el proceso retenido.
            if self.awake_held.swap(false, Ordering::SeqCst) {
                self.awake.release().await;
            }
        }

        result.map(|_| ())
    }

    pub async fn pause(&self, paused: bool) -> Result<()> {
        self.call::<Value, _>("pause", json!({ "paused": paused }))
            .await
            .map(|_| ())
    }

    pub async fn seek(&self, position: f64) -> Result<()> {
        self.call::<Value, _>("seek", json!({ "position": position }))
            .await
            .map(|_| ())
    }

    pub async fn set_property(&self, name: &str, value: Value) -> Result<()> {
        self.call::<Value, _>("setProperty", json!({ "name": name, "value": value }))
            .await
            .map(|_| ())
    }

    pub async fn status(&self) -> PlayerStatus {
        let Ok(payload) = self
            .call::<StatusPayload, _>("status", ())
            .await
        else {
            return PlayerStatus::default();
        };

        PlayerStatus {
            active: payload.active,
            position: payload.position,
            duration: payload.duration,
            paused: payload.paused,
            title: payload.title,
            audio_track: payload.audio_track,
            sub_track: payload.sub_track,
            buffer_seconds: payload.buffer_seconds,
        }
    }

    pub async fn tracks(&self) -> Vec<Track> {
        let Ok(list) = self
            .call::<Vec<TrackPayload>, _>("tracks", ())
            .await
        else {
            return Vec::new();
        };

        list.into_iter()
            .map(|item| Track {
                id: item.id,
                kind: item.kind,
                lang: item.lang,
                title: item.title,
                codec: item.codec,
                selected: item.selected,
            })
            .collect()
    }

    pub async fn set_track(&self, kind: &str, id: i64) -> Result<()> {
        self.call::<Value, _>("setTrack", json!({ "kind": kind, "id": id }))
            .await
            .map(|_| ())
    }

    pub async fn stop(&self) {
        let _ = self.call::<Value, _>("stop", ()).await;
        if self.awake_held.swap(false, Ordering::SeqCst) {
            self.awake.release().await;
        }
    }

    /// La actividad dueña del reproductor lo libera en `onDestroy`.
    pub fn shutdown(&self) {}
}
