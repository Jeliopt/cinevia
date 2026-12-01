// Prueba de la biblioteca local: progreso, fila "Continuar viendo" y Mi lista.
//   cargo run --example library
use anyhow::Context;
use cinevia_lib::models::PlayContext;
use cinevia_lib::store::Db;

fn ctx(name: &str) -> PlayContext {
    PlayContext {
        media_id: "tt0000001".into(),
        media_type: "movie".into(),
        video_id: None,
        name: name.into(),
        poster: Some("poster.jpg".into()),
        backdrop: None,
        season: None,
        episode: None,
    }
}

fn main() -> anyhow::Result<()> {
    let path = std::env::temp_dir().join("cinevia-library-test.db");
    let _ = std::fs::remove_file(&path);
    let db = Db::open(&path)?;

    db.save_progress(&ctx("Sintel"), 120.0, 888.0)?;
    let progress = db.get_progress("tt0000001", None).context("sin progreso")?;
    println!("progreso guardado: {:.1}s de {:.1}s", progress.position, progress.duration);

    let cont = db.list_continue(10)?;
    println!("continuar viendo: {} fila(s), primera = {}", cont.len(), cont[0].name);
    assert_eq!(cont.len(), 1, "debería aparecer en Continuar viendo");

    let first = db.watchlist_toggle("tt0000001", "movie", "Sintel", Some("p.jpg"), None, Some("2010"))?;
    let second = db.watchlist_toggle("tt0000001", "movie", "Sintel", Some("p.jpg"), None, Some("2010"))?;
    println!("mi lista: primer toque = {first}, segundo toque = {second}");
    assert!(first && !second, "el botón debe alternar");
    assert!(!db.watchlist_has("tt0000001"), "tras dos toques vuelve a estar fuera");
    assert!(db.list_watchlist()?.is_empty());

    db.watchlist_toggle("tt0000001", "movie", "Sintel", Some("p.jpg"), None, Some("2010"))?;
    assert!(db.watchlist_has("tt0000001"));
    let saved = db.list_watchlist()?;
    println!("mi lista guardada: {} título(s), primero = {}", saved.len(), saved[0].name);

    // Un título terminado no debe seguir en Continuar viendo.
    db.save_progress(&ctx("Sintel"), 880.0, 888.0)?;
    let after = db.list_continue(10)?;
    println!("continuar tras terminar: {} fila(s)", after.len());
    assert!(after.is_empty(), "lo terminado no se ofrece para continuar");

    // Una serie guarda un punto por episodio.
    let episode = PlayContext {
        media_id: "tt0000002".into(),
        media_type: "series".into(),
        video_id: Some("tt0000002:1:3".into()),
        name: "Dexter — T1E3".into(),
        poster: None,
        backdrop: None,
        season: Some(1),
        episode: Some(3),
    };
    db.save_progress(&episode, 300.0, 3000.0)?;
    let row = db.list_continue(10)?;
    println!(
        "serie: {} | T{}E{} | videoId = {:?}",
        row[0].name, row[0].season.unwrap_or(0), row[0].episode.unwrap_or(0), row[0].video_id
    );
    assert_eq!(row[0].video_id.as_deref(), Some("tt0000002:1:3"));

    println!("\nOK: progreso, continuar viendo y mi lista funcionan.");
    Ok(())
}
