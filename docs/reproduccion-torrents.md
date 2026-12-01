# Cinevia — reproducción de torrents

Endurecimiento del camino de reproducción: del clic en «Reproducir» hasta el
primer byte que consume mpv. Esto nació de un fallo real —«No se pudo
reproducir · No llegaron los metadatos»— y de dos formas de colgarse que estaban
debajo.

---

## 1. El síntoma

```
No se pudo reproducir
No llegaron los metadatos: no llegaron los metadatos del torrent
```

El mensaje se comía la causa: `format!("{e}")` sobre un error de `anyhow` pinta
solo el contexto externo. Debajo había tres fallos distintos.

## 2. Causa raíz: la carrera borraba a su propio ganador

`race_candidates` abre los tres mejores torrents a la vez y descarta los
perdedores. Dos addons pueden devolver **el mismo infohash** (Torrentio y
AIOStreams a la vez, por ejemplo). `Engine::ensure` entonces devuelve el mismo
handle para los dos —`AlreadyManaged`— y la lista de abiertos queda con el
mismo torrent dos veces.

Al elegir ganador con `swap_remove(best)` y recorrer el resto para borrarlos, el
duplicado del ganador entraba en el bucle de descarte: `session.delete(..., true)`.
El handle que devolvíamos quedaba en `ManagedTorrentState::None`, y
`wait_until_initialized()` corta con `bail!("bug: torrent state is None")`. Ese
error, envuelto en nuestro contexto, era exactamente el mensaje del usuario.

**Arreglado** en `commands.rs`:

- dedupe por infohash antes de abrir (`HashSet` en minúsculas);
- segundo cerrojo por identidad de `Arc::ptr_eq` después de abrir;
- el descarte comprueba con `Arc::ptr_eq` que no toca al ganador.

## 3. Los tres topes que faltaban

| Llamada | Antes | Ahora |
|---|---|---|
| `ManagedTorrent::wait_until_initialized` | sin tope: spinner infinito | `wait_ready` con tope de 30 s y estado real |
| `Session::add_torrent` con `only_files` | sin tope | `ADD_TORRENT_LIMIT` 20 s |
| `Engine::stream` en el servidor HTTP | sin tope: mpv girando | `STREAM_OPEN_LIMIT` 30 s → 503 |

`wait_ready` (`torrent.rs`) sustituye a `wait_until_initialized` y distingue tres
casos: el motor tiró el torrent (devuelve `stats.error`), sigue revisando disco, o
ningún peer entregó los metadatos. El mensaje dice cuál y cuánto se esperó.

## 4. Elegir mejor el ganador

Antes ganaba el que más bytes movía en 4 segundos. Si **ninguno** movía bytes, el
ganador era el de más nota — y ese podía estar muerto mientras otro ya tenía
metadatos.

Ahora, si nadie movió un byte, gana el primero que **ya tiene metadatos y no está
muerto**. Y si el ganador no arranca, se prueba el candidato que pidió la
interfaz con un tope más corto (`FALLBACK_METADATA_LIMIT`, 20 s) antes de dar el
error; el que falla se suelta con `discard` para no dejar basura en la sesión ni
en el caché.

## 5. Continuidad de serie (`bingeGroup`)

Stremio marca cada release con `behaviorHints.bingeGroup`. Se lee ahora en
`ranking.rs` y se guarda por serie en `AppState.binge` cuando una reproducción
arranca. En el siguiente episodio, los candidatos de ese mismo grupo pasan
delante conservando su orden por nota: no cambian audio ni calidad a mitad de
temporada.

También se lee `behaviorHints.videoSize`, que es más fiable que el tamaño escrito
en la etiqueta (cuando existe).

## 6. Tests

Dos pruebas de integración en `torrent.rs`, sin internet: un sembrador local en
loopback y el motor real de la app como leecher.

| Test | Qué prueba | Resultado |
|---|---|---|
| `reproduce_de_punta_a_punta_con_un_sembrador_local` | crear un torrent de 3 MB, sembrarlo, añadirlo por magnet con `initial_peers`, esperar metadatos, listar archivos y comparar 512 KB leídos del stream con el original | **ok** |
| `un_enjambre_muerto_falla_con_mensaje_claro_y_sin_colgarse` | hash inexistente + peer muerto: debe fallar en ≤40 s con un mensaje que mencione los metadatos | **ok** (20,0 s) |

Detalle que costó: el sembrador necesita el `.torrent`, no el magnet. Sin DHT ni
trackers, un magnet se queda pidiendo metadatos que nadie tiene.

Detalle que costó más: la suite se colgaba **en el motor de test**, no en el
código. `#[tokio::test]` crea un runtime por test y su `drop` espera a las tareas
`spawn_blocking` de librqbit, que no son cancelables. Se resuelve con un runtime
propio y `shutdown_background()`.

```
cd src-tauri
cargo test --lib -- --test-threads=1
```

```
running 2 tests
test torrent::tests::reproduce_de_punta_a_punta_con_un_sembrador_local ... ok
test torrent::tests::un_enjambre_muerto_falla_con_mensaje_claro_y_sin_colgarse ... ok

test result: ok. 2 passed; 0 failed; 0 ignored
```

`cargo test` completo (incluye los ejemplos) también compila y pasa, sin
warnings.

## 7. Reproducción sin torrents (enlaces directos)

