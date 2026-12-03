# Cinevia

App para ver películas y series, en escritorio y en Android. Interfaz tipo
Netflix, motor de torrents propio en Rust, reproductor nativo embebido y
descargas para ver sin conexión.

---

## Descargar

En **[Releases](../../releases)**:

- **Windows 10/11 x64:** `Cinevia_0.1.1_x64-setup.exe`. Lleva mpv dentro; no
  hace falta nada más.
- **Android 7+ arm64:** `Cinevia_0.1.1_android-arm64.apk`. Firmado con la clave
  de depuración: sirve para instalar y probar; para publicar, compila con tu
  propio keystore (ver la sección Android).

## Instalar

Instalador: `src-tauri/target/release/bundle/nsis/Cinevia_0.1.0_x64-setup.exe`

Desarrollo:

```powershell
cd cinevia
npm install
npm run tauri dev
```

Requisitos: Rust 1.77+, Node 20+, Visual Studio Build Tools 2022 con C++.
Para compilar hace falta dejar `mpv.exe` en `src-tauri/resources/mpv/`
(ver el README de esa carpeta: pesa 116 MB y no cabe en el repositorio).

### Pruebas

```powershell
node scripts\check-logic.ts          # lógica de catálogos, filtros y recomendaciones
cd src-tauri; cargo test --lib       # motor de torrents, con sembrador local
```

---

## Android

> Estado: probado el arranque en un Redmi con Android 16 (fuentes, Home y
> navegación). Falta reproducir un torrent y probar las descargas con la
> pantalla apagada en el dispositivo.

Misma app, mismo motor y misma interfaz. En el teléfono el vídeo lo pinta
**Media3 (ExoPlayer)** en una vista nativa que se coloca sobre el WebView con el
mismo contrato que usa mpv en Windows; el resto —catálogos, ranking, torrents,
descargas, progreso y Mi lista— es exactamente el mismo núcleo Rust.

### Requisitos

- Android SDK con **NDK 27** y JDK 17.
- Los tres targets de Rust:
  `aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`.
- Un teléfono con Android 7.0 (API 24) o superior y un WebView moderno.

### Compilar

```powershell
cd cinevia
npm install
powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1
```

El APK sale en `src-tauri/gen/android/app/build/outputs/apk/`. Sin
`keystore.properties` se firma con la clave de depuración de Android y se puede
instalar directamente. Para instalarlo:

```powershell
adb install -r src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk
```

Si compilas con `-Debug` el APK lleva los símbolos del núcleo Rust y pesa
bastante más, pero permite enganchar el depurador:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1 -Debug
adb install -r src-tauri\gen\android\app\build\outputs\apk\universal\debug\app-universal-debug.apk
```

Con un teléfono conectado y depuración USB activada también vale
`npm run android`, que compila, instala y abre con recarga en caliente.

### Firmar una versión de release

```powershell
keytool -genkeypair -v -keystore src-tauri\gen\android\keystore\cinevia.jks `
  -alias cinevia -keyalg RSA -keysize 2048 -validity 10000
```

Crea `src-tauri/gen/android/keystore.properties` (está en `.gitignore`):

```properties
storeFile=keystore/cinevia.jks
storePassword=TU_CONTRASEÑA
keyAlias=cinevia
keyPassword=TU_CONTRASEÑA
```

