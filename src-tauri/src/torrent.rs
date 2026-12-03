use anyhow::{anyhow, Context};
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, ListenerMode, ListenerOptions,
    ManagedTorrent, Session, SessionOptions, TorrentStatsState,
};
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Trackers que se añaden a cada magnet. Sin esto, un release viejo sin
/// anuncio en DHT arranca con dos peers o con ninguno.
pub const TRACKERS: &[&str] = &[
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.tracker.cl:1337/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://tracker.openbittorrent.com:6969/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://explodie.org:6969/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://tracker.tiny-vps.com:6969/announce",
    "udp://tracker1.bt.moack.co.kr:80/announce",
    "udp://tracker.theoks.net:6969/announce",
    "udp://open.stealth.si:80/announce",
    "udp://opentracker.io:6969/announce",
    "udp://bt.ktrackers.com:6666/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://tracker.1h.is:6969/announce",
    "http://tracker.openbittorrent.com:80/announce",
    "http://tracker.opentrackr.org:1337/announce",
];

pub struct Engine {
    session: Arc<Session>,
}

/// Tope de espera para tener metadatos al reproducir. Un release vivo los da en
/// segundos; pasado este tiempo, el torrent está muerto y hay que decirlo en vez
/// de dejar el spinner girando.
pub const PLAY_METADATA_LIMIT: Duration = Duration::from_secs(30);

/// Segundo intento, cuando el ganador de la carrera no arrancó. El motor ya
/// está caliente y el enjambre se conoce: no hace falta el tope completo.
pub const FALLBACK_METADATA_LIMIT: Duration = Duration::from_secs(20);

/// Tope para descargas: un pack de temporada tarda más en soltar la lista.
pub const DOWNLOAD_METADATA_LIMIT: Duration = Duration::from_secs(120);

/// Tope para aceptar un magnet. Con `only_files`, librqbit necesita la lista de
/// archivos para aplicarla y se queda esperando los metadatos: si el enjambre
/// está muerto, la llamada no vuelve nunca. Aquí se corta.
pub const ADD_TORRENT_LIMIT: Duration = Duration::from_secs(20);

impl Engine {
    pub async fn start(cache_dir: PathBuf, listen_incoming: bool) -> anyhow::Result<Self> {
        Self::start_with(cache_dir, listen_incoming, false).await
    }

    /// Motor aislado: sin DHT, sin trackers y sin escuchar. Solo lo usa la
    /// prueba de integración, que arma un enjambre en loopback con
    /// `initial_peers`.
    #[cfg(test)]
    pub(crate) async fn start_offline(cache_dir: PathBuf) -> anyhow::Result<Self> {
        Self::start_with(cache_dir, false, true).await
    }

