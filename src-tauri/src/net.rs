use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Vigilancia de conectividad sin gastar datos de aplicación.
///
/// En escritorio el sondeo es un `connect()` TCP a 1.1.1.1:53 y se cierra al
/// instante: no hay handshake TLS, ni petición DNS, ni cuerpo. En Android se
/// pregunta al sistema por `NetworkCapabilities`, que además distingue WiFi de
/// datos móviles sin abrir un solo socket.
#[derive(Clone)]
pub struct NetWatch {
    online: Arc<AtomicBool>,
    metered: Arc<AtomicBool>,
}

impl NetWatch {
    #[cfg(target_os = "android")]
    pub fn start(bridge: Arc<crate::mobile::Bridge>) -> Self {
        let online = Arc::new(AtomicBool::new(true));
        let metered = Arc::new(AtomicBool::new(false));
        let writer_online = online.clone();
        let writer_metered = metered.clone();

        tauri::async_runtime::spawn(async move {
            loop {
                match bridge.network().await {
                    Ok(info) => {
                        writer_online.store(info.online, Ordering::Relaxed);
                        writer_metered.store(info.metered, Ordering::Relaxed);
                    }
                    // Si el plugin nativo falla, el sondeo TCP sigue siendo una
                    // respuesta honesta: hay ruta a internet o no la hay.
                    Err(_) => {
                        writer_online.store(probe().await, Ordering::Relaxed);
                    }
                }
                tokio::time::sleep(Duration::from_secs(10)).await;
            }
        });

        Self { online, metered }
    }

    #[cfg(not(target_os = "android"))]
    pub fn start() -> Self {
        let online = Arc::new(AtomicBool::new(true));
        let metered = Arc::new(AtomicBool::new(false));
        let writer = online.clone();

        tauri::async_runtime::spawn(async move {
            loop {
                writer.store(probe().await, Ordering::Relaxed);
                tokio::time::sleep(Duration::from_secs(10)).await;
            }
        });

        Self { online, metered }
    }

    pub fn online(&self) -> bool {
        self.online.load(Ordering::Relaxed)
    }

    /// `true` cuando la conexión activa es de datos móviles. En escritorio
    /// siempre es `false`: un cable no se factura por gigas.
    pub fn metered(&self) -> bool {
        self.metered.load(Ordering::Relaxed)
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
