mod addons;
mod commands;
pub mod download;
mod error;
#[cfg(target_os = "android")]
mod mobile;
pub mod models;
mod net;
pub mod player;
pub mod ranking;
pub mod store;
pub mod streamer;
pub mod torrent;
mod wake;

use commands::AppState;
#[cfg(desktop)]
use std::path::PathBuf;
use std::sync::Arc;
#[cfg(target_os = "android")]
use tauri::Emitter;
use tauri::Manager;

/// Fuentes que la app instala sola en el primer arranque. Sin esto la app abre
/// con catálogos pero sin nada que reproducir, que es exactamente lo que no
/// quería el usuario: configurar antes de ver una película.
const DEFAULT_ADDONS: &[&str] = &[
    "https://v3-cinemeta.strem.io/manifest.json",
    "https://torrentio.strem.fun/manifest.json",
    // Catálogos de anime de verdad (Kitsu): sin esto la sección Anime sería
    // "todo lo animado", incluidos los dibujos occidentales.
    "https://anime-kitsu.strem.fun/manifest.json",
];

/// Formato del catálogo remoto de fuentes. Se inspira en el
/// `repository.json` de Synthetiq-Modules: versión de esquema, versión mínima
/// de app y hash del contenido. Sin firma: no ejecutamos código de terceros,
/// solo añadimos fuentes HTTP, y el daño posible es una fuente equivocada.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteCatalogue {
    #[serde(default)]
    schema_version: u32,
    #[serde(default)]
    addons: Vec<RemoteAddon>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteAddon {
    url: String,
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    min_app_version: Option<String>,
}

const CATALOGUE_SCHEMA: u32 = 1;
const APP_VERSION: &str = "0.1.0";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        // Tras instalar, hay que reiniciar: eso lo hace este plugin.
        .plugin(tauri_plugin_process::init());

    // El updater habla con el `latest.json` de la última release del repo. En
    // Android no aplica: las versiones se reparten como APK.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    // Puente con ExoPlayer/Media3. El plugin Kotlin vive en el proyecto de
    // Android y este registro lo carga al arrancar la actividad.
    #[cfg(target_os = "android")]
    {
        builder = builder.plugin(android_player_plugin());
    }

    builder
        .setup(|app| {
            #[cfg(target_os = "android")]
            android_logger::init_once(
                android_logger::Config::default()
                    .with_max_level(log::LevelFilter::Info)
                    .with_tag("Cinevia"),
            );

            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;

            let db = Arc::new(store::Db::open(&dir.join("cinevia.db"))?);
            seed_defaults(&db, &default_download_dir(app.handle()));

            let http = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(12))
                .user_agent("Cinevia/0.2 desktop")
                .build()?;

            // Antes de abrir la ventana: si no hay red en el primer arranque
            // no se añade nada y el usuario ve el asistente de siempre.
            // En Android no se puede bloquear el hilo principal (ANR): las
            // fuentes se instalan en segundo plano y la portada se recarga con
            // el evento cuando terminan.
            #[cfg(desktop)]
            tauri::async_runtime::block_on(install_sources(&db, &http));
            #[cfg(target_os = "android")]
            {
                let sources_db = db.clone();
                let sources_http = http.clone();
                let sources_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    install_sources(&sources_db, &sources_http).await;
                    let _ = sources_app.emit("cinevia:sources", ());
                });
            }

            let listen = db.get_bool("listen_incoming", false);
            let cache_dir = dir.join("cache");
            log::info!(
                "datos: {} · caché: {} · listen_incoming={listen}",
                dir.display(),
                cache_dir.display()
            );
            let engine = match tauri::async_runtime::block_on(torrent::Engine::start(
                cache_dir,
                listen,
            )) {
                Ok(engine) => Arc::new(engine),
                Err(error) => {
                    log::error!("no se pudo iniciar el motor de torrents: {error:#}");
                    // La cadena completa, no solo el contexto: en Android el
                    // fallo se ve en el abort de Tauri y necesitamos la causa.
                    return Err(format!("motor de torrents: {error:#}").into());
                }
            };

            let streamer = Arc::new(
                tauri::async_runtime::block_on(streamer::Streamer::start(engine.clone()))?,
            );

            let awake = Arc::new(wake::Awake::new(app.handle()));

            #[cfg(target_os = "android")]
            let net = net::NetWatch::start(Arc::new(mobile::Bridge::new(app.handle())));
            #[cfg(not(target_os = "android"))]
            let net = net::NetWatch::start();

            #[cfg(desktop)]
            let player = Arc::new(player::Player::new(
                mpv_path(),
                Some(dir.join("logs").join("mpv.log")),
            ));
            #[cfg(target_os = "android")]
            let player = Arc::new(player::Player::new(app.handle(), awake.clone()));

            player.set_languages(
                &db.get_setting("audio_lang").unwrap_or_else(|| "es".into()),
                &db.get_setting("sub_lang").unwrap_or_else(|| "es".into()),
            );

            let downloads = Arc::new(download::Downloads::new(
                engine.clone(),
                db.clone(),
                net.clone(),
                awake.clone(),
            ));
            downloads.start();

            let anime_index = commands::load_anime_index(&db);

            let state = Arc::new(AppState {
                db,
                http,
                net,
                engine,
                streamer,
                player,
                play_ctx: std::sync::Mutex::new(None),
                binge: std::sync::Mutex::new(std::collections::HashMap::new()),
                anime_ids: std::sync::RwLock::new(anime_index),
            });
            app.manage(state.clone());

            // El índice de anime se construye en segundo plano: no debe
            // retrasar la apertura de la ventana.
            tauri::async_runtime::spawn(async move {
                commands::refresh_anime_index(&state).await;
            });

            spawn_progress_saver(app.handle().clone());
            spawn_surface_watchdog(app.handle().clone());

            // La ventana abre maximizada siempre: a 125% de escala una ventana
            // de 1200 lógicos se sale de una pantalla de 1536.
            #[cfg(desktop)]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.maximize();
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let handle = window.app_handle();
                let state = handle.state::<Arc<AppState>>();
                state.player.shutdown();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_addons,
            commands::add_addon,
            commands::remove_addon,
            commands::list_catalogs,
            commands::home_rows,
            commands::get_catalog,
            commands::get_meta,
            commands::search_titles,
            commands::resolve_streams,
            commands::play_candidate,
            commands::video_layout,
            commands::player_status,
            commands::player_control,
            commands::player_tracks,
            commands::set_player_track,
            commands::stop_playback,
            commands::get_progress,
            commands::list_continue,
            commands::watchlist_toggle,
            commands::watchlist_has,
            commands::list_watchlist,
            commands::queue_download,
            commands::queue_season,
            commands::list_downloads,
            commands::remove_download,
            commands::get_settings,
            commands::set_setting,
            commands::net_state,
            commands::app_insets,
            commands::app_fullscreen,
        ])
        .run(tauri::generate_context!())
        .expect("error al arrancar Cinevia");
}

