use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Un candidato ya normalizado: lo que la interfaz puede enseñar y lo que el
/// motor puede abrir. Nada de esto sale de adivinar; todo viene del addon.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: String,
    pub kind: String,
    pub info_hash: Option<String>,
    pub file_idx: Option<usize>,
    pub url: Option<String>,
    pub label: String,
    pub source: String,
    pub resolution: Option<String>,
    pub quality: Option<String>,
    pub languages: Vec<String>,
    pub seeders: Option<u32>,
    pub size_bytes: Option<u64>,
    pub cached: bool,
    /// `behaviorHints.bingeGroup` del addon: identifica el release exacto.
    pub binge_group: Option<String>,
    /// `behaviorHints.videoSize` del addon, cuando no hay tamaño en la etiqueta.
    pub video_size: Option<u64>,
    /// `behaviorHints.proxyHeaders.request`: cabeceras que exige el hoster.
    pub headers: Vec<(String, String)>,
    pub score: f64,
    pub reasons: Vec<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RawStream {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    info_hash: Option<String>,
    #[serde(default)]
    file_idx: Option<usize>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    behavior_hints: Option<Value>,
}

fn clean_hash(raw: &str) -> Option<String> {
    let value = raw.trim().to_ascii_lowercase();
    if value.len() == 40 && value.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(value)
    } else {
        None
    }
}

fn first_uint(haystack: &str, needles: &[&str]) -> Option<u32> {
    for needle in needles {
        if let Some(pos) = haystack.find(needle) {
            let rest = &haystack[pos + needle.len()..];
            let digits: String = rest
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(value) = digits.parse::<u32>() {
                return Some(value);
            }
        }
    }
    None
}

fn parse_size(text: &str) -> Option<u64> {
    let bytes: Vec<char> = text.chars().collect();
    for i in 0..bytes.len() {
        if !bytes[i].is_ascii_digit() {
            continue;
        }
        let mut number = String::new();
        let mut j = i;
        while j < bytes.len() && (bytes[j].is_ascii_digit() || bytes[j] == '.' || bytes[j] == ',') {
            if bytes[j] != ',' {
                number.push(bytes[j]);
            }
            j += 1;
        }
        while j < bytes.len() && bytes[j] == ' ' {
            j += 1;
        }
        let unit: String = bytes[j..(j + 2).min(bytes.len())].iter().collect();
        let factor = match unit.to_ascii_uppercase().as_str() {
            "GB" => 1_073_741_824.0,
            "MB" => 1_048_576.0,
            "KB" => 1_024.0,
            "TB" => 1_099_511_627_776.0,
            _ => continue,
        };
        if let Ok(value) = number.parse::<f64>() {
            return Some((value * factor) as u64);
        }
    }
    None
}

fn resolution_of(text: &str) -> Option<&'static str> {
    let lower = text.to_ascii_lowercase();
    let table = [
        ("2160p", "2160p"),
        ("4k", "2160p"),
        ("uhd", "2160p"),
        ("1440p", "1440p"),
        ("1080p", "1080p"),
        ("fhd", "1080p"),
        ("720p", "720p"),
        ("576p", "576p"),
        ("480p", "480p"),
        ("360p", "360p"),
    ];
    for (needle, label) in table {
        if lower.contains(needle) {
            return Some(label);
        }
    }
    None
}

fn quality_of(text: &str) -> Option<&'static str> {
    let lower = text.to_ascii_lowercase();
    let table = [
        ("remux", "BluRay REMUX"),
        ("bluray", "BluRay"),
        ("blu-ray", "BluRay"),
        ("web-dl", "WEB-DL"),
        ("webdl", "WEB-DL"),
        ("webrip", "WEBRip"),
        ("web", "WEBRip"),
        ("hdrip", "HDRip"),
        ("dvdrip", "DVDRip"),
        ("hdtv", "HDTV"),
        ("cam", "CAM"),
        ("telesync", "TS"),
    ];
    for (needle, label) in table {
        if lower.contains(needle) {
            return Some(label);
        }
    }
    None
}

fn languages_of(text: &str) -> Vec<String> {
    let lower = text.to_ascii_lowercase();
    let mut out = Vec::new();
    for (needle, label) in [
        ("latino", "Latino"),
        ("castellano", "Castellano"),
        ("español", "Español"),
        ("espanol", "Español"),
        ("spanish", "Español"),
        ("dual", "Dual"),
        ("multi", "Multi"),
        ("ingles", "Inglés"),
        ("inglés", "Inglés"),
        ("english", "Inglés"),
    ] {
        if lower.contains(needle) && !out.iter().any(|l| l == label) {
            out.push(label.to_string());
        }
    }
    out
}

