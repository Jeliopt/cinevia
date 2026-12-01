use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Vigilancia de conectividad sin gastar datos de aplicación.
///
/// El sondeo es un `connect()` TCP a 1.1.1.1:53 y se cierra al instante: no
/// hay handshake TLS, ni petición DNS, ni cuerpo. Sirve para lo único que
/// necesitamos: saber si hay ruta a internet antes de lanzar un torrent.
pub struct NetWatch {
    online: Arc<AtomicBool>,
}

impl NetWatch {
    pub fn start() -> Self {
        let flag = Arc::new(AtomicBool::new(true));
        let writer = flag.clone();

        tauri::async_runtime::spawn(async move {
            loop {
                let ok = probe().await;
                writer.store(ok, Ordering::Relaxed);
                tokio::time::sleep(Duration::from_secs(10)).await;
            }
        });

        Self { online: flag }
    }

    pub fn online(&self) -> bool {
        self.online.load(Ordering::Relaxed)
    }
}

async fn probe() -> bool {
    matches!(
        tokio::time::timeout(
            Duration::from_secs(3),
            tokio::net::TcpStream::connect("1.1.1.1:53")
        )
        .await,
        Ok(Ok(_))
    )
}
