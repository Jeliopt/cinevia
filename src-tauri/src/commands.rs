use crate::addons::{self, Manifest};
use crate::download::DownloadRow;use crate::error::{Error, Result};
use crate::models::{AddonInfo, CatalogRef, ContinueItem, Meta, NetState, PlayContext, Preview, Progress, Row, Settings, WatchItem};
use crate::net::NetWatch;
use crate::player::{Player, PlayerStatus, Track};
use crate::ranking::{self, Candidate, Prefs};
use crate::store::Db;
use crate::streamer::Streamer;
use crate::torrent::{
    Engine, DOWNLOAD_METADATA_LIMIT, FALLBACK_METADATA_LIMIT, PLAY_METADATA_LIMIT,
};
use futures::future::join_all;
use librqbit::ManagedTorrent;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;
use tauri::State;

pub struct AppState {
    pub db: Arc<Db>,
    pub http: reqwest::Client,
    pub net: NetWatch,
    pub engine: Arc<Engine>,
    pub streamer: Arc<Streamer>,
    pub player: Arc<Player>,
    /// Qué se está reproduciendo ahora mismo. Lo usa la tarea que guarda el
    /// progreso cada pocos segundos sin que la interfaz tenga que avisar.
    pub play_ctx: std::sync::Mutex<Option<PlayContext>>,
    /// Grupo de release que se está usando en cada serie. Stremio lo llama
    /// `bingeGroup`: mantiene el mismo encode al pasar de episodio, así no
    /// cambian audio ni calidad a mitad de temporada.
    pub binge: std::sync::Mutex<std::collections::HashMap<String, String>>,
    /// IMDb ids que las fuentes de anime reconocen como anime. Se usa para que
    /// Series y Películas no muestren lo que ya está en su sección.
    pub anime_ids: std::sync::RwLock<std::collections::HashSet<String>>,
}

type Ctx<'a> = State<'a, Arc<AppState>>;

const CATALOG_TTL: i64 = 900;
const META_TTL: i64 = 3600;
const MAX_HOME_ROWS: usize = 9;

async fn fetch_value(app: &AppState, url: &str, ttl: i64) -> Result<Value> {
    if let Some(hit) = app.db.cache_get(url, ttl) {
        return Ok(hit);
    }

    match app.http.get(url).send().await {
        Ok(response) => {
            if !response.status().is_success() {
                return Err(Error::msg(format!(
                    "El addon respondió {} en {}",
                    response.status(),
                    url
                )));
            }
            let value: Value = response.json().await?;
            let _ = app.db.cache_put(url, &value);
            Ok(value)
        }
        Err(error) => match app.db.cache_get(url, i64::MAX) {
            Some(stale) => Ok(stale),
            None => Err(error.into()),
        },
    }
}

fn info_from(id: i64, url: &str, manifest: &Manifest) -> AddonInfo {
    AddonInfo {
        id,
        url: url.to_string(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        logo: manifest.logo.clone(),
        media_types: manifest.types.clone(),
        catalog_count: manifest.catalogs.len(),
        has_streams: manifest.supports("stream"),
    }
}

const ANIME_INDEX_KEY: &str = "anime-index-v1";

/// Índice de anime en disco (si ya se construyó antes).
pub fn load_anime_index(db: &Db) -> std::collections::HashSet<String> {
    db.cache_get(ANIME_INDEX_KEY, i64::MAX)
        .and_then(|value| {
            value.as_array().map(|items| {
                items
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
        })
        .unwrap_or_default()
}

/// Construye el índice de IMDb ids que las fuentes reconocen como anime.
///
/// Cinemeta no distingue anime de animación occidental: Attack on Titan y Los
/// Simpson salen con los mismos géneros. La única fuente que lo sabe es la de
/// anime, así que se recorre su catálogo y se guarda qué títulos son anime para
/// quitarlos de Series y Películas.
pub async fn refresh_anime_index(app: &Arc<AppState>) {
    if app.db.cache_get(ANIME_INDEX_KEY, 86_400).is_some() {
        let fresh = load_anime_index(&app.db);
        if !fresh.is_empty() {
            if let Ok(mut lock) = app.anime_ids.write() {
                *lock = fresh;
            }
            return;
        }
    }

    let Ok(rows) = app.db.addons() else {
        return;
    };

    let mut collected = std::collections::HashSet::new();

    for (_id, url, _name, value) in rows {
        let Ok(manifest) = serde_json::from_value::<Manifest>(value) else {
            continue;
        };
        let base = addons::base_url(&url);
        let catalogs: Vec<(String, String)> = manifest
            .catalogs
            .iter()
            .filter(|c| c.media_type == "anime")
            .map(|c| (c.media_type.clone(), c.id.clone()))
            .collect();

        for (media_type, catalog_id) in catalogs {
            for page in 0..6 {
                let extra = if page == 0 {
                    None
                } else {
                    Some(format!("skip={}", page * 20))
                };
                let target =
                    addons::catalog_url(&base, &media_type, &catalog_id, extra.as_deref());
                let Ok(payload) = fetch_value(app, &target, 3600).await else {
                    continue;
                };
                let Some(metas) = payload.get("metas").and_then(Value::as_array) else {
                    continue;
                };
                for meta in metas {
                    if let Some(imdb) = meta.get("imdb_id").and_then(Value::as_str) {
                        if imdb.starts_with("tt") {
                            collected.insert(imdb.to_string());
                        }
                    }
                }
            }
        }
    }

    if collected.is_empty() {
        return;
    }

    let list: Vec<String> = collected.iter().cloned().collect();
    let _ = app.db.cache_put(ANIME_INDEX_KEY, &serde_json::json!(list));
    if let Ok(mut lock) = app.anime_ids.write() {
        *lock = collected;
    }
}

fn prefs(app: &AppState) -> Prefs {    Prefs {
        audio_lang: app.db.get_setting("audio_lang").unwrap_or_else(|| "es".into()),
        wanted_resolution: app
            .db
            .get_setting("resolution")
            .unwrap_or_else(|| "1080p".into()),
        allow_cam: app.db.get_bool("allow_cam", false),
    }
}

// ---------------------------------------------------------------- fuentes

#[tauri::command]
pub async fn list_addons(state: Ctx<'_>) -> Result<Vec<AddonInfo>> {
    let rows = state.db.addons()?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, url, _name, value)| {
            let manifest: Manifest = serde_json::from_value(value).ok()?;
            Some(info_from(id, &url, &manifest))
        })
        .collect())
}