/// Instala las fuentes por defecto que falten y, si hay catálogo remoto
/// configurado, lo fusiona. Se comprueba cada arranque: si el primer día no
/// había red, se reintenta sin que el usuario haga nada.
async fn install_sources(db: &store::Db, http: &reqwest::Client) {
    let Ok(existing) = db.addons() else {
        return;
    };
    let mut present: Vec<String> = existing.into_iter().map(|(_, url, _, _)| url).collect();

    let mut wanted: Vec<String> = DEFAULT_ADDONS.iter().map(|u| u.to_string()).collect();

    // Catálogo remoto: permite arreglar una fuente muerta sin publicar una
    // versión nueva. Va después de las de fábrica para que estas nunca
    // desaparezcan.
    if let Some(url) = db
        .get_setting("sources_url")
        .filter(|u| u.starts_with("https://"))
    {
        if let Ok(response) = http.get(&url).send().await {
            if let Ok(catalogue) = response.json::<RemoteCatalogue>().await {
                if catalogue.schema_version <= CATALOGUE_SCHEMA {
                    for addon in catalogue.addons {
                        if addon.enabled == Some(false) || !addon.url.starts_with("https://") {
                            continue;
                        }
                        if let Some(required) = addon.min_app_version {
                            if required.as_str() > APP_VERSION {
                                continue;
                            }
                        }
                        wanted.push(addons::manifest_url(&addon.url));
                    }
                }
            }
        }
    }

    for url in wanted {
        if present.iter().any(|u| u == &url) {
            continue;
        }
        let Ok(manifest) = addons::fetch_manifest(http, &url).await else {
            continue;
        };
        let Ok(value) = serde_json::to_value(&manifest) else {
            continue;
        };
        if db.upsert_addon(&url, &manifest.name, &value).is_ok() {
            present.push(url);
        }
    }
}

