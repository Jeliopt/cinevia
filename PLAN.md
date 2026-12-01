# Cinevia — estado y hoja de ruta

El plan original se cumplió. Esto es lo que queda.

## Hecho

| Fase | Estado |
|---|---|
| M0 scaffold, build, iconos, instalador | hecho |
| M1 addons Stremio, catálogos, fichas, búsqueda, caché SQLite | hecho |
| M2 ranking, motor de torrents, servidor con rangos, mpv embebido | hecho y probado |
| M3 descargas: película, episodio, temporada completa | hecho |
| M4 velocidad: trackers, DHT/PEX/LSD, uTP+TCP, UPnP, buffer, cambio de calidad | hecho |
| M5 datos móviles, reconexión, modo sin conexión | hecho en escritorio |
| M6 pulido: logo, anime, idioma, estabilidad de pantalla | hecho |
| Biblioteca: progreso, Continuar viendo, Mi lista, pistas en caliente | hecho |
| M7 port a Android | **pendiente** |

## Pendiente

### 1. Verificación visual del reproductor en la app real

Falta un clic: la superficie de mpv dentro de la ventana no se ha visto con
ojos propios porque el aviso de firewall de Windows bloquea la entrada al resto
de ventanas. El mecanismo (`--wid` + `SetWindowPos`) está implementado y mpv ya
decodifica desde el servidor local en la prueba headless.

### 2. Port a Android

Estado del entorno (ya resuelto en esta máquina):

- Targets de Rust instalados: `aarch64-linux-android`, `armv7-linux-androideabi`,
  `x86_64-linux-android`.
- NDK 27.0.12077973 presente en el SDK de Android, con JDK 17.
- `scripts\android-check.ps1` configura `CC_*`, `AR_*` y el linker del NDK y
  compila el núcleo para el teléfono. Es el primer gate del port.

Decisión tomada: **librqbit con `rust-tls`, no TLS nativo**. Su configuración
por defecto arrastra `openssl-sys`, que en Android no existe; rustls es Rust
puro y cruza sin dependencias del sistema.

Lo que hay preparado:

- Núcleo Rust separado de la interfaz: compila igual en cualquier destino.
- `src/player/mod.rs` define la fachada; `mpv_windows.rs` es la implementación
  de escritorio y `unsupported.rs` la rama vacía. Android añade
  `player/media3.rs` y una línea de `cfg`. Nada más del núcleo cambia.
- El contrato IPC (comandos y tipos) ya es agnóstico de plataforma.

Lo que falta:

- Implementación `player/media3.rs` con ExoPlayer/Media3 por JNI.
- Detección real de red medida con `NetworkCapabilities`.
- Permisos: `INTERNET`, `ACCESS_NETWORK_STATE`, `FOREGROUND_SERVICE`,
  `WAKE_LOCK`, y el servicio en primer plano para que el torrent no muera al
  apagar la pantalla.
- Firma del APK y prueba en un dispositivo real.

### 3. Mejoras posibles, ya sin bloquear nada

- Prefetch del siguiente episodio (requiere gestionar el estado `paused` del
  torrent para no descargar de más).
- Sincronización de subtítulos y desplazamiento manual.
- Perfiles de usuario.
- Preferencias por título: por ejemplo, forzar VO+subs en anime.
