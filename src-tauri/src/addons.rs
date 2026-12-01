use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Subconjunto del manifiesto de Stremio que la app usa de verdad.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub logo: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub resources: Vec<Value>,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default)]
    pub catalogs: Vec<Catalog>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    #[serde(rename = "type")]
    pub media_type: String,
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub extra: Vec<Extra>,
    /// Lista suelta de géneros que algunos addons ponen en el catálogo en vez
    /// de dentro de `extra`. Cinemeta y Kitsu la rellenan.
    #[serde(default)]
    pub genres: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extra {
    pub name: String,
    #[serde(default)]
    pub is_required: bool,
    /// Valores admitidos del extra (`genre` sobre todo). Sin esto la UI
    /// tendría que inventarse los chips.
    #[serde(default)]
    pub options: Vec<String>,
}

impl Manifest {
    /// `resources` puede venir como `["catalog","meta"]` o como
    /// `[{"name":"catalog","types":["movie"]}]`. Las dos formas son válidas.
    pub fn supports(&self, resource: &str) -> bool {
        self.resources.iter().any(|r| match r {
            Value::String(s) => s == resource,
            Value::Object(_) => r.get("name").and_then(Value::as_str) == Some(resource),
            _ => false,
        })
    }

    pub fn catalog(&self, id: &str) -> Option<&Catalog> {
        self.catalogs.iter().find(|c| c.id == id)
    }
}

/// Acepta "cine.com", "https://cine.com/", "https://cine.com/manifest.json".
pub fn manifest_url(input: &str) -> String {
    let raw = input.trim();
    let with_scheme = if raw.starts_with("http://") || raw.starts_with("https://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };
    let trimmed = with_scheme.trim_end_matches('/').to_string();
    if trimmed.ends_with("/manifest.json") {
        trimmed
    } else {
        format!("{trimmed}/manifest.json")
    }
}

pub fn base_url(manifest: &str) -> String {
    manifest.trim_end_matches('/').trim_end_matches("/manifest.json").to_string()
}

/// El segmento `extra` de Stremio es `clave=valor&clave2=valor2` con los
/// valores escapados pero con `=` y `&` intactos. Escapar la cadena entera
/// rompe el addon.
fn encode_extra(extra: &str) -> String {
    extra
        .split('&')
        .filter(|part| !part.is_empty())
        .map(|part| match part.split_once('=') {
            Some((k, v)) => format!("{}={}", k, urlencoding::encode(v)),
            None => urlencoding::encode(part).to_string(),
        })
        .collect::<Vec<_>>()
        .join("&")
}

pub fn catalog_url(base: &str, media_type: &str, id: &str, extra: Option<&str>) -> String {
    match extra.map(str::trim).filter(|e| !e.is_empty()) {
        Some(e) => format!("{}/catalog/{}/{}/{}.json", base, media_type, id, encode_extra(e)),
        None => format!("{}/catalog/{}/{}.json", base, media_type, id),
    }
}

pub fn meta_url(base: &str, media_type: &str, id: &str) -> String {
    format!(
        "{}/meta/{}/{}.json",
        base,
        media_type,
        urlencoding::encode(id)
    )
}

pub fn search_url(base: &str, media_type: &str, catalog_id: &str, query: &str) -> String {
    format!(
        "{}/catalog/{}/{}/search={}.json",
        base,
        media_type,
        catalog_id,
        urlencoding::encode(query)
    )
}

pub async fn fetch_manifest(http: &reqwest::Client, url: &str) -> Result<Manifest> {
    let response = http.get(url).send().await?;
    if !response.status().is_success() {
        return Err(Error::msg(format!(
            "El addon respondió {} en {}",
            response.status(),
            url
        )));
    }
    let manifest: Manifest = response.json().await?;
    if manifest.name.trim().is_empty() {
        return Err(Error::msg("El manifiesto no tiene nombre: no parece un addon"));
    }
    Ok(manifest)
}