    async fn start_with(
        cache_dir: PathBuf,
        listen_incoming: bool,
        offline: bool,
    ) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&cache_dir)?;

        let mut opts = SessionOptions::default();
        opts.fastresume = true;
        opts.peer_limit = Some(200);

        // En Android `directories` no resuelve un directorio de configuración
        // fiable y el DHT persistente hacía fallar el arranque del motor.
        // DHT sin persistencia y solo IPv4: los peers se siguen encontrando por
        // DHT y por los trackers inyectados, sin depender de $HOME.
        #[cfg(target_os = "android")]
        {
            opts.ipv4_only = true;
            if let Some(dht) = opts.dht.as_mut() {
                dht.persistence = None;
            }
        }

        if offline {
            opts.dht = None;
            opts.disable_trackers = true;
        }

        // Escuchar en un puerto abierto mejora la velocidad, pero Windows pide
        // permiso de firewall la primera vez. Va apagado por defecto: la app
        // arranca sin molestar y el usuario lo activa en Ajustes si quiere.
        if listen_incoming {
            opts.listen = Some(ListenerOptions {
                mode: ListenerMode::TcpAndUtp,
                listen_addr: SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)),
                enable_upnp_port_forwarding: true,
                ..Default::default()
            });
        }

        let session = Session::new_with_opts(cache_dir.clone(), opts)
            .await
            .map_err(|error| {
                log::error!(
                    "motor de torrents: no se pudo iniciar la sesión en {}: {error:#}",
                    cache_dir.display()
                );
                error
            })
            .context("no se pudo iniciar el motor de torrents")?;

        Ok(Self { session })
    }

    fn magnet(hash: &str) -> String {
        let mut url = format!("magnet:?xt=urn:btih:{hash}");
        for tracker in TRACKERS {
            url.push_str("&tr=");
            url.push_str(&urlencoding::encode(tracker));
        }
        url
    }

    /// Añade el torrent si no está ya en la sesión. `files` limita la descarga
    /// a los archivos que se van a usar: bajar un pack de 60 GB para ver un
    /// episodio de 900 MB es el error clásico.
    pub async fn ensure(
        &self,
        hash: &str,
        files: Option<Vec<usize>>,
        output: Option<PathBuf>,
        overwrite: bool,
    ) -> anyhow::Result<Arc<ManagedTorrent>> {
        self.ensure_with_peers(hash, files, output, overwrite, None)
            .await
    }

    /// Igual que `ensure`, con peers iniciales. La prueba de integración lo usa
    /// para conectar con un sembrador local sin depender de DHT ni trackers.
    pub(crate) async fn ensure_with_peers(
        &self,
        hash: &str,
        files: Option<Vec<usize>>,
        output: Option<PathBuf>,
        overwrite: bool,
        peers: Option<Vec<SocketAddr>>,
    ) -> anyhow::Result<Arc<ManagedTorrent>> {
        let options = AddTorrentOptions {
            only_files: files,
            overwrite,
            output_folder: output.map(|p| p.to_string_lossy().to_string()),
            initial_peers: peers,
            ..Default::default()
        };

        let add = AddTorrent::from_url(Self::magnet(hash));
        // `add_torrent` no es instantáneo cuando hay `only_files`: necesita los
        // metadatos para saber qué índices existen. Sin tope, un enjambre muerto
        // deja la reproducción colgada antes de llegar al chequeo de archivos.
        let response = tokio::time::timeout(
            ADD_TORRENT_LIMIT,
            self.session.add_torrent(add, Some(options)),
        )
        .await
        .map_err(|_| {
            anyhow!(
                "el enjambre no entregó los metadatos en {} s",
                ADD_TORRENT_LIMIT.as_secs()
            )
        })??;

        match response {
            AddTorrentResponse::Added(_, handle) => Ok(handle),
            AddTorrentResponse::AlreadyManaged(_, handle) => Ok(handle),
            AddTorrentResponse::ListOnly(_) => Err(anyhow!("el torrent no expone archivos")),
        }
    }

    /// Metadatos listos: hay lista de archivos que se pueda leer.
    pub fn has_metadata(handle: &Arc<ManagedTorrent>) -> bool {
        handle.with_metadata(|_| ()).is_ok()
    }

    /// El motor tiró el torrent: no va a llegar nada más.
    pub fn is_dead(handle: &Arc<ManagedTorrent>) -> bool {
        matches!(handle.stats().state, TorrentStatsState::Error)
    }

    /// Espera a que el motor tenga metadatos y termine de revisar lo que ya hay
    /// en disco.
    ///
    /// `wait_until_initialized()` de librqbit no tiene tope: si ningún peer
    /// entrega los metadatos, la llamada no vuelve y la interfaz se queda con el
    /// spinner para siempre. Y cuando el torrent muere, devuelve el error sin
    /// decir cuál. Aquí hay tope, y el mensaje lleva la fase y el motivo real.
    pub async fn wait_ready(
        &self,
        handle: &Arc<ManagedTorrent>,
        limit: Duration,
    ) -> anyhow::Result<()> {
        let started = Instant::now();

        loop {
            let stats = handle.stats();
            match stats.state {
                TorrentStatsState::Error => {
                    let detail = stats
                        .error
                        .unwrap_or_else(|| "el motor no dio motivo".to_string());
                    return Err(anyhow!("el motor descartó el torrent: {detail}"));
                }
                TorrentStatsState::Live | TorrentStatsState::Paused => return Ok(()),
                TorrentStatsState::Initializing { .. } => {}
            }

            let stage = if Self::has_metadata(handle) {
                "revisando los archivos en disco"
            } else {
                "ningún peer entregó los metadatos"
            };

            if started.elapsed() >= limit {
                return Err(anyhow!(
                    "{stage} tras {} s (hash {:?})",
                    limit.as_secs(),
                    handle.info_hash()
                ));
            }

            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    /// Lista de archivos con su índice real, que es lo que espera `only_files`
    /// y el stream.
    pub async fn files(
        &self,
        handle: &Arc<ManagedTorrent>,
        limit: Duration,
    ) -> anyhow::Result<Vec<(usize, String, u64)>> {
        self.wait_ready(handle, limit).await?;

        let mut out = Vec::new();
        handle.with_metadata(|meta| {
            for (index, info) in meta.file_infos.iter().enumerate() {
                out.push((
                    index,
                    info.relative_filename.to_string_lossy().to_string(),
                    info.len,
                ));
            }
        })?;

        if out.is_empty() {
            return Err(anyhow!("el torrent no tiene archivos"));
        }
        Ok(out)
    }

    pub async fn stream(
        &self,
        handle: &Arc<ManagedTorrent>,
        file_idx: usize,
    ) -> anyhow::Result<impl tokio::io::AsyncRead + tokio::io::AsyncSeek + Unpin + Send> {
        handle
            .clone()
            .stream(file_idx)
            .await
            .context("no se pudo abrir el archivo del torrent")
    }

    /// Frena un torrent sin soltarlo: el archivo parcial y los peers se quedan.
    pub async fn pause(&self, handle: &Arc<ManagedTorrent>) {
        let _ = self.session.pause(handle).await;
    }

    pub async fn unpause(&self, handle: &Arc<ManagedTorrent>) {
        let _ = self.session.unpause(handle).await;
    }

    pub fn progress(&self, handle: &Arc<ManagedTorrent>) -> (u64, u64, bool) {
        let stats = handle.stats();
        (stats.progress_bytes, stats.total_bytes, stats.finished)
    }

    /// Mide cuántos bytes reales entran por torrent en una ventana de tiempo.
    /// Es la única señal honesta de "esto va a cargar rápido": los seeders
    /// del addon mienten, los bytes descargados no.
    pub async fn measure(&self, handles: &[Arc<ManagedTorrent>], window: Duration) -> Vec<u64> {
        let before: Vec<u64> = handles.iter().map(|h| h.stats().progress_bytes).collect();
        tokio::time::sleep(window).await;
        handles
            .iter()
            .zip(before)
            .map(|(h, start)| h.stats().progress_bytes.saturating_sub(start))
            .collect()
    }

    /// Suelta un torrent que perdió la carrera y borra lo que haya escrito.
    pub async fn discard(&self, handle: &Arc<ManagedTorrent>) {
        let _ = self.session.delete(handle.id().into(), true).await;
    }
}

/// Pruebas de integración del motor de torrents.
///
/// Montan un enjambre de verdad en loopback: un sembrador con un archivo local y
/// el motor de la app como leecher, sin DHT ni trackers. Así el camino completo
/// —añadir el magnet, intercambiar metadatos, listar archivos y leer del stream—
/// se comprueba sin depender de internet ni de que un release tenga seeds.
#[cfg(test)]
mod tests {
    use super::*;
    use librqbit::spawn_utils::BlockingSpawner;
    use librqbit::{create_torrent, CreateTorrentOptions};
    use std::io::Write;
    use std::path::Path;
    use tokio::io::AsyncReadExt;

    /// Bytes deterministas: si el stream devuelve otra cosa, la comparación
    /// falla y se ve.
    fn sample_bytes(len: usize) -> Vec<u8> {
        let mut state: u64 = 0x2545_F491_4F6C_DD1D;
        let mut out = Vec::with_capacity(len);
        for _ in 0..len {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            out.push((state & 0xff) as u8);
        }
        out
    }

    fn unique_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "cinevia-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("no se pudo crear el directorio de prueba");
        dir
    }

    /// Sesión sembradora: escucha en loopback, sin DHT ni trackers.
    async fn start_seeder(dir: &Path) -> anyhow::Result<Arc<Session>> {
        let mut opts = SessionOptions::default();
        opts.dht = None;
        opts.disable_trackers = true;
        opts.listen = Some(ListenerOptions {
            mode: ListenerMode::TcpOnly,
            listen_addr: SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            enable_upnp_port_forwarding: false,
            ..Default::default()
        });
        Session::new_with_opts(dir.to_path_buf(), opts).await
    }

    async fn wait_complete(handle: &Arc<ManagedTorrent>, limit: Duration) -> anyhow::Result<()> {
        let started = Instant::now();
        loop {
            let stats = handle.stats();
            if stats.finished {
                return Ok(());
            }
            if matches!(stats.state, TorrentStatsState::Error) {
                return Err(anyhow!("el sembrador murió: {:?}", stats.error));
            }
            if started.elapsed() > limit {
                return Err(anyhow!(
                    "el sembrador no terminó de comprobar el archivo en {} s",
                    limit.as_secs()
                ));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    /// Ejecuta un test en su propio runtime y lo apaga sin esperar a las tareas
    /// bloqueantes. librqbit deja `spawn_blocking` vivos (lecturas de disco,
    /// comprobación de piezas) y el drop normal del runtime se queda esperando:
    /// ahí se colgaba la suite, no en el motor.
    fn run<F>(future: F) -> anyhow::Result<()>
    where
        F: std::future::Future<Output = anyhow::Result<()>>,
    {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(4)
            .enable_all()
            .build()?;
        let out = runtime.block_on(future);
        runtime.shutdown_background();
        out
    }

    #[test]
    fn reproduce_de_punta_a_punta_con_un_sembrador_local() -> anyhow::Result<()> {
        run(async {
            let root = unique_dir("e2e");
        let media_dir = root.join("media");
        std::fs::create_dir_all(&media_dir)?;

        // Dos piezas y pico: el stream tiene que servir datos de la segunda.
        let data = sample_bytes(3 * 1024 * 1024 + 4097);
        let sample = media_dir.join("prueba.bin");
        let mut file = std::fs::File::create(&sample)?;
        file.write_all(&data)?;
        drop(file);
        eprintln!("[e2e] muestra escrita");

        let spawner = BlockingSpawner::new(2);
        let created = create_torrent(
            &sample,
            CreateTorrentOptions {
                name: Some("prueba.bin"),
                ..Default::default()
            },
            &spawner,
        )
        .await?;
        let hash = created.info_hash().as_string();
        // El sembrador necesita el .torrent, no el magnet: sin DHT ni trackers
        // no hay de dónde sacar los metadatos, y el magnet se quedaría pidiendo
        // en el vacío para siempre.
        let torrent_bytes = created.as_bytes()?;
        eprintln!("[e2e] torrent creado {hash}");

        let seeder = start_seeder(&root.join("seed")).await?;
        eprintln!("[e2e] sembrador arriba");
        let added = tokio::time::timeout(
            Duration::from_secs(15),
            seeder.add_torrent(
                AddTorrent::TorrentFileBytes(bytes::Bytes::from(torrent_bytes)),
                Some(AddTorrentOptions {
                    overwrite: true,
                    output_folder: Some(media_dir.to_string_lossy().to_string()),
                    ..Default::default()
                }),
            ),
        )
        .await
        .map_err(|_| anyhow!("el sembrador no aceptó el torrent en 15 s"))??;

        let seed_handle = match added {
            AddTorrentResponse::Added(_, handle) => handle,
            AddTorrentResponse::AlreadyManaged(_, handle) => handle,
            _ => return Err(anyhow!("el sembrador no aceptó el torrent")),
        };
        eprintln!("[e2e] torrent añadido al sembrador");
        wait_complete(&seed_handle, Duration::from_secs(20)).await?;
        eprintln!("[e2e] sembrador con el archivo completo");

        let seed_addr = seeder
            .listen_addr()
            .ok_or_else(|| anyhow!("el sembrador no abrió puerto"))?;
        eprintln!("[e2e] sembrador escucha en {seed_addr}");

        // El motor real de la app, como leecher.
        let engine = Engine::start_offline(root.join("leech")).await?;
        eprintln!("[e2e] motor del leecher arriba");
        let handle = engine
            .ensure_with_peers(&hash, Some(vec![0]), None, true, Some(vec![seed_addr]))
            .await?;
        eprintln!("[e2e] magnet añadido al leecher");

        let files = engine.files(&handle, Duration::from_secs(20)).await?;
        eprintln!("[e2e] metadatos listos: {} archivo(s)", files.len());
        assert_eq!(files.len(), 1, "el torrent de prueba tiene un solo archivo");
        assert_eq!(files[0].1, "prueba.bin");
        assert_eq!(files[0].2 as usize, data.len());

        // Leer del stream: es lo que mpv consume.
        let mut stream = engine.stream(&handle, files[0].0).await?;
        let mut buf = vec![0u8; 512 * 1024];
        stream.read_exact(&mut buf).await?;
        eprintln!("[e2e] {} bytes leídos del stream", buf.len());
        assert_eq!(&buf[..], &data[..buf.len()], "el stream sirve otros bytes");

        engine.discard(&handle).await;
        let _ = std::fs::remove_dir_all(&root);
        Ok(())
    })
    }

    #[test]
    fn un_enjambre_muerto_falla_con_mensaje_claro_y_sin_colgarse() -> anyhow::Result<()> {
        run(async {
            let root = unique_dir("muerto");
            eprintln!("[muerto] dir listo");
            let engine = Engine::start_offline(root.join("leech")).await?;
            eprintln!("[muerto] motor arriba");

            // Hash con forma válida que no existe, y un peer que no contesta.
            let hash = "0123456789abcdef0123456789abcdef01234567";
            let peer = SocketAddr::from((Ipv4Addr::LOCALHOST, 9));

            // El fallo puede llegar al añadir el magnet o al pedir los archivos:
            // lo que no puede pasar es quedarse esperando.
            let started = Instant::now();
            let outcome = async {
                let handle = engine
                    .ensure_with_peers(hash, Some(vec![0]), None, true, Some(vec![peer]))
                    .await?;
                engine
                    .files(&handle, Duration::from_secs(2))
                    .await
                    .map(|_| ())
            }
            .await;
            let elapsed = started.elapsed();
            eprintln!("[muerto] falló en {elapsed:?}");

            assert!(outcome.is_err(), "sin peers no puede haber metadatos");
            let message = format!("{:#}", outcome.unwrap_err());
            assert!(
                message.contains("metadatos"),
                "el mensaje debe decir que faltan metadatos: {message}"
            );
            assert!(
                elapsed < Duration::from_secs(40),
                "el tope tiene que cortar la espera, tardó {elapsed:?}"
            );

            let _ = std::fs::remove_dir_all(&root);
            Ok(())
        })
    }
}