#[tauri::command]
pub async fn add_addon(state: Ctx<'_>, url: String) -> Result<AddonInfo> {
    let manifest_url = addons::manifest_url(&url);
    let manifest = addons::fetch_manifest(&state.http, &manifest_url).await?;
    let stored = serde_json::to_value(&manifest)?;
    let id = state.db.upsert_addon(&manifest_url, &manifest.name, &stored)?;
    Ok(info_from(id, &manifest_url, &manifest))
}

#[tauri::command]
pub async fn remove_addon(state: Ctx<'_>, id: i64) -> Result<()> {
    state.db.remove_addon(id)
}

#[tauri::command]
pub async fn list_catalogs(state: Ctx<'_>) -> Result<Vec<CatalogRef>> {
    let rows = state.db.addons()?;
    let mut out = Vec::new();

    for (id, _url, _name, value) in rows {
        let Ok(manifest) = serde_json::from_value::<Manifest>(value) else {
            continue;
        };
        for catalog in &manifest.catalogs {
            let genre_options = catalog
                .extra
                .iter()
                .find(|e| e.name == "genre")
                .map(|e| e.options.clone())
                .filter(|options| !options.is_empty())
                .unwrap_or_else(|| catalog.genres.clone());

            out.push(CatalogRef {
                addon_id: id,
                addon_name: manifest.name.clone(),
                media_type: catalog.media_type.clone(),
                id: catalog.id.clone(),
                name: catalog.name.clone().unwrap_or_else(|| catalog.id.clone()),
                extra: catalog.extra.iter().map(|e| e.name.clone()).collect(),
                required: catalog
                    .extra
                    .iter()
                    .filter(|e| e.is_required)
                    .map(|e| e.name.clone())
                    .collect(),
                genre_options,
            });
        }
    }

    Ok(out)
}

#[tauri::command]
pub async fn home_rows(state: Ctx<'_>) -> Result<Vec<Row>> {
    let rows = state.db.addons()?;
    let mut pending: Vec<(String, String, i64, String)> = Vec::new();

    for (id, url, _name, value) in rows {
        let Ok(manifest) = serde_json::from_value::<Manifest>(value) else {
            continue;
        };
        let base = addons::base_url(&url);

        for catalog in &manifest.catalogs {
            if pending.len() >= MAX_HOME_ROWS {
                break;
            }
            if catalog.extra.iter().any(|e| e.is_required) {
                continue;
            }
            if !matches!(catalog.media_type.as_str(), "movie" | "series" | "anime") {
                continue;
            }
            let title = catalog.name.clone().unwrap_or_else(|| manifest.name.clone());
            let key = format!("{}-{}-{}", id, catalog.media_type, catalog.id);
            let url = addons::catalog_url(&base, &catalog.media_type, &catalog.id, None);
            pending.push((key, title, id, url));
        }
    }

    let app: &AppState = &state;
    let anime = state.anime_ids.read().map(|s| s.clone()).unwrap_or_default();
    let tasks = pending.into_iter().map(|(key, title, addon_id, url)| {
        let anime = anime.clone();
        async move {
            let value = fetch_value(app, &url, CATALOG_TTL).await?;
            let mut items = Preview::from_metas(&value, addon_id);
            if !anime.is_empty() {
                items.retain(|item| !anime.contains(&item.id));
            }
            Ok::<Row, Error>(Row { key, title, items })
        }
    });

    Ok(join_all(tasks)
        .await
        .into_iter()
        .filter_map(std::result::Result::ok)
        .filter(|row| !row.items.is_empty())
        .collect())
}

#[tauri::command]
pub async fn get_catalog(
    state: Ctx<'_>,
    addon_id: i64,
    media_type: String,
    catalog_id: String,
    extra: Option<String>,
) -> Result<Vec<Preview>> {
    let rows = state.db.addons()?;
    let (_, url, _name, value) = rows
        .into_iter()
        .find(|(id, _, _, _)| *id == addon_id)
        .ok_or_else(|| Error::msg("Esa fuente ya no existe"))?;

    let manifest: Manifest = serde_json::from_value(value)?;
    if manifest.catalog(&catalog_id).is_none() {
        return Err(Error::msg("Ese catálogo ya no está en la fuente"));
    }

    let base = addons::base_url(&url);
    let target = addons::catalog_url(&base, &media_type, &catalog_id, extra.as_deref());
    let payload = fetch_value(&state, &target, CATALOG_TTL).await?;
    let mut previews = Preview::from_metas(&payload, addon_id);

    // Lo que ya vive en Anime no se repite en Series ni en Películas.
    if media_type != "anime" {
        if let Ok(ids) = state.anime_ids.read() {
            if !ids.is_empty() {
                previews.retain(|item| !ids.contains(&item.id));
            }
        }
    }

    Ok(previews)
}

