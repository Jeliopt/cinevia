// Prueba de la cadena completa sin interfaz: motor de torrents → servidor
// local con rangos → mpv decodificando. Se ejecuta con:
//   cargo run --example probe
use anyhow::{anyhow, Context};
use cinevia_lib::{streamer::Streamer, torrent::Engine};
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

const SINTEL: &str = "08ada5a7a6183aae1e09d831df6748d566095a10";

fn mpv() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("mpv")
        .join("mpv.exe")
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let base = std::env::temp_dir().join("cinevia-probe");
    let _ = std::fs::remove_dir_all(&base);

    println!("== motor ==");
    let engine = Arc::new(Engine::start(base.join("cache"), false).await?);
    let streamer = Arc::new(Streamer::start(engine.clone()).await?);

    println!("== torrent: sintel ==");
    let handle = engine.ensure(SINTEL, None, None, true).await?;
    let files = engine.files(&handle, Duration::from_secs(60)).await?;
    for (idx, name, len) in &files {
        println!("  [{idx}] {name}  {len} bytes");
    }

    let (idx, name, len) = files
        .iter()
        .filter(|(_, n, _)| {
            let l = n.to_lowercase();
            [".mkv", ".mp4", ".avi", ".webm", ".m4v", ".ts"]
                .iter()
                .any(|e| l.ends_with(e))
        })
        .max_by_key(|(_, _, len)| *len)
        .cloned()
        .context("el torrent no trae vídeo")?;

    println!("== stream ==");
    let key = format!("{SINTEL}-{idx}");
    streamer.register(&key, handle.clone(), idx, len, &name);
    let url = streamer.url(&key);
    println!("  url: {url}");

    // 1) Cabecera completa
    let client = reqwest::Client::new();
    let full = client.get(&url).send().await?;
    println!("  GET sin rango: {}  len={}", full.status(), full.content_length().unwrap_or(0));

    // 2) Rango: es lo que usa mpv para buscar.
    let part = client
        .get(&url)
        .header("Range", "bytes=1048576-2097151")
        .send()
        .await?;
    let content_range = part
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("-")
        .to_string();
    let body = part.bytes().await?;
    println!(
        "  GET con rango: {}  content-range={}  bytes={}",
        body.len(),
        content_range,
        body.len()
    );
    if body.len() != 1_048_576 {
        return Err(anyhow!("el servidor no devolvió el rango pedido"));
    }

    println!("== mpv ==");
    let output = Command::new(mpv())
        .args([
            "--no-video",
            "--ao=null",
            "--length=6",
            "--no-config",
            "--msg-level=all=info",
        ])
        .arg(&url)
        .output()
        .context("no se pudo ejecutar mpv")?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{stdout}\n{stderr}");

    let codec = combined
        .lines()
        .find(|l| l.contains("VO:") || l.contains("Using hardware decoding") || l.contains("Video --vid"))
        .unwrap_or("(sin línea de vídeo)")
        .to_string();
    let exited = combined
        .lines()
        .find(|l| l.contains("Exiting"))
        .unwrap_or("(sin salida)")
        .to_string();

    println!("  {codec}");
    println!("  {exited}");

    if !stdout.contains("Exiting") && !stderr.contains("Exiting") {
        println!("--- salida de mpv ---");
        println!("{}", combined.chars().take(3000).collect::<String>());
        return Err(anyhow!("mpv no llegó a reproducir"));
    }

    println!("\nOK: torrent descargado, servido con rangos y decodificado por mpv.");
    Ok(())
}
