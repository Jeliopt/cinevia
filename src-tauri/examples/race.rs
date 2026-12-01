// Verificación real de reproducción: pide los torrents de una película a
// Torrentio, puntúa, CORRE una carrera entre los tres mejores midiendo bytes
// reales, y deja que mpv decodifique imagen del ganador.
//   cargo run --example race [imdbId]
use anyhow::{anyhow, Context};
use cinevia_lib::ranking::{self, Candidate, Prefs};
use cinevia_lib::streamer::Streamer;
use cinevia_lib::torrent::Engine;
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

const DEFAULT_ID: &str = "tt0111161"; // The Shawshank Redemption

fn mpv() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("mpv")
        .join("mpv.exe")
}

fn human(bytes: u64) -> String {
    let mb = bytes as f64 / 1_048_576.0;
    if mb >= 1.0 {
        format!("{mb:.1} MB")
    } else {
        format!("{:.0} KB", bytes as f64 / 1024.0)
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let imdb = std::env::args().nth(1).unwrap_or_else(|| DEFAULT_ID.to_string());

    println!("== resolviendo {imdb} en Torrentio ==");
    let url = format!("https://torrentio.strem.fun/stream/movie/{imdb}.json");
    let raw: serde_json::Value = reqwest::get(&url).await?.json().await?;
    let total = raw
        .get("streams")
        .and_then(|s| s.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    println!("  torrents en la respuesta: {total}");

    let prefs = Prefs {
        audio_lang: "es".into(),
        wanted_resolution: "1080p".into(),
        allow_cam: false,
    };
    let ranked = ranking::rank(&raw, &prefs);
    println!("  candidatos tras filtrar: {}", ranked.len());

    println!("\n== top 5 por puntuación ==");
    for (i, c) in ranked.iter().take(5).enumerate() {
        println!(
            "  {}. {:>5}  {:<14} seeders={:<4} {}",
            i + 1,
            c.resolution.clone().unwrap_or_else(|| "?".into()),
            c.quality.clone().unwrap_or_else(|| "?".into()),
            c.seeders.map(|s| s.to_string()).unwrap_or_else(|| "-".into()),
            truncate(&c.label, 58)
        );
    }

    let racers: Vec<Candidate> = ranked
        .iter()
        .filter(|c| c.kind == "torrent" && c.info_hash.is_some())
        .take(3)
        .cloned()
        .collect();

    if racers.is_empty() {
        return Err(anyhow!("Torrentio no devolvió torrents utilizables"));
    }

    let base = std::env::temp_dir().join("cinevia-race");
    let _ = std::fs::remove_dir_all(&base);
    let engine = Arc::new(Engine::start(base.join("cache"), false).await?);

    println!("\n== añadiendo {} torrents a la vez ==", racers.len());
    // En paralelo y con techo de tiempo: un magnet sin seeds no puede
    // bloquear a los demás.
    let adds = racers.iter().map(|c| {
        let engine = engine.clone();
        let c = c.clone();
        async move {
            let hash = c.info_hash.clone().unwrap();
            let idx = c.file_idx.unwrap_or(0);
            let attempt = engine.ensure(&hash, Some(vec![idx]), None, true);
            match tokio::time::timeout(Duration::from_secs(15), attempt).await {
                Ok(Ok(h)) => {
                    println!("  + {} (archivo {idx})", short(&hash));
                    Some((c, h))
                }
                Ok(Err(e)) => {
                    println!("  ! {} no se pudo abrir: {e}", short(&hash));
                    None
                }
                Err(_) => {
                    println!("  ! {} sin metadatos en 15 s", short(&hash));
                    None
                }
            }
        }
    });
    let handles: Vec<_> = futures::future::join_all(adds)
        .await
        .into_iter()
        .flatten()
        .collect();
    if handles.is_empty() {
        return Err(anyhow!("ningún torrent se pudo abrir"));
    }

    println!("\n== carrera: 6 s midiendo bytes reales ==");
    let list: Vec<_> = handles.iter().map(|(_, h)| h.clone()).collect();
    let speeds = engine.measure(&list, Duration::from_secs(6)).await;

    let mut best = 0usize;
    for (i, ((c, h), bytes)) in handles.iter().zip(&speeds).enumerate() {
        let (done, total, _) = engine.progress(h);
        println!(
            "  {}. {:>10}/6s  ({:>5.2} MB/s)  {:<6}  descargado {} de {}",
            i + 1,
            human(*bytes),
            *bytes as f64 / 1_048_576.0 / 6.0,
            c.resolution.clone().unwrap_or_default(),
            human(done),
            if total > 0 { human(total) } else { "-".to_string() }
        );
        if speeds[i] > speeds[best] {
            best = i;
        }
    }

    let (winner_candidate, winner_handle) = handles[best].clone();
    println!(
        "\n== ganador: {} · {} ({}) ==",
        winner_candidate.resolution.clone().unwrap_or_default(),
        winner_candidate.quality.clone().unwrap_or_default(),
        short(winner_candidate.info_hash.as_deref().unwrap_or(""))
    );

    // Los perdedores se sueltan: si no, seguirían bajando en segundo plano.
    for (i, (_, h)) in handles.iter().enumerate() {
        if i != best {
            engine.discard(h).await;
        }
    }

    let files = engine.files(&winner_handle, Duration::from_secs(60)).await?;
    let idx = winner_candidate.file_idx.unwrap_or(0);
    let (_, name, len) = files
        .iter()
        .find(|(i, _, _)| *i == idx)
        .cloned()
        .context("el archivo ganador no existe")?;
    println!("  archivo: {name} ({})", human(len));

    let streamer = Arc::new(Streamer::start(engine.clone()).await?);
    let key = format!("race-{idx}");
    streamer.register(&key, winner_handle.clone(), idx, len, &name);
    let stream_url = streamer.url(&key);

    println!("\n== comprobación HTTP (solo rango) ==");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()?;
    let ranged = client
        .get(&stream_url)
        .header("Range", "bytes=0-1048575")
        .send()
        .await?;
    println!(
        "  GET con rango: {}  content-range={}  content-length={}",
        ranged.status(),
        ranged
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("-"),
        ranged
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("-")
    );
    let body = ranged.bytes().await?;
    println!("  bytes recibidos: {}", human(body.len() as u64));

    println!("\n== mpv decodificando 240 fotogramas (vo=null) ==");
    let started = std::time::Instant::now();
    let out = Command::new(mpv())
        .args([
            "--vo=null",
            "--ao=null",
            "--frames=240",
            "--no-config",
            "--network-timeout=20",
            "--cache=yes",
            "--demuxer-readahead-secs=2",
            "--msg-level=all=info",
        ])
        .arg(&stream_url)
        .output()
        .context("no se pudo ejecutar mpv")?;

    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );

    for line in combined.lines() {
        let l = line.trim();
        if l.contains("VO:") || l.contains("Using hardware decoding") || l.contains("Video --vid")
            || l.contains("Exiting") || l.contains("error") || l.contains("Error")
        {
            println!("  {}", truncate(l, 110));
        }
    }

    if !combined.contains("Exiting") {
        println!("--- salida completa ---");
        println!("{}", combined.chars().take(2000).collect::<String>());
        return Err(anyhow!("mpv no llegó a decodificar"));
    }

    println!(
        "\nOK: 240 fotogramas decodificados en {:.1}s desde el torrent ganador.",
        started.elapsed().as_secs_f32()
    );
    Ok(())
}

fn short(hash: &str) -> String {
    hash.chars().take(10).collect()
}

fn truncate(text: &str, max: usize) -> String {
    let clean = text.replace('\n', " ");
    if clean.chars().count() <= max {
        clean
    } else {
        clean.chars().take(max).collect::<String>() + "…"
    }
}