#[tauri::command]
pub async fn get_meta(state: Ctx<'_>, media_type: String, id: String) -> Result<Meta> {
    let rows = state.db.addons()?;
    let mut last_error: Option<Error> = None;

    for (addon_id, url, _name, value) in rows {
        if serde_json::from_value::<Manifest>(value).is_err() {
            continue;
        }
        let base = addons::base_url(&url);
        let target = addons::meta_url(&base, &media_type, &id);
        match fetch_value(&state, &target, META_TTL).await {
            Ok(payload) => {
                if let Some(meta) = Meta::from_value(&payload, addon_id) {
                    return Ok(meta);
                }
            }
            Err(error) => last_error = Some(error),
        }
    }

    Err(last_error.unwrap_or_else(|| Error::msg("Ninguna fuente tiene la ficha de ese título")))
}

/// Techo de resultados: más que esto no cabe en el panel y solo calienta IPC.
const MAX_SEARCH_RESULTS: usize = 120;

/// Minúsculas, sin acentos y sin signos. "Amélie" y "amelie" pesan igual.
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let lowered = c.to_lowercase().next().unwrap_or(c);
        let mapped = match lowered {
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        };
        if mapped.is_alphanumeric() || mapped.is_whitespace() {
            out.push(mapped);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Año de estreno si `releaseInfo` lo trae; sirve para separar remakes.
fn release_year(item: &Preview) -> Option<String> {
    let info = item.release_info.as_deref()?;
    let digits: String = info.chars().filter(char::is_ascii_digit).take(4).collect();
    (digits.len() == 4).then_some(digits)
}

/// Cuánto se parece el título a lo buscado, más un empujón por calidad.
///
/// Los addons no ordenan por relevancia entre ellos: Cinemeta pone "Batman &
/// Robin" delante de "The Batman" si le da la gana. El orden final lo pone el
/// motor con esta puntuación.
fn search_score(item: &Preview, needle: &str) -> i64 {
    let name = fold(&item.name);
    let mut score = if name == needle {
        1_000
    } else if name.starts_with(needle) {
        800
    } else if name.split_whitespace().any(|word| word.starts_with(needle)) {
        600
    } else if name.contains(needle) {
        400
    } else {
        // El addon lo devolvió por su cuenta: vale, pero detrás de las
        // coincidencias limpias.
        100
    };

    if let Some(rating) = item.imdb_rating.as_deref().and_then(|r| r.parse::<f64>().ok()) {
        score += (rating.clamp(0.0, 10.0) * 4.0) as i64;
    }
    if item.poster.is_some() {
        score += 20;
    }
    if item.background.is_some() {
        score += 5;
    }
    score
}

/// Ids que solo existen en catálogos de anime, vengan tipados como vengan.
fn anime_id(id: &str) -> bool {
    ["kitsu:", "mal:", "anilist:", "anidb:"]
        .iter()
        .any(|prefix| id.starts_with(prefix))
}

#[tauri::command]
pub async fn search_titles(state: Ctx<'_>, query: String) -> Result<Vec<Preview>> {
    let text = query.trim().to_string();
    if text.is_empty() {
        return Ok(Vec::new());
    }

    let rows = state.db.addons()?;
    let mut pending: Vec<(i64, String)> = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();

    for (addon_id, url, _name, value) in rows {
        let Ok(manifest) = serde_json::from_value::<Manifest>(value) else {
            continue;
        };
        let base = addons::base_url(&url);
        for catalog in &manifest.catalogs {
            // Solo los catálogos que declaran búsqueda. El mismo catálogo puede
            // repetirse en el manifiesto: se pide una sola vez.
            if !catalog.extra.iter().any(|e| e.name == "search") {
                continue;
            }
            let target = addons::search_url(&base, &catalog.media_type, &catalog.id, &text);
            if seen_urls.insert(target.clone()) {
                pending.push((addon_id, target));
            }
        }
    }

    if pending.is_empty() {
        return Err(Error::msg(
            "Ninguna de tus fuentes tiene buscador. Añade Cinemeta en Ajustes: es la que busca en películas y series.",
        ));
    }

    let app: &AppState = &state;
    // Un addon muerto no puede dejar la búsqueda esperando 12 s: cada fuente
    // tiene su propio plazo y las que respondan a tiempo se pintan igual.
    let deadline = Duration::from_secs(7);
    let tasks = pending.into_iter().map(|(addon_id, url)| async move {
        match tokio::time::timeout(deadline, fetch_value(app, &url, CATALOG_TTL)).await {
            Ok(Ok(value)) => Ok::<Vec<Preview>, Error>(Preview::from_metas(&value, addon_id)),
            Ok(Err(error)) => Err(error),
            Err(_) => Err(Error::msg("Una fuente tardó demasiado en responder")),
        }
    });

    let needle = fold(&text);
    let mut scored: Vec<(i64, Preview)> = Vec::new();
    let mut last_error: Option<Error> = None;
    let mut had_success = false;

    for result in join_all(tasks).await {
        match result {
            Ok(batch) => {
                had_success = true;
                for mut item in batch {
                    // Kitsu etiqueta sus resultados como `series`/`movie` aunque
                    // sean anime. Con el prefijo del id se corrige la etiqueta y
                    // la ficha se abre en la sección correcta.
                    if anime_id(&item.id) {
                        item.media_type = "anime".to_string();
                    }
                    let score = search_score(&item, &needle);
                    scored.push((score, item));
                }
            }
            Err(error) => last_error = Some(error),
        }
    }

    if scored.is_empty() {
        // Si todas las fuentes fallaron, se dice: "no hay resultados" y "la
        // búsqueda está rota" no son lo mismo. Si alguna respondió vacía, es
        // una búsqueda sin resultados de verdad.
        if !had_success {
            if let Some(error) = last_error {
                return Err(error);
            }
        }
        return Ok(Vec::new());
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.name.to_lowercase().cmp(&b.1.name.to_lowercase()))
    });

    let mut out: Vec<Preview> = Vec::new();
    let mut seen_ids: std::collections::HashSet<(String, String)> =
        std::collections::HashSet::new();
    // El mismo título puede llegar de dos fuentes con ids distintos (tt… y
    // kitsu:…). Se compara por tipo + nombre plegado + año, dejando pasar los
    // remakes que sí comparten nombre.
    let mut seen_titles: Vec<(String, String, Option<String>)> = Vec::new();

    for (_, item) in scored {
        let id_key = (item.media_type.clone(), item.id.clone());
        if !seen_ids.insert(id_key) {
            continue;
        }

        let folded = fold(&item.name);
        let year = release_year(&item);
        let duplicate = seen_titles.iter().any(|(kind, name, known)| {
            *kind == item.media_type
                && *name == folded
                && (known.is_none() || year.is_none() || *known == year)
        });
        if duplicate {
            continue;
        }

        seen_titles.push((item.media_type.clone(), folded, year));
        out.push(item);
        if out.len() >= MAX_SEARCH_RESULTS {
            break;
        }
    }

    Ok(out)
}

