use crate::torrent::Engine;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use librqbit::ManagedTorrent;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use tokio_util::io::ReaderStream;

/// Sin un byte en este tiempo, el enjambre está muerto. Devolver un error deja
/// que mpv falle y la interfaz lo cuente; colgarse deja al usuario mirando un
/// spinner que no termina nunca.
const STREAM_OPEN_LIMIT: Duration = Duration::from_secs(30);

#[derive(Clone)]
struct Entry {
    torrent: Arc<ManagedTorrent>,
    file_idx: usize,
    len: u64,
    mime: String,
}

#[derive(Clone)]
struct ServerState {
    engine: Arc<Engine>,
    entries: Arc<RwLock<HashMap<String, Entry>>>,
}

/// Servidor local que convierte un FileStream del torrent en una URL con
/// rangos. mpv pide rangos como si fuera un archivo en disco; de ahí sale el
/// seek instantáneo y la lectura en varios hilos.
pub struct Streamer {
    addr: SocketAddr,
    state: ServerState,
}

fn mime_for(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
        "video/mp4"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mkv") {
        "video/x-matroska"
    } else if lower.ends_with(".avi") {
        "video/x-msvideo"
    } else {
        "application/octet-stream"
    }
}

impl Streamer {
    pub async fn start(engine: Arc<Engine>) -> anyhow::Result<Self> {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
        let addr = listener.local_addr()?;

        let state = ServerState {
            engine,
            entries: Arc::new(RwLock::new(HashMap::new())),
        };

        let app = Router::new()
            .route("/s/{key}", get(serve).head(serve))
            .with_state(state.clone());

        tauri::async_runtime::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        Ok(Self { addr, state })
    }

    pub fn register(
        &self,
        key: &str,
        torrent: Arc<ManagedTorrent>,
        file_idx: usize,
        len: u64,
        name: &str,
    ) {
        let entry = Entry {
            torrent,
            file_idx,
            len,
            mime: mime_for(name).to_string(),
        };
        if let Ok(mut map) = self.state.entries.write() {
            map.insert(key.to_string(), entry);
        }
    }

    pub fn url(&self, key: &str) -> String {
        format!("http://{}/s/{}", self.addr, key)
    }
}

/// `bytes=100-`, `bytes=100-200`, `bytes=-500`. Devuelve (start, end) inclusivo.
fn parse_range(raw: &str, len: u64) -> Option<(u64, u64)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    // Varios rangos a la vez: se sirve el primero, que es lo que hace falta.
    let first = spec.split(',').next()?.trim();
    let (start_raw, end_raw) = first.split_once('-')?;

    if start_raw.is_empty() {
        let suffix: u64 = end_raw.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = len.saturating_sub(suffix);
        return Some((start, len.saturating_sub(1)));
    }

    let start: u64 = start_raw.parse().ok()?;
    if start >= len {
        return None;
    }
    let end = if end_raw.is_empty() {
        len - 1
    } else {
        end_raw.parse::<u64>().ok()?.min(len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn http_log(line: &str) {
    // Diagnóstico opcional: con CINEVIA_HTTP_LOG=<ruta> se apunta cada
    // petición que entra al servidor de streaming.
    if let Ok(path) = std::env::var("CINEVIA_HTTP_LOG") {
        use std::io::Write;
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(file, "{line}");
        }
    }
}

async fn serve(
    State(state): State<ServerState>,
    Path(key): Path<String>,
    headers: HeaderMap,
) -> Response {
    let range_header = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("-")
        .to_string();
    http_log(&format!("-> /s/{key} range={range_header}"));

    let entry = match state.entries.read() {
        Ok(map) => map.get(&key).cloned(),
        Err(_) => None,
    };

    let Some(entry) = entry else {
        http_log("   sin entrada");
        return (StatusCode::NOT_FOUND, "stream desconocido").into_response();
    };

    http_log(&format!(
        "   entrada: idx={} len={}",
        entry.file_idx, entry.len
    ));

    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let has_range = range.is_some();

    let (start, end) = match range {
        Some(raw) => match parse_range(&raw, entry.len) {
            Some(bounds) => bounds,
            None => {
                let mut resp = (StatusCode::RANGE_NOT_SATISFIABLE, "").into_response();
                let _ = resp.headers_mut().insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes */{}", entry.len)).unwrap(),
                );
                return resp;
            }
        },
        None => (0, entry.len.saturating_sub(1)),
    };

    let length = end - start + 1;

    // El torrent se guarda ya resuelto al registrar el stream: aquí no se
    // habla con la sesión ni con la red, solo se abre el archivo.
    let opened = tokio::time::timeout(
        STREAM_OPEN_LIMIT,
        state.engine.stream(&entry.torrent, entry.file_idx),
    )
    .await;

    let mut file = match opened {
        Ok(Ok(file)) => file,
        Ok(Err(error)) => {
            http_log(&format!("   stream() fallo: {error}"));
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("no se pudo abrir el archivo: {error}"),
            )
                .into_response();
        }
        Err(_) => {
            // El enjambre dejó de responder después de los metadatos: mejor que
            // mpv reciba un 503 y lo cuente, a quedarse pidiendo para siempre.
            http_log("   stream() sin datos: tiempo agotado");
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                "el enjambre no entregó datos a tiempo",
            )
                .into_response();
        }
    };
    http_log("   stream abierto");

    if file.seek(SeekFrom::Start(start)).await.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "seek falló").into_response();
    }

    let reader = file.take(length);
    let body = Body::from_stream(ReaderStream::new(reader));

    let status = if has_range {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    };

    let mut response = Response::new(body);
    *response.status_mut() = status;
    let out = response.headers_mut();
    let _ = out.insert(header::CONTENT_TYPE, HeaderValue::from_str(&entry.mime).unwrap());
    let _ = out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let _ = out.insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&length.to_string()).unwrap(),
    );
    if status == StatusCode::PARTIAL_CONTENT {
        let _ = out.insert(
            header::CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {}-{}/{}", start, end, entry.len)).unwrap(),
        );
    }
    response
}
