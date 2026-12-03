//! Mantiene despierto el proceso mientras hay algo que descargar o ver.
//!
//! En escritorio no hace falta: mpv ya impide que la pantalla se apague y el
//! sistema no mata procesos en segundo plano. En Android sí: sin un servicio en
//! primer plano, el sistema congela el motor de torrents en cuanto se apaga la
//! pantalla. Los interesados piden el recurso y lo devuelven; el servicio se
//! enciende con el primero y se apaga con el último.

use std::sync::atomic::{AtomicUsize, Ordering};

pub struct Awake {
    #[cfg(target_os = "android")]
    bridge: std::sync::Arc<crate::mobile::Bridge>,
    holds: AtomicUsize,
}

impl Awake {
    pub fn new(app: &tauri::AppHandle) -> Self {
        #[cfg(target_os = "android")]
        {
            Self {
                bridge: std::sync::Arc::new(crate::mobile::Bridge::new(app)),
                holds: AtomicUsize::new(0),
            }
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = app;
            Self {
                holds: AtomicUsize::new(0),
            }
        }
    }

    /// Pide que el proceso siga vivo. Cada llamada necesita su `release`.
    pub async fn acquire(&self) {
        if self.holds.fetch_add(1, Ordering::SeqCst) == 0 {
            #[cfg(target_os = "android")]
            self.bridge.keep_awake(true).await;
        }
    }

    /// Suelta el recurso. El servicio se apaga solo cuando ya no queda nadie.
    pub async fn release(&self) {
        let mut current = self.holds.load(Ordering::SeqCst);
        loop {
            if current == 0 {
                return;
            }
            match self.holds.compare_exchange(
                current,
                current - 1,
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => {
                    if current == 1 {
                        #[cfg(target_os = "android")]
                        self.bridge.keep_awake(false).await;
                    }
                    return;
                }
                Err(actual) => current = actual,
            }
        }
    }
}