// ---------------------------------------------------------------- streams

async fn resolve_for(
    app: &AppState,
    media_type: &str,
    id: &str,
    season: Option<u32>,
    episode: Option<u32>,
) -> Result<Vec<Candidate>> {
    if !app.net.online() {
        return Err(Error::msg(
            "Sin conexión: solo se puede reproducir lo descargado.",
        ));
    }

    let rows = app.db.addons()?;
    // Los ids de Kitsu y el tipo `anime` no se piden por episodio: Torrentio
    // devuelve el pack de la serie y el archivo se elige después por nombre.
    let anime_like = media_type == "anime" || id.starts_with("kitsu:");
    let stream_id = match (season, episode) {
        (Some(s), Some(e)) => format!("{id}:{s}:{e}"),
        _ => id.to_string(),
    };
    let (path_type, path_id) = if anime_like {
        ("movie", id.to_string())
    } else {
        (media_type, stream_id)
    };

    let mut targets = Vec::new();
    for (_addon_id, url, _name, value) in rows {
        let Ok(manifest) = serde_json::from_value::<Manifest>(value) else {
            continue;
        };
        if !manifest.supports("stream") {
            continue;
        }
        let base = addons::base_url(&url);
        targets.push(format!("{}/stream/{}/{}.json", base, path_type, path_id));
    }

    if targets.is_empty() {
        return Err(Error::msg(
            "Ninguna fuente configurada devuelve streams. Añade tu addon de AIOStreams o de torrents en Ajustes.",
        ));
    }

    let tasks = targets
        .into_iter()
        .map(|url| async move { fetch_value(app, &url, 60).await });

    let local_prefs = prefs(app);
    let mut merged = Vec::new();
    for payload in join_all(tasks).await.into_iter().flatten() {
        if let Some(streams) = payload.get("streams") {
            let element = serde_json::json!({ "streams": streams });
            merged.extend(ranking::rank(&element, &local_prefs));
        }
    }

    if merged.is_empty() {
        return Err(Error::msg(
            "La fuente no devolvió torrents para este título. Revisa que tu configuración tenga P2P activado.",
        ));
    }

    merged.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    Ok(merged)
}

#[tauri::command]
pub async fn resolve_streams(
    state: Ctx<'_>,
    media_type: String,
    id: String,
    season: Option<u32>,
    episode: Option<u32>,
) -> Result<Vec<Candidate>> {
    resolve_for(&state, &media_type, &id, season, episode).await
}

/// Ventana de la carrera y techo de tiempo para abrir cada magnet.
const RACE_WINDOW: Duration = Duration::from_secs(4);
const RACE_ADD_TIMEOUT: Duration = Duration::from_secs(15);
const RACE_SIZE: usize = 3;

