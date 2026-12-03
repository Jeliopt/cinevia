use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Lo que el addon manda en `metas[]`. Los campos van todos en `Option` porque
/// Cinemeta, TMDB y los addons comunitarios no rellenan lo mismo.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub name: String,
    pub poster: Option<String>,
    pub poster_shape: Option<String>,
    pub background: Option<String>,
    pub logo: Option<String>,
    pub description: Option<String>,
    pub release_info: Option<String>,
    pub imdb_rating: Option<String>,
    pub genres: Option<Vec<String>>,
    pub addon_id: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub id: String,
    pub name: Option<String>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub thumbnail: Option<String>,
    pub overview: Option<String>,
    pub released: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    #[serde(flatten)]
    pub preview: Preview,
    pub runtime: Option<String>,
    pub year: Option<String>,
    pub cast: Option<Vec<String>>,
    pub director: Option<Vec<String>>,
    pub videos: Vec<Video>,
}

fn text(v: &Value, key: &str) -> Option<String> {
    match v.get(key)? {
        Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn list(v: &Value, key: &str) -> Option<Vec<String>> {
    let arr = v.get(key)?.as_array()?;
    let out: Vec<String> = arr
        .iter()
        .filter_map(|x| x.as_str().map(str::to_string))
        .filter(|s| !s.is_empty())
        .collect();
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

impl Preview {
    pub fn from_value(v: &Value, addon_id: i64) -> Option<Self> {
        let id = text(v, "id")?;
        let media_type = text(v, "type")
            .or_else(|| v.get("types")?.as_array()?.first()?.as_str().map(str::to_string))
            .unwrap_or_else(|| "movie".to_string());

        Some(Self {
            id,
            media_type,
            name: text(v, "name").unwrap_or_else(|| "Sin título".to_string()),
            poster: text(v, "poster"),
            poster_shape: text(v, "posterShape"),
            background: text(v, "background"),
            logo: text(v, "logo"),
            description: text(v, "description"),
            release_info: text(v, "releaseInfo").or_else(|| text(v, "year")),
            imdb_rating: text(v, "imdbRating"),
            genres: list(v, "genres").or_else(|| list(v, "genre")),
            addon_id: Some(addon_id),
        })
    }

    pub fn from_metas(v: &Value, addon_id: i64) -> Vec<Self> {
        v.get("metas")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| Preview::from_value(m, addon_id))
                    .collect()
            })
            .unwrap_or_default()
    }
}

impl Meta {
    pub fn from_value(v: &Value, addon_id: i64) -> Option<Self> {
        let node = v.get("meta").unwrap_or(v);
        let media_type = text(node, "type").unwrap_or_else(|| "movie".to_string());
        let mut preview = Preview::from_value(node, addon_id)?;
        preview.media_type = media_type;

        let videos = node
            .get("videos")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| {
                        Some(Video {
                            id: text(x, "id")?,
                            name: text(x, "name").or_else(|| text(x, "title")),
                            season: x.get("season").and_then(Value::as_i64),
                            episode: x.get("episode").and_then(Value::as_i64).or_else(|| {
                                x.get("number").and_then(Value::as_i64)
                            }),
                            thumbnail: text(x, "thumbnail"),
                            overview: text(x, "overview").or_else(|| text(x, "description")),
                            released: text(x, "released").or_else(|| text(x, "firstAired")),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        Some(Self {
            preview,
            runtime: text(node, "runtime"),
            year: text(node, "year"),
            cast: list(node, "cast"),
            director: list(node, "director"),
            videos,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub key: String,
    pub title: String,
    pub items: Vec<Preview>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogRef {
    pub addon_id: i64,
    pub addon_name: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub id: String,
    pub name: String,
    pub extra: Vec<String>,
    /// Extras que el catálogo exige. Un filtro opcional se puede enviar; uno
    /// obligatorio con un valor inventado devuelve vacío (pasa en `year`).
    pub required: Vec<String>,
    /// Valores que acepta `genre` en este catálogo, según el manifiesto. En el
    /// catálogo `year` de Cinemeta son años; en el resto, géneros.
    pub genre_options: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddonInfo {
    pub id: i64,
    pub url: String,
    pub name: String,
    pub version: Option<String>,
    pub logo: Option<String>,
    pub media_types: Vec<String>,
    pub catalog_count: usize,
    pub has_streams: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayContext {
    pub media_id: String,
    pub media_type: String,
    pub video_id: Option<String>,
    pub name: String,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContinueItem {
    pub media_id: String,
    pub media_type: String,
    pub name: String,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
    pub position: f64,
    pub duration: f64,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub video_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchItem {
    pub media_id: String,
    pub media_type: String,
    pub name: String,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
    pub release_info: Option<String>,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub media_id: String,
    pub video_id: Option<String>,
    pub position: f64,
    pub duration: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub locale: String,
    pub audio_lang: String,
    pub sub_lang: String,
    pub allow_metered: bool,
    pub download_dir: String,
    pub resolution: String,
    pub listen_incoming: bool,
    pub sources_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetState {
    pub online: bool,
    pub metered: bool,
    pub allow_metered: bool,
}

/// Barras del sistema en píxeles CSS. En Android el webview va a sangre y la
/// interfaz necesita saber cuánto ocupa el status bar y la barra de gestos.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Insets {
    pub top: f64,
    pub bottom: f64,
    pub left: f64,
    pub right: f64,
}