fn rank_resolution(res: Option<&str>, wanted: &str) -> f64 {
    let order = ["2160p", "1440p", "1080p", "720p", "576p", "480p", "360p"];
    let target = order.iter().position(|r| *r == wanted).unwrap_or(2) as i32;
    match res.and_then(|r| order.iter().position(|o| *o == r)) {
        Some(idx) => {
            let idx = idx as i32;
            if idx == target {
                1.0
            } else if idx < target {
                // Mejor de lo pedido no molesta; peor sí.
                0.8 - ((target - idx) as f64 * 0.1)
            } else {
                0.8 - ((idx - target) as f64 * 0.25)
            }
        }
        None => 0.15,
    }
}

fn quality_rank(quality: Option<&str>) -> f64 {    match quality {
        Some("BluRay REMUX") => 1.0,
        Some("BluRay") => 0.95,
        Some("WEB-DL") => 0.85,
        Some("WEBRip") => 0.7,
        Some("HDRip") => 0.55,
        Some("DVDRip") => 0.45,
        Some("HDTV") => 0.4,
        Some("CAM") | Some("TS") => 0.0,
        _ => 0.5,
    }
}

/// Marca de debrid en la etiqueta: `[RD+]` es copia ya cacheada (arranca
/// instantáneo) y `[RD download]` obliga al servicio a bajarlo antes de servir.
fn debrid_state(haystack: &str) -> Option<bool> {
    for tag in ["RD", "AD", "PM", "DL", "TB", "ED", "OC", "PIO", "HW"] {
        if haystack.contains(&format!("[{tag}+]")) {
            return Some(true);
        }
        if haystack.contains(&format!("[{tag} download]")) {
            return Some(false);
        }
    }
    None
}

pub struct Prefs {
    pub audio_lang: String,
    pub wanted_resolution: String,
    pub allow_cam: bool,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            audio_lang: "es".into(),
            wanted_resolution: "1080p".into(),
            allow_cam: false,
        }
    }
}