/// Abre los mejores torrents a la vez y deja el que de verdad mueve bytes.
///
/// La puntuación por sí sola se equivoca: en una prueba real con tres releases
/// de 1080p, dos de ellos —uno con 22 seeders anunciados— descargaron cero
/// bytes en seis segundos. Los bytes medidos son la única señal honesta.
async fn race_candidates(
    app: &AppState,
    candidates: Vec<Candidate>,
) -> Option<(Candidate, Arc<ManagedTorrent>)> {
    // El mismo infohash puede llegar de dos addons a la vez. Abrirlo dos veces
    // devuelve el mismo handle, y la carrera acabaría borrando al ganador como
    // si fuera un perdedor: el torrent pasa a estado nulo y la reproducción
    // muere con "no llegaron los metadatos".
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut racers: Vec<Candidate> = Vec::new();
    for candidate in candidates {
        if candidate.kind != "torrent" || candidate.file_idx.is_none() {
            continue;
        }
        let Some(hash) = candidate.info_hash.clone() else {
            continue;
        };
        if !seen.insert(hash.to_ascii_lowercase()) {
            continue;
        }
        racers.push(candidate);
        if racers.len() >= RACE_SIZE {
            break;
        }
    }

    if racers.is_empty() {
        return None;
    }

    let adds = racers.into_iter().map(|candidate| {
        let engine = app.engine.clone();
        async move {
            let hash = candidate.info_hash.clone()?;
            let idx = candidate.file_idx?;
            let attempt = engine.ensure(&hash, Some(vec![idx]), None, true);
            match tokio::time::timeout(RACE_ADD_TIMEOUT, attempt).await {
                Ok(Ok(handle)) => Some((candidate, handle)),
                _ => None,
            }
        }
    });

    let mut opened: Vec<(Candidate, Arc<ManagedTorrent>)> =
        join_all(adds).await.into_iter().flatten().collect();

    // Segundo cerrojo: dos candidatos distintos pueden resolver al mismo
    // torrent ya gestionado en la sesión.
    let mut unique: Vec<(Candidate, Arc<ManagedTorrent>)> = Vec::with_capacity(opened.len());
    for entry in opened.drain(..) {
        if unique.iter().any(|(_, handle)| Arc::ptr_eq(handle, &entry.1)) {
            continue;
        }
        unique.push(entry);
    }
    let mut opened = unique;

    if opened.is_empty() {
        return None;
    }
    if opened.len() == 1 {
        return opened.pop();
    }

    let handles: Vec<Arc<ManagedTorrent>> = opened.iter().map(|(_, h)| h.clone()).collect();
    let speeds = app.engine.measure(&handles, RACE_WINDOW).await;

    let mut best = 0usize;
    for (index, bytes) in speeds.iter().enumerate() {
        if *bytes > speeds[best] {
            best = index;
        }
    }

    // Si nadie movió un byte, gana el que ya tiene metadatos: los demás pueden
    // estar muertos y esperar por ellos es tirar el tiempo del usuario.
    if speeds[best] == 0 {
        if let Some(index) = opened
            .iter()
            .position(|(_, handle)| !Engine::is_dead(handle) && Engine::has_metadata(handle))
        {
            best = index;
        }
    }

    let winner = opened.swap_remove(best);
    for (_, loser) in opened {
        // Nunca se borra el handle del ganador, aunque el índice se cruzara.
        if Arc::ptr_eq(&loser, &winner.1) {
            continue;
        }
        app.engine.discard(&loser).await;
    }
    Some(winner)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonEpisode {
    pub video_id: Option<String>,
    pub episode: i64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayResult {
    pub url: String,
    pub file: String,
    pub size: u64,
    pub key: String,
}

#[tauri::command]
pub async fn play_candidate(
    state: Ctx<'_>,
    hash: String,
    file_idx: Option<usize>,
    file_name: Option<String>,
    season: Option<u32>,
    episode: Option<u32>,
    start_at: f64,
    context: Option<PlayContext>,
    url: Option<String>,
    headers: Option<Vec<(String, String)>>,
) -> Result<PlayResult> {
    // En el teléfono, una red medida no puede lanzar un torrent sin permiso:
    // un 4K son varios gigas antes de que el usuario se dé cuenta.
    if state.net.metered() && !state.db.get_bool("allow_metered", false) {
        return Err(Error::msg(
            "Estás usando datos móviles. Activa «Permitir datos móviles» en Ajustes para reproducir así.",
        ));
    }

    // Retomar donde se dejó, salvo que la interfaz pida un punto concreto.
    // Va antes que nada: un enlace directo también reanuda.
    let resume_at = if start_at > 1.0 {
        start_at
    } else if let Some(ctx) = &context {
        state
            .db
            .get_progress(&ctx.media_id, ctx.video_id.as_deref())
            .filter(|p| p.position > 25.0 && p.duration > 0.0 && p.position < p.duration * 0.93)
            .map(|p| p.position)
            .unwrap_or(0.0)
    } else {
        0.0
    };

    // Un enlace directo no necesita motor ni carrera: mpv lo abre tal cual.
    // Así funcionan los addons de debrid, de hosters, IPTV y cualquier fuente
    // que no sea P2P. Los headers son los que pide el hoster (`proxyHeaders`).
    if let Some(direct) = url.filter(|u| u.starts_with("http")) {
        let extra = headers.unwrap_or_default();
        state
            .player
            .load(&direct, resume_at, &extra)
            .await
            .map_err(|e| Error::msg(format!("El reproductor no arrancó: {e}")))?;

        if let Some(ctx) = context {
            *state.play_ctx.lock().unwrap_or_else(|e| e.into_inner()) = Some(ctx);
        }

        return Ok(PlayResult {
            url: direct.clone(),
            file: direct,
            size: 0,
            key: String::from("direct"),
        });
    }

    if !state.net.online() {
        return Err(Error::msg("Sin conexión: no se puede arrancar un torrent."));
    }

    // Carrera: se abren los tres mejores y gana el que mueve bytes. El
    // candidato que llega desde la interfaz queda como respaldo si la
    // resolución falla o no hay contexto.
    let mut raced: Option<(Candidate, Arc<ManagedTorrent>)> = None;
    if let Some(ctx) = &context {
        if let Ok(mut candidates) =
            resolve_for(&state, &ctx.media_type, &ctx.media_id, season, episode).await
        {
            // Continuidad de serie: si ya se estaba viendo con un release, ese
            // release pasa primero y el resto conserva su orden por nota. Es lo
            // que Stremio llama `bingeGroup`.
            let preferred = state
                .binge
                .lock()
                .ok()
                .and_then(|map| map.get(&ctx.media_id).cloned());
            if let Some(group) = preferred.as_deref() {
                candidates.sort_by_key(|c| c.binge_group.as_deref() != Some(group));
            }
            raced = race_candidates(&state, candidates).await;
        }
    }

    let raced_group = raced
        .as_ref()
        .and_then(|(candidate, _)| candidate.binge_group.clone());

    // El ganador de la carrera manda, pero si no arranca se prueba el candidato
    // que pidió la interfaz antes de rendirse: la carrera mide bytes durante
    // cuatro segundos, no garantiza que el torrent llegue a tener metadatos.
    let mut handle = match &raced {
        Some((_, handle)) => handle.clone(),
        None => {
            // Sin `fileIdx` no se puede restringir: se añade completo y se
            // elige después el archivo por nombre de episodio.
            let restriction = file_idx.map(|idx| vec![idx]);
            state
                .engine
                .ensure(&hash, restriction, None, true)
                .await
                .map_err(|e| Error::msg(format!("No se pudo abrir el torrent: {e}")))?
        }
    };

    let mut attempt = state.engine.files(&handle, PLAY_METADATA_LIMIT).await;

    if attempt.is_err() && raced.is_some() {
        let restriction = file_idx.map(|idx| vec![idx]);
        if let Ok(fallback) = state.engine.ensure(&hash, restriction, None, true).await {
            if let Ok(files) = state
                .engine
                .files(&fallback, FALLBACK_METADATA_LIMIT)
                .await
            {
                // El ganador de la carrera no sirvió: se suelta para no dejar
                // basura en la sesión ni en el caché.
                state.engine.discard(&handle).await;
                handle = fallback;
                attempt = Ok(files);
            } else {
                state.engine.discard(&fallback).await;
            }
        }
    }

    let files = match attempt {
        Ok(files) => files,
        Err(e) => {
            state.engine.discard(&handle).await;
            return Err(Error::msg(format!("El torrent no arrancó: {e:#}")));
        }
    };

    let idx = {
        let is_video = |name: &str| {
            let lower = name.to_ascii_lowercase();
            [".mkv", ".mp4", ".avi", ".m4v", ".mov", ".webm", ".ts"]
                .iter()
                .any(|ext| lower.ends_with(ext))
        };

        let videos: Vec<(usize, u64)> = files
            .iter()
            .filter(|(_, name, _)| is_video(name))
            .map(|(i, _, len)| (*i, *len))
            .collect();

        let largest = videos.iter().max_by_key(|(_, len)| *len).copied();

        // En un pack (temporada o serie de anime) manda el nombre del episodio.
        let by_name = match (season, episode) {
            (Some(s), Some(e)) if videos.len() > 1 => ranking::pick_file(
                &files,
                Some(s),
                Some(e),
                file_name.as_deref().unwrap_or(""),
            ),
            _ => None,
        };

        match by_name {
            Some(found) => found,
            None => match (file_idx, largest) {
                // Los packs de dudosa procedencia meten un bumper publicitario
                // como primer archivo. Si lo que pide el addon pesa menos de la
                // mitad que el vídeo más grande, es relleno: se ignora.
                (Some(hinted), Some((big_idx, big_len))) if videos.len() > 1 => {
                    let hinted_len = videos
                        .iter()
                        .find(|(i, _)| *i == hinted)
                        .map(|(_, len)| *len)
                        .unwrap_or(0);
                    if hinted_len as f64 >= big_len as f64 * 0.5 {
                        hinted
                    } else {
                        big_idx
                    }
                }
                (Some(hinted), _) if files.iter().any(|(i, _, _)| *i == hinted) => hinted,
                (_, Some((big_idx, _))) => big_idx,
                _ => ranking::pick_file(&files, season, episode, file_name.as_deref().unwrap_or(""))
                    .ok_or_else(|| Error::msg("El torrent no tiene archivos de vídeo"))?,
            },
        }
    };

    let (_, name, len) = files
        .iter()
        .find(|(i, _, _)| *i == idx)
        .cloned()
        .ok_or_else(|| Error::msg("Archivo inexistente en el torrent"))?;

    let key = format!("{}-{}", hash, idx);
    state
        .streamer
        .register(&key, handle.clone(), idx, len, &name);
    let url = state.streamer.url(&key);

    state
        .player
        .load(&url, resume_at, &[])
        .await
        .map_err(|e| Error::msg(format!("El reproductor no arrancó: {e}")))?;

    // Con la reproducción en marcha, se apunta el release para que el próximo
    // episodio salga del mismo grupo.
    if let (Some(ctx), Some(group)) = (context.as_ref(), raced_group) {
        if let Ok(mut map) = state.binge.lock() {
            if map.len() > 64 {
                map.clear();
            }
            map.insert(ctx.media_id.clone(), group);
        }
    }

    // El contexto se guarda después de que mpv arranque: si falla, no se
    // escribe progreso de algo que no se está viendo.
    if let Some(ctx) = context {
        *state.play_ctx.lock().unwrap_or_else(|e| e.into_inner()) = Some(ctx);
    }

    Ok(PlayResult {
        url,
        file: name,
        size: len,
        key,
    })
}

#[tauri::command]
pub async fn player_tracks(state: Ctx<'_>) -> Result<Vec<Track>> {    Ok(state.player.tracks().await)
}

#[tauri::command]
pub async fn set_player_track(state: Ctx<'_>, kind: String, id: i64) -> Result<()> {
    state
        .player
        .set_track(&kind, id)
        .await
        .map_err(|e| Error::msg(e.to_string()))
}

#[tauri::command]
pub async fn get_progress(
    state: Ctx<'_>,
    media_id: String,
    video_id: Option<String>,
) -> Result<Option<Progress>> {
    Ok(state.db.get_progress(&media_id, video_id.as_deref()))
}

#[tauri::command]
pub async fn list_continue(state: Ctx<'_>) -> Result<Vec<ContinueItem>> {
    state.db.list_continue(20)
}

#[tauri::command]
pub async fn watchlist_toggle(
    state: Ctx<'_>,
    media_id: String,
    media_type: String,
    name: String,
    poster: Option<String>,
    backdrop: Option<String>,
    release_info: Option<String>,
) -> Result<bool> {
    state.db.watchlist_toggle(
        &media_id,
        &media_type,
        &name,
        poster.as_deref(),
        backdrop.as_deref(),
        release_info.as_deref(),
    )
}

#[tauri::command]
pub async fn watchlist_has(state: Ctx<'_>, media_id: String) -> Result<bool> {
    Ok(state.db.watchlist_has(&media_id))
}

#[tauri::command]
pub async fn list_watchlist(state: Ctx<'_>) -> Result<Vec<WatchItem>> {
    state.db.list_watchlist()
}

#[tauri::command]
pub async fn video_layout(
    state: Ctx<'_>,
    app: tauri::AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<()> {
    // En escritorio se incrusta una superficie nativa (mpv) y las coordenadas
    // vienen en píxeles CSS de la ventana. En Android la vista la coloca el
    // plugin de Media3: recibe píxeles CSS y aplica la densidad del teléfono.
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::msg("No se pudo obtener la ventana"))?;
        let Ok(hwnd) = window.hwnd() else {
            return Err(Error::msg("No se pudo obtener la ventana"));
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        state.player.set_parent(hwnd.0 as i64);
        state
            .player
            .layout(
                (x * scale).round() as i32,
                (y * scale).round() as i32,
                (width * scale).round() as i32,
                (height * scale).round() as i32,
            )
            .await;
    }

    #[cfg(not(desktop))]
    {
        let _ = &app;
        state
            .player
            .layout(
                x.round() as i32,
                y.round() as i32,
                width.round() as i32,
                height.round() as i32,
            )
            .await;
    }

    Ok(())
}

/// Barras del sistema en píxeles CSS. En escritorio vuelve todo a cero: la
/// ventana ya tiene su marco y el webview no va a sangre.
#[tauri::command]
pub async fn app_insets(app: tauri::AppHandle) -> Result<crate::models::Insets> {
    #[cfg(target_os = "android")]
    {
        Ok(crate::mobile::insets(&app).await)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(crate::models::Insets::default())
    }
}

/// Pantalla completa real en el teléfono: esconde las barras del sistema y
/// gira a horizontal. En escritorio lo hace la API del navegador y aquí no hay
/// nada que tocar.
#[tauri::command]
pub async fn app_fullscreen(app: tauri::AppHandle, active: bool) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        crate::mobile::set_fullscreen(&app, active).await;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (&app, active);
    }
    Ok(())
}