/// Si mpv deja de reproducir, su ventana no puede quedarse encima de la
/// interfaz. Cubre el caso de que la orden de parar llegue tarde o de que el
/// vídeo termine solo.
fn spawn_surface_watchdog(handle: tauri::AppHandle) {
    let state = handle.state::<Arc<AppState>>().inner().clone();
    tauri::async_runtime::spawn(async move {
        let mut was_active = false;
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
            let status = state.player.status().await;
            if status.active {
                was_active = true;
            } else if was_active {
                was_active = false;
                state.player.show_surface(false).await;
            }
        }
    });
}

/// Guarda la posición cada 10 s mientras haya reproducción activa. Va en Rust
/// y no en la interfaz para que el ritmo no dependa de la pantalla que esté
/// montada.
fn spawn_progress_saver(handle: tauri::AppHandle) {
    let state = handle.state::<Arc<AppState>>().inner().clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;

            let context = {
                let guard = state.play_ctx.lock().unwrap_or_else(|e| e.into_inner());
                guard.clone()
            };
            let Some(context) = context else {
                continue;
            };

            let status = state.player.status().await;
            if !status.active || status.duration <= 0.0 {
                continue;
            }

            // En una red medida la reproducción se pausa sola: el torrent
            // seguiría bajando bytes de la tarifa del usuario.
            if state.net.metered() && !state.db.get_bool("allow_metered", false) {
                if !status.paused {
                    let _ = state.player.pause(true).await;
                }
                continue;
            }

            let _ = state.db.save_progress(&context, status.position, status.duration);
        }
    });
}

fn seed_defaults(db: &store::Db, download_dir: &str) {
    let defaults: [(&str, String); 8] = [
        ("locale", "es".to_string()),
        ("audio_lang", "es".to_string()),
        ("sub_lang", "es".to_string()),
        ("allow_metered", "0".to_string()),
        ("resolution", "1080p".to_string()),
        ("listen_incoming", "0".to_string()),
        ("sources_url", String::new()),
        ("download_dir", download_dir.to_string()),
    ];

    for (key, value) in defaults {
        if db.get_setting(key).is_none() {
            let _ = db.set_setting(key, &value);
        }
    }
}

/// Carpeta de descargas por defecto. En Android se usa el directorio externo
/// privado de la app (`Android/data/<paquete>/files/Download/Cinevia`): se puede
/// abrir desde un gestor de archivos, no pide permisos y sobrevive a la app.
fn default_download_dir(app: &tauri::AppHandle) -> String {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        return app
            .path()
            .download_dir()
            .map(|dir| dir.join("Cinevia"))
            .or_else(|_| app.path().app_data_dir().map(|dir| dir.join("downloads")))
            .map(|dir| dir.to_string_lossy().to_string())
            .unwrap_or_else(|_| "Cinevia".to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        std::env::var("USERPROFILE")
            .map(|home| format!("{home}\\Videos\\Cinevia"))
            .unwrap_or_else(|_| "C:\\Cinevia".to_string())
    }
}

/// mpv viaja dentro del instalador. En desarrollo vive en `src-tauri/resources`,
/// en el build queda junto al ejecutable.
#[cfg(desktop)]
fn mpv_path() -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources").join("mpv").join("mpv.exe"));
            candidates.push(dir.join("mpv").join("mpv.exe"));
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("mpv")
            .join("mpv.exe"),
    );

    for candidate in &candidates {
        if candidate.is_file() {
            return candidate.clone();
        }
    }
    PathBuf::from("mpv")
}

/// Plugin móvil de vídeo. Se registra con el nombre que usa el puente Rust
/// (`mobile::PLUGIN_NAME`) y carga la clase Kotlin del proyecto de Android.
#[cfg(target_os = "android")]
fn android_player_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new(mobile::PLUGIN_NAME)
        .setup(|_app, api| {
            let handle = api
                .register_android_plugin("app.cinevia.desktop", "CineviaPlayerPlugin")
                .map_err(|error| error.to_string())?;
            mobile::set_handle(handle);
            Ok(())
        })
        .build()
}