Un addon puede devolver `streams[]` con `url` en vez de `infoHash`. Eso es lo que
usan los addons de debrid (Real-Debrid, AllDebrid, Premiumize), los de hosters y
los de IPTV: playback instantáneo, sin enjambre, sin seeds y sin metadatos.

**El motor ya lo soportaba. La interfaz no lo usaba**: `Player.tsx` exigía un
candidato `kind === "torrent"` y lanzaba «Las fuentes no ofrecen un torrent que
se pueda abrir» aunque hubiera veinte enlaces directos. Tampoco enviaba `url` en
el IPC, así que `play_candidate` nunca entraba en su rama de enlace directo.

Ahora:

- `chooseCandidate` prefiere torrent y cae a `http` si no hay torrent.
- `playbackArgs` manda `url` (y `headers`) al IPC; `hash` va vacío en directo.
- Si el torrent falla y la misma fuente trae un enlace directo, se intenta ese
  antes de dar el título por perdido.
- `qualityOptionsFor` y el cambio de resolución aceptan ambos tipos.
- Un enlace directo **también reanuda**: el cálculo de `resume_at` se movió antes
  de la rama directa (antes solo se aplicaba a torrents).

### Cabeceras del hoster

Muchos hosters devuelven 403 sin `Referer` o `User-Agent`. El addon los manda en
`behaviorHints.proxyHeaders.request`; ahora se leen en `ranking.rs`, viajan al
IPC y se aplican en mpv con `set_property http-header-fields` antes de
`loadfile`. Se limpian en cada carga para que una cabecera vieja no viaje al
siguiente archivo.

### Verificación

En `?mock`, con el título de prueba `#/watch/movie/tt-directo` (fuente solo
http):

```
play_candidate {
  hash: "",
  url: "https://…/tears-of-steel.ism/.m3u8",
  headers: [["Referer","https://example.com/"],["User-Agent","Cinevia/0.1"]]
}
```

### Orden de intentos: directo primero

Un enlace directo arranca en el acto; un torrent cuesta un enjambre y, si está
muerto, veinte segundos de espera. Por eso `playbackOrder` pone los enlaces
directos delante y los torrents detrás, y el reproductor prueba hasta tres
candidatos en ese orden antes de rendirse. Dentro de cada grupo manda la nota que
ya puso Rust.

Con la lista mezclada (como devuelve Torrentio con debrid configurado):

| Lista | Primer intento |
|---|---|
| `[torrent, torrent, torrent, http]` | **http** |
| `[http]` | http |
| `[torrent, torrent, torrent]` | torrent |

Sin errores de consola en los tres casos.

## 8. Proveedores: qué es «más rápido que un torrent»

Tres caminos, de mejor a peor para lo que pides:

| Camino | Arranque | Cuenta | Qué llega a Cinevia |
|---|---|---|---|
| **Debrid** (Real-Debrid, AllDebrid, Premiumize, TorBox, Debrid-Link…): el servicio ya tiene el torrent cacheado y devuelve un enlace https a su CDN | segundos | de pago (~3 €/mes) | `url` directa → camino http |
| **Hoster / enlace directo** (addons que extraen de sitios de streaming) | variable | gratis | `url` directa, pero caen a menudo y hay que pasar por anuncios |
| **Torrent** (lo que hay ahora) | 5 s si el enjambre está vivo, 20-30 s si no | gratis | `infoHash` → enjambre |

La configuración actual de esta máquina es **Cinemeta + Torrentio sin debrid**:
todos los streams vienen como `infoHash`, así que todo depende del enjambre. Ese
es el motivo de los fallos.

Torrentio admite debrid en su propio configurador
(`https://torrentio.strem.fun/configure`): proveedor + API key → genera una URL
`…/{config}/manifest.json`. Con esa URL instalada, los streams salen como
`[RD+]` (cacheado, enlace directo) y `[RD download]` (el debrid aún tiene que
bajarlo).

### Lo que el motor hace con esas etiquetas

`ranking.rs` reconoce `[RD+]`, `[AD+]`, `[PM+]`, `[TB+]`, `[DL+]`, `[ED+]`,
`[OC+]`, `[PIO+]`, `[HW+]` como cacheado: +1,6 de nota y `cached = true`. Y
`[RD download]` (y equivalentes) resta 1,0 — llevar la etiqueta del servicio no
lo hace más rápido si todavía tiene que bajar el torrent.

Combinado con el orden del reproductor (directo antes que torrent), un `[RD+]`
es el primer intento y arranca de inmediato.

## 9. Lo que queda

- **Validar `bingeGroup` con datos reales**: hace falta el JSON de
  `/stream/...` del addon que uses. La lógica está, el campo no se ha visto
  todavía en una respuesta de verdad.
- **Prefetch del siguiente episodio**: abrir el magnet del E+1 antes de que
  termine el actual. Requiere gestionar el estado `paused` para no descargar de
  más (ya estaba en `PLAN.md`).
- **Prueba con la app real**: el test sintético demuestra el motor, no que un
  release concreto tenga seeds. Falta un título real de punta a punta.
- **Fugas menores**: un torrent cuyo `add_torrent` se corta por tope puede
  quedarse registrado sin resolver en la sesión hasta cerrar la app. Acotado por
  reproducción, no crece sin control.