#[tauri::command]
pub async fn player_status(state: Ctx<'_>) -> Result<PlayerStatus> {
    Ok(state.player.status().await)
}

#[tauri::command]
pub async fn player_control(state: Ctx<'_>, action: String, value: Option<f64>) -> Result<()> {
    let result = match action.as_str() {
        "pause" => state.player.pause(true).await,
        "resume" => state.player.pause(false).await,
        "seek" => state.player.seek(value.unwrap_or(0.0)).await,
        "volume" => {
            state
                .player
                .set_property("volume", serde_json::json!(value.unwrap_or(100.0)))
                .await
        }
        "mute" => {
            state
                .player
                .set_property("mute", serde_json::json!(value.unwrap_or(1.0) > 0.5))
                .await
        }
        other => return Err(Error::msg(format!("Acción desconocida: {other}"))),
    };
    result.map_err(|e| Error::msg(e.to_string()))
}

#[tauri::command]
pub async fn stop_playback(state: Ctx<'_>) -> Result<()> {
    let context = {
        let guard = state.play_ctx.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };

    // Se guarda el punto exacto antes de matar el vídeo: los últimos segundos
    // son justo los que la tarea periódica no llegó a escribir.
    if let Some(ctx) = context {
        let status = state.player.status().await;
        if status.active && status.duration > 0.0 {
            let _ = state.db.save_progress(&ctx, status.position, status.duration);
        }
    }

    *state.play_ctx.lock().unwrap_or_else(|e| e.into_inner()) = None;
    state.player.stop().await;
    Ok(())
}