/// Convierte la respuesta cruda de `/stream/...` en candidatos puntuados.
pub fn rank(streams: &Value, prefs: &Prefs) -> Vec<Candidate> {
    let items = streams
        .get("streams")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();

    for item in items {
        let Ok(raw) = serde_json::from_value::<RawStream>(item) else {
            continue;
        };

        let hint_name = raw
            .behavior_hints
            .as_ref()
            .and_then(|h| h.get("filename"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        // Stremio marca cada release con un grupo estable. Con él, el episodio
        // siguiente sale del mismo encode en vez de cambiar de calidad y audio a
        // mitad de temporada.
        let binge_group = raw
            .behavior_hints
            .as_ref()
            .and_then(|h| h.get("bingeGroup"))
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|g| !g.is_empty());

        let video_size = raw
            .behavior_hints
            .as_ref()
            .and_then(|h| h.get("videoSize"))
            .and_then(Value::as_u64)
            .filter(|s| *s > 0);

        // Un hoster que exige Referer o User-Agent devuelve 403 sin ellos. El
        // addon los manda en `proxyHeaders.request`; se pasan a mpv tal cual.
        let headers: Vec<(String, String)> = raw
            .behavior_hints
            .as_ref()
            .and_then(|h| h.get("proxyHeaders"))
            .and_then(|p| p.get("request"))
            .and_then(Value::as_object)
            .map(|map| {
                map.iter()
                    .filter_map(|(name, value)| {
                        value.as_str().map(|v| (name.clone(), v.to_string()))
                    })
                    .collect()
            })
            .unwrap_or_default();

        let haystack = format!(
            "{} {} {} {} {}",
            raw.name.clone().unwrap_or_default(),
            raw.title.clone().unwrap_or_default(),
            raw.description.clone().unwrap_or_default(),
            hint_name,
            raw.url.clone().unwrap_or_default(),
        );

        let info_hash = raw.info_hash.as_deref().and_then(clean_hash);
        let direct_url = raw.url.clone().filter(|u| u.starts_with("http"));
        let kind = if info_hash.is_some() {
            "torrent"
        } else if direct_url.is_some() {
            "http"
        } else {
            continue;
        };

        let resolution = resolution_of(&haystack).map(str::to_string);
        let quality = quality_of(&haystack).map(str::to_string);

        if !prefs.allow_cam && matches!(quality.as_deref(), Some("CAM") | Some("TS")) {
            continue;
        }

        let languages = languages_of(&haystack);
        let seeders = first_uint(&haystack, &["👤", "👥", "Seeders:", "seeders:", "Seeder:", "S:"]);
        // El tamaño del vídeo que manda el addon es más fiable que el texto de
        // la etiqueta, que a veces ni existe.
        let size_bytes = video_size.or_else(|| parse_size(&haystack));
        let debrid = debrid_state(&haystack);
        let cached = debrid == Some(true)
            || haystack.contains('⚡')
            || haystack.to_ascii_lowercase().contains("cached");

        let lang_match = if prefs.audio_lang.is_empty() {
            0.5
        } else {
            let wanted = prefs.audio_lang.to_ascii_lowercase();
            let hit = languages.iter().any(|l| {
                let l = l.to_ascii_lowercase();
                (wanted == "es" && (l.contains("espa") || l.contains("latino") || l.contains("castellano")))
                    || (wanted == "en" && (l.contains("ingl") || l.contains("english")))
                    || l.contains(&wanted)
            });
            if hit {
                1.0
            } else if languages.is_empty() {
                0.35
            } else if languages.iter().any(|l| l == "Dual" || l == "Multi") {
                0.7
            } else {
                0.05
            }
        };

        let health = match seeders {
            Some(s) => (s as f64 + 1.0).ln() / 5.5,
            None => 0.2,
        }
        .clamp(0.0, 1.0);

        let mut score = 4.0 * lang_match
            + 3.0 * rank_resolution(resolution.as_deref(), &prefs.wanted_resolution)
            + 2.0 * health
            + 1.5 * quality_rank(quality.as_deref())
            + if cached { 1.6 } else { 0.0 };

        // Un debrid que todavía tiene que bajar el torrent no es más rápido que
        // el enjambre: que no gane por llevar la etiqueta del servicio.
        if debrid == Some(false) {
            score -= 1.0;
        }

        if kind == "http" {
            // Un enlace directo no depende de la salud del enjambre.
            score += 1.2;
        }
        if resolution.is_none() {
            score -= 0.5;
        }
        if languages.is_empty() {
            score -= 0.5;
        }
        if size_bytes.is_some_and(|b| b > 60 * 1024 * 1024 * 1024) {
            score -= 1.0;
        }
        // Un torrent sin seeds no arranca; que no compita con los que sí.
        if seeders == Some(0) {
            score -= 3.0;
        }

        let mut reasons = Vec::new();
        if lang_match >= 0.7 {
            reasons.push("idioma".to_string());
        }
        if seeders.is_some_and(|s| s >= 20) {
            reasons.push("buena salud".to_string());
        }
        if cached {
            reasons.push("cacheado".to_string());
        }
        if let Some(r) = resolution.clone() {
            reasons.push(r);
        }

        let label = raw
            .title
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .or_else(|| raw.name.as_deref().map(str::trim).map(str::to_string))
            .unwrap_or_else(|| "Fuente".to_string());

        out.push(Candidate {
            id: format!(
                "{}::{}",
                info_hash.clone().unwrap_or_else(|| direct_url.clone().unwrap_or_default()),
                raw.file_idx.unwrap_or(usize::MAX)
            ),
            kind: kind.to_string(),
            info_hash,
            file_idx: raw.file_idx,
            url: direct_url,
            label: label.lines().take(2).collect::<Vec<_>>().join(" · "),
            source: raw.name.unwrap_or_default(),
            resolution,
            quality,
            languages,
            seeders,
            size_bytes,
            cached,
            binge_group,
            video_size,
            headers,
            score,
            reasons,
        });
    }

    out.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    out.dedup_by(|a, b| a.id == b.id);

    // Un release sin un solo seeder no se puede ver: por muy BluRay REMUX que
    // sea, si nadie lo comparte el magnet se queda pidiendo metadatos para
    // siempre y bloquea la reproducción. Solo se conservan si no queda nada.
    let has_healthy = out.iter().any(|c| c.seeders.is_some_and(|s| s > 0));
    if has_healthy {
        out.retain(|c| !c.seeders.is_some_and(|s| s == 0));
    }

    out
}

/// Elige el índice de archivo que corresponde al episodio dentro de un pack,
/// mirando el nombre de cada archivo. Sin esto, un pack de temporada
/// reproduciría el primer episodio siempre.
pub fn pick_file(files: &[(usize, String, u64)], season: Option<u32>, episode: Option<u32>, hint: &str) -> Option<usize> {
    if files.is_empty() {
        return None;
    }
    if files.len() == 1 {
        return Some(files[0].0);
    }

    if let (Some(s), Some(e)) = (season, episode) {
        let patterns = [
            format!("s{:02}e{:02}", s, e),
            format!("s{}e{}", s, e),
            format!("{}x{:02}", s, e),
            format!("[{:02}]", e),
            format!("e{:02}", e),
            // Anime: "Serie - 01 [1080p]" es el patrón más común.
            format!(" - {:02} ", e),
            format!(" - {:02}.", e),
            format!(" - {:02}[", e),
        ];
        for (idx, name, _len) in files {
            let lower = name.to_ascii_lowercase();
            if patterns.iter().any(|p| lower.contains(p.as_str())) {
                return Some(*idx);
            }
        }
    }

    // Sin patrón claro, el archivo más grande con extensión de vídeo.
    let mut best: Option<(usize, u64)> = None;
    for (idx, name, len) in files {
        let lower = name.to_ascii_lowercase();
        let is_video = [".mkv", ".mp4", ".avi", ".m4v", ".mov", ".webm", ".ts"]
            .iter()
            .any(|ext| lower.ends_with(ext));
        let matches_hint = !hint.is_empty() && lower.contains(&hint.to_ascii_lowercase());
        if is_video || matches_hint {
            if best.is_none_or(|(_, l)| *len > l) {
                best = Some((*idx, *len));
            }
        }
    }
    best.map(|(idx, _)| idx).or(Some(files[0].0))
}