Y compila:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1
powershell -ExecutionPolicy Bypass -File scripts\android-build.ps1 -Aab   # Play Store
```

Sin `keystore.properties` el APK de release se firma con la clave de depuración
de Android: vale para instalarlo y probarlo, no para publicarlo. Para publicar,
crea el keystore del apartado anterior y vuelve a compilar.

### Qué cambia respecto a escritorio

- **Reproductor.** Media3 en lugar de mpv. MKV, MP4, TS y WebM van por el mismo
  servidor local con rangos, así que el seek sigue siendo instantáneo. El audio
  DTS y algunos códecs exóticos dependen de los decodificadores del teléfono; si
  el dispositivo no los tiene, ExoPlayer rechaza el archivo y la app prueba la
  siguiente fuente.
- **Pantalla completa.** El botón oculta las barras del sistema y gira a
  horizontal. No usa la API del navegador, que en Android no controla el giro.
- **Segundo plano.** Un servicio en primer plano mantiene vivo el motor de
  torrents con la pantalla apagada. En Android 13+ pide permiso de
  notificaciones al arrancar; sin él el servicio sigue funcionando, pero el
  aviso no aparece en la cortina.
- **Datos móviles.** La red se consulta con `NetworkCapabilities`, no con un
  sondeo a ciegas. Con «Permitir datos móviles» apagado no arranca la
  reproducción, las descargas nuevas no empiezan y las que están en curso se
  pausan; al volver el WiFi siguen solas. Si el vídeo está en marcha y la red
  cambia a datos, se pausa y se avisa en el reproductor.
- **Descargas.** Van a
  `Android/data/app.cinevia.desktop/files/Download/Cinevia` (directorio externo
  privado de la app). Se puede abrir desde un gestor de archivos, no pide
  permisos y sigue ahí si actualizas el APK sin desinstalar.
- **Actualizaciones.** En Android se instala el APK nuevo a mano; la tarjeta de
  actualizaciones y el updater solo existen en escritorio.
- **Android 16/17.** El APK se compila con `targetSdk 36` a propósito. Con
  `targetSdk 37` Android 17 exige el permiso runtime `ACCESS_LOCAL_NETWORK`
  para los sockets de red local y el motor de torrents no arranca. Cuando Play
  obligue a 37, hay que declarar el permiso y pedirlo antes de abrir el motor.
- **DHT.** En Android el DHT va sin persistencia y solo IPv4: el directorio de
  configuración que usa `directories` no es fiable en el teléfono y hacía
  fallar el arranque. Los peers se siguen encontrando por DHT y por los
  trackers inyectados en cada magnet.
- **UI.** La misma: barra superior, filas, ficha, muelle inferior y hoja de
  opciones del reproductor. En el teléfono el dock baja al borde inferior, el
  contenido respeta la barra de estado y los objetivos táctiles suben a 42-48
  px.

### Verificación rápida del núcleo Android

```powershell
powershell -ExecutionPolicy Bypass -File scripts\android-check.ps1
```

Compila el núcleo completo para `aarch64-linux-android` sin Gradle: es el primer
gate cuando se toca algo de Rust o de dependencias.

---

## Actualizaciones

La app se actualiza sola. Al arrancar compara su versión con el `latest.json` de
la última release de este repositorio; si hay una nueva, sale un aviso con el
botón **Actualizar**. También se puede lanzar a mano desde Ajustes →
Actualizaciones.

Cada release va firmada: el manifiesto lleva la firma del instalador y la app
solo instala lo que verifica con la clave pública de `tauri.conf.json`. La clave
privada vive en los secretos de GitHub (`TAURI_SIGNING_PRIVATE_KEY`), nunca en el
repositorio.

### Publicar una versión nueva

1. Sube el número en `package.json`, `src-tauri/Cargo.toml` y
   `src-tauri/tauri.conf.json` (los tres a la vez).
2. `git tag v0.1.2 && git push origin v0.1.2`.

El flujo `.github/workflows/release.yml` compila en Windows, baja mpv, firma y
publica el instalador y el `latest.json`. Las instalaciones anteriores se
actualizan solas.

---

## Qué hace

**Abre y ya hay películas.** En el primer arranque la app instala sola sus
fuentes: Cinemeta para catálogos y fichas, Torrentio para torrents y **Anime
Kitsu** para el catálogo de anime. Sin cuenta, sin claves, sin configuración. Si
el primer día no había red, se reintenta en el siguiente arranque. Añadir tu
AIOStreams es opcional y solo sirve para tener más fuentes o metadatos en
español.

**Secciones que no se mezclan.** Cada una usa su propio tipo de contenido y solo
ese: Películas lee catálogos `movie`, Series lee `series` y Anime lee `anime`.
El anime entra por Kitsu, que es anime por origen, no por "género animación":
un dibujo occidental se queda en Películas o Series y nunca aparece en Anime.

**Un detalle del motor.** Torrentio no resuelve episodios con identificadores de
Kitsu — devuelve cero resultados si se le pide temporada y episodio. Para anime
se pide el título completo, que llega como pack, y el episodio se elige dentro
del torrent por nombre de archivo (`S01E01`, `- 01 [1080p]`, `[01]`).

**Bibliotecas.** Home con hero que rota, filas por catálogo, secciones de
Películas, Series y Anime, búsqueda y ficha con reparto y episodios. Todo sale
de addons de Stremio: cualquiera que hables el protocolo sirve, incluido
AIOStreams, Torrentio o Cinemeta.

**Un solo botón.** `Reproducir` resuelve todas las fuentes, las puntúa y abre la
mejor. La lista completa no se enseña; el selector de calidad agrupa por
resolución y **cambia de torrent sin perder el punto** de reproducción.

Puntuación: idioma configurado (4.0), resolución objetivo (3.0), salud del
enjambre (2.0), calidad del release (1.5), cacheado (1.0). Se descartan CAM, TS
y SCR.

**Motor propio.** librqbit embebido, sin cliente externo y sin Node en runtime.
DHT, PEX, LSD, uTP + TCP, 18 trackers inyectados en cada magnet y descarga
limitada al archivo que se va a ver, no al pack entero.

**Reproductor.** mpv 0.42 embebido en una superficie nativa dentro de la
ventana. MKV, HEVC, AV1, HDR, DTS, subtítulos ASS con estilos. `gpu-next` sobre
D3D11 con flip model, decodificación por hardware, buffer de 512 MB y 60 s de
lectura adelantada.

El torrent se sirve por `http://127.0.0.1:<puerto>` con soporte de rangos: mpv
pide trozos en paralelo y el seek es instantáneo, no una re-descarga.

**Descargas.** Película, episodio suelto o **temporada completa**. Si los
episodios caen en el mismo pack, se abre una vez y los N trabajos comparten la
descarga. Dos en paralelo, el resto en cola, con reintento y verificación de
tamaño.