// ---------------------------------------------------------------- descargas

#[tauri::command]
pub async fn queue_download(
    state: Ctx<'_>,
    media_id: String,
    video_id: Option<String>,
    title: String,
    season: Option<i64>,
    episode: Option<i64>,
    hash: String,
    file_idx: i64,
    size_bytes: i64,
) -> Result<i64> {
    state.db.insert_download(
        &media_id,
        video_id.as_deref(),
        &title,
        season,
        episode,
        &hash,
        file_idx,
        size_bytes,
    )
}

/// Descarga una temporada completa. Resuelve cada episodio por separado y
/// agrupa por torrent: si los episodios caen en el mismo pack, se abre el pack
/// una sola vez sin restringir archivos y los N trabajos comparten la descarga.
#[tauri::command]
pub async fn queue_season(
    state: Ctx<'_>,
    media_id: String,
    media_type: String,
    title: String,
    season: i64,
    episodes: Vec<SeasonEpisode>,
) -> Result<usize> {
    let app: &AppState = &state;
    let mut opened: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut queued = 0usize;

    for item in &episodes {
        let Ok(candidates) = resolve_for(
            app,
            &media_type,
            &media_id,
            Some(season as u32),
            Some(item.episode as u32),
        )
        .await
        else {
            continue;
        };

        // El primer candidato que exponga un hash utilizable.
        let Some(best) = candidates
            .iter()
            .find(|c| c.info_hash.is_some() && c.kind == "torrent")
        else {
            continue;
        };
        let Some(hash) = best.info_hash.clone() else {
            continue;
        };

        let handle = state
            .engine
            .ensure(&hash, None, None, true)
            .await
            .map_err(|e| Error::msg(format!("No se pudo abrir el torrent: {e}")))?;
        opened.insert(hash.clone());

        let files = state
            .engine
            .files(&handle, DOWNLOAD_METADATA_LIMIT)
            .await
            .map_err(|e| Error::msg(format!("Sin metadatos: {e:#}")))?;

        let Some(idx) = ranking::pick_file(
            &files,
            Some(season as u32),
            Some(item.episode as u32),
            best.label.as_str(),
        ) else {
            continue;
        };

        let size = files
            .iter()
            .find(|(i, _, _)| *i == idx)
            .map(|(_, _, len)| *len)
            .unwrap_or(0) as i64;

        state.db.insert_download(
            &media_id,
            item.video_id.as_deref(),
            &format!("{} — T{}E{}", title, season, item.episode),
            Some(season),
            Some(item.episode),
            &hash,
            idx as i64,
            size,
        )?;
        queued += 1;
    }

    if queued == 0 {
        return Err(Error::msg(
            "No se encontró ningún torrent utilizable para esta temporada.",
        ));
    }

    Ok(queued)
}

