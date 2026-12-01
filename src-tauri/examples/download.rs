// Verifica que una descarga aterriza en disco y que la ruta se resuelve.
// Usa el subtítulo español de Sintel (1,5 KB) para que la prueba dure segundos
// en vez de bajar los 129 MB del vídeo.
//   cargo run --example download
use anyhow::{anyhow, Context};
use cinevia_lib::download::resolve_path;
use cinevia_lib::torrent::Engine;
use std::sync::Arc;
use std::time::{Duration, Instant};

const SINTEL: &str = "08ada5a7a6183aae1e09d831df6748d566095a10";
const SUBTITLE_IDX: usize = 2;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let base = std::env::temp_dir().join("cinevia-download-test");
    let _ = std::fs::remove_dir_all(&base);
    let out = base.join("salida");
    std::fs::create_dir_all(&out)?;

    println!("== motor ==");
    let engine = Arc::new(Engine::start(base.join("cache"), false).await?);

    println!("== descarga restringida al subtítulo ==");
    let handle = engine
        .ensure(SINTEL, Some(vec![SUBTITLE_IDX]), Some(out.clone()), true)
        .await?;

    let files = engine.files(&handle, Duration::from_secs(60)).await?;
    let (_, relative, expected) = files
        .iter()
        .find(|(idx, _, _)| *idx == SUBTITLE_IDX)
        .cloned()
        .context("el torrent no tiene ese archivo")?;
    println!("  archivo: {relative} ({expected} bytes)");

    let started = Instant::now();
    loop {
        let (done, total, finished) = engine.progress(&handle);
        if finished {
            println!("  terminado: {done}/{total} bytes en {:.1}s", started.elapsed().as_secs_f32());
            break;
        }
        if started.elapsed() > Duration::from_secs(120) {
            return Err(anyhow!("no terminó en 120 s ({done}/{total})"));
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }

    let path = resolve_path(&out.to_string_lossy(), &relative)
        .ok_or_else(|| anyhow!("el archivo no apareció en disco"))?;
    let meta = std::fs::metadata(&path)?;
    let head = std::fs::read(&path)?;
    let sample = String::from_utf8_lossy(&head[..head.len().min(60)]).to_string();

    println!("  ruta: {path}");
    println!("  tamaño: {} bytes", meta.len());
    println!("  primeras líneas: {:?}", sample.lines().next().unwrap_or(""));

    if meta.len() != expected {
        return Err(anyhow!("tamaño {0} != esperado {expected}", meta.len()));
    }
    if !sample.trim_start().starts_with('1') {
        return Err(anyhow!("el archivo no parece un SRT"));
    }

    println!("\nOK: la descarga escribe el archivo correcto y la ruta se resuelve.");
    Ok(())
}
