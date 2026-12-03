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
| M7 port a Android | hecho, pendiente de probar en un teléfono |

## Pendiente

### 1. Verificación visual del reproductor en la app real

Falta un clic: la superficie de mpv dentro de la ventana no se ha visto con
ojos propios porque el aviso de firewall de Windows bloquea la entrada al resto
de ventanas. El mecanismo (`--wid` + `SetWindowPos`) está implementado y mpv ya
decodifica desde el servidor local en la prueba headless.

### 2. Port a Android

Implementado:

- Proyecto Android en `src-tauri/gen/android` (Tauri 2.13, AGP 9.5, minSdk 24).
- Reproductor `player/media3.rs` + plugin Kotlin `CineviaPlayerPlugin` con
  ExoPlayer/Media3 1.11: carga por URL, pausa, seek, volumen/mute, estado,
  pistas de audio/subtítulos, cambio de pista, selección por idioma, pantalla
  completa nativa y colocación de la superficie sobre el webview.
- Servicio en primer plano `TorrentService` con wake lock parcial para que el
  motor de torrents siga vivo con la pantalla apagada.
- Red medida real con `NetworkCapabilities`; reproducción y descargas nuevas se
  bloquean en datos móviles salvo que el ajuste esté activo.
- Carpeta de descargas por defecto en el directorio externo privado de la app.
- UI adaptada: safe areas, dock inferior, objetivos táctiles, reproductor en
  horizontal y sin atajos de teclado en pantalla táctil.
- Updater desactivado en móvil; el plugin solo se compila en escritorio.
- `scripts/android-build.ps1` y `scripts/android-check.ps1`.

Lo que falta:

- Probar en el dispositivo real lo que no cubre el arranque: reproducir un
  torrent vivo, cambio de pista, subtítulos ASS, descargas y servicio con la
  pantalla apagada. El arranque, las fuentes y Home ya se vieron funcionando en
  un Redmi con Android 16.
- Códecs: Media3 usa los decodificadores del sistema. DTS y algunos audios
  exóticos que mpv decodifica por software pueden no abrir en todos los equipos.
- Firmar el APK/AAB de release con un keystore propio y, si se publica fuera de
  este repo, decidir el canal de distribución.

### 3. Mejoras posibles, ya sin bloquear nada

- Prefetch del siguiente episodio (requiere gestionar el estado `paused` del
  torrent para no descargar de más).
- Sincronización de subtítulos y desplazamiento manual.
- Perfiles de usuario.
- Preferencias por título: por ejemplo, forzar VO+subs en anime.