#[tauri::command]
pub async fn list_downloads(state: Ctx<'_>) -> Result<Vec<DownloadRow>> {
    state.db.list_downloads()
}

#[tauri::command]
pub async fn remove_download(state: Ctx<'_>, id: i64) -> Result<()> {
    state.db.remove_download(id)
}

// ---------------------------------------------------------------- ajustes

#[tauri::command]
pub async fn get_settings(state: Ctx<'_>) -> Result<Settings> {
    Ok(Settings {
        locale: state.db.get_setting("locale").unwrap_or_else(|| "es".into()),
        audio_lang: state.db.get_setting("audio_lang").unwrap_or_else(|| "es".into()),
        sub_lang: state.db.get_setting("sub_lang").unwrap_or_else(|| "es".into()),
        allow_metered: state.db.get_bool("allow_metered", false),
        download_dir: state.db.download_dir(),
        resolution: state
            .db
            .get_setting("resolution")
            .unwrap_or_else(|| "1080p".into()),
        listen_incoming: state.db.get_bool("listen_incoming", false),
        sources_url: state.db.get_setting("sources_url").unwrap_or_default(),
    })
}

#[tauri::command]
pub async fn set_setting(state: Ctx<'_>, key: String, value: String) -> Result<()> {
    const ALLOWED: [&str; 8] = [
        "locale",
        "audio_lang",
        "sub_lang",
        "allow_metered",
        "download_dir",
        "resolution",
        "listen_incoming",
        "sources_url",
    ];
    if !ALLOWED.contains(&key.as_str()) {
        return Err(Error::msg(format!("Ajuste desconocido: {key}")));
    }
    state.db.set_setting(&key, &value)?;

    if key == "audio_lang" || key == "sub_lang" {
        let audio = state.db.get_setting("audio_lang").unwrap_or_else(|| "es".into());
        let subs = state.db.get_setting("sub_lang").unwrap_or_else(|| "es".into());
        state.player.set_languages(&audio, &subs);
    }
    Ok(())
}

#[tauri::command]
pub async fn net_state(state: Ctx<'_>) -> Result<NetState> {
    Ok(NetState {
        online: state.net.online(),
        metered: state.net.metered(),
        allow_metered: state.db.get_bool("allow_metered", false),
    })
}