**Sin conexión.** Cuando no hay red la app abre Descargas en vez de Home y solo
muestra lo descargado. La vigilancia de conectividad sondea por TCP sin gastar
datos de aplicación.

**Continuidad.** La posición se guarda sola cada 10 s y al salir del
reproductor, en Rust, no en la pantalla. Al volver, la ficha ofrece
`▶ Continuar desde 12:34`, marca el episodio por el que ibas y pinta la barra
de progreso bajo el póster. Home abre con **Continuar viendo** y **Mi lista**
antes que los catálogos. Lo terminado (más del 93 %) no se ofrece.

**Mi lista.** Botón en cada ficha, guardado en SQLite, sección propia en
`#/watchlist`.

**Pistas en caliente.** El reproductor lista las pistas de audio y subtítulos
reales del contenedor y las cambia sin reiniciar el torrent.

**Idioma.** Tres ajustes separados: interfaz, audio y subtítulos. Con español
puesto, el ranking sube releases con audio Latino/Español y mpv abre esa pista
de audio sola.

---

## Catálogo remoto de fuentes

La app trae tres fuentes de fábrica y, además, puede leer un catálogo propio que
se actualiza sin publicar una versión nueva. Se configura en el ajuste
`sources_url` (solo `https://`) y se fusiona en cada arranque: si una fuente
muere, se corrige editando ese archivo.

Formato:

```json
{
  "schemaVersion": 1,
  "addons": [
    { "url": "https://torrentio.strem.fun/manifest.json", "enabled": true },
    { "url": "https://mi-fuente.example/manifest.json", "minAppVersion": "0.1.0" }
  ]
}
```

Reglas que aplica la app: solo `https`, `schemaVersion` mayor que 1 se ignora,
`minAppVersion` superior a la versión de la app se ignora, y las fuentes de
fábrica nunca se eliminan. Está inspirado en el catálogo de Synthetiq-Modules,
pero **sin módulos binarios**: aquí las fuentes son addons HTTP, no código que
se descarga y se ejecuta.

---

## Verificación

Prueba de la cadena completa sin interfaz:

```powershell
cd src-tauri
cargo run --example probe
```

Descarga un torrent real, comprueba `200` y `206 Partial Content` con
`Content-Range` correcto, y deja que mpv decodifique desde esa URL.

Biblioteca local (progreso, Continuar viendo, Mi lista):

```powershell
cd src-tauri
cargo run --example library
```

---

## Estructura

```
src/                    interfaz React + TypeScript
  lib/                  contrato con Rust, router, formato, plataforma
  components/           Shell, Hero, Row, Card, estados
  features/             Home, Browse, Title, Player, Downloads, Settings
  styles/               tokens.css, app.css, player.css, mobile.css
src-tauri/              núcleo Rust
  src/commands.rs       21 comandos que expone a la interfaz
  src/addons.rs         protocolo de addons Stremio
  src/ranking.rs        puntuación de fuentes y elección de archivo
  src/torrent.rs        sesión librqbit, magnets, archivos
  src/streamer.rs       servidor local con rangos
  src/player/           fachada: mpv_windows.rs (Windows) + media3.rs (Android)
  src/mobile.rs         puente Rust ↔ plugin Kotlin de Android
  src/wake.rs           servicio en primer plano mientras hay reproducción/descargas
  src/download.rs       cola de descargas
  src/store.rs          SQLite en WAL, caché, ajustes, progreso, mi lista
  src/net.rs            conectividad y red medida
  resources/mpv/        binario de mpv que viaja en el instalador de Windows
  gen/android/          proyecto Android: plugin Media3, servicio y manifiesto
  examples/probe.rs     prueba torrent → rangos → mpv
  examples/library.rs   prueba progreso, continuar y mi lista
  examples/seed.rs      addon de pruebas para desarrollo
  tauri.android.conf.json  bundle de Android sin recursos de escritorio
```

---

## Notas de operación

- **Firewall.** El puerto de escucha va apagado por defecto para no pedir
  permisos en el primer arranque. En Ajustes → Datos → "Abrir puerto para
  recibir peers" lo activas: más velocidad con pocos seeds, y Windows pedirá
  permiso una vez. Requiere reiniciar.
- **P2P.** Sin debrid, el tráfico va directo entre pares y tu IP es visible en
  el enjambre. Es tu decisión y la app no la toma por ti.
- **Fuentes.** La app trae Cinemeta, Torrentio y Anime Kitsu instalados. Si el
  botón Reproducir dice que la fuente no devolvió torrents, casi siempre es que
  Torrentio está bloqueado por el DNS de tu proveedor: cambia el DNS a
  1.1.1.1 o añade tu AIOStreams en Ajustes → Fuentes.
- **Android.** El port está en `src-tauri/gen/android` y `player/media3.rs`. Se
  compila con `scripts\android-build.ps1`; el primer gate del núcleo es
  `scripts\android-check.ps1`. Falta la prueba en un dispositivo real: el
  reproductor y el servicio no se pueden validar sin teléfono.
