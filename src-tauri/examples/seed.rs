// Inserta el addon de pruebas en la base de datos de la app sin pasar por la
// interfaz. Solo para desarrollo:
//   cargo run --example seed -- "C:\Users\...\AppData\Roaming\app.cinevia.desktop\cinevia.db"
fn main() -> anyhow::Result<()> {
    let path = std::env::args()
        .nth(1)
        .expect("ruta de cinevia.db como primer argumento");
    let mode = std::env::args().nth(2).unwrap_or_default();

    let conn = rusqlite::Connection::open(&path)?;

    // `--list` enseña las fuentes instaladas sin abrir la app.
    if mode == "--list" {
        let mut stmt = conn.prepare("SELECT name, url FROM addons ORDER BY id")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        println!("fuentes instaladas:");
        for row in rows.flatten() {
            println!("  {}  —  {}", row.0, row.1);
        }
        return Ok(());
    }

    // `--clean` borra las fuentes de prueba para dejar la app como recién
    // instalada antes de entregarla.
    if mode == "--clean" {
        let removed = conn.execute(
            "DELETE FROM addons WHERE url LIKE '%127.0.0.1%' OR url LIKE '%localhost%'",
            [],
        )?;
        conn.execute("DELETE FROM http_cache", [])?;
        println!("fuentes de prueba eliminadas: {removed}");
        return Ok(());
    }

    let url = "http://127.0.0.1:7311/manifest.json";
    let manifest = serde_json::json!({
        "id": "org.cinevia.test",
        "version": "1.0.0",
        "name": "Pruebas Cinevia",
        "description": "Torrents públicos de Blender para verificar el reproductor.",
        "resources": ["catalog", "meta", "stream"],
        "types": ["movie"],
        "catalogs": [{ "type": "movie", "id": "test", "name": "Pruebas" }]
    });

    let conn = rusqlite::Connection::open(&path)?;
    conn.execute(
        "INSERT INTO addons (url, name, manifest_json, added_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(url) DO UPDATE SET name = excluded.name, manifest_json = excluded.manifest_json",
        rusqlite::params![
            url,
            "Pruebas Cinevia",
            manifest.to_string(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0)
        ],
    )?;
    conn.execute("DELETE FROM http_cache", [])?;

    println!("addon de pruebas insertado en {path}");
    Ok(())
}
