# Cinevia — refinamiento integral (1 dic 2026)

Auditoría y ejecución del refinamiento visual, de catálogos, navegación y
rendimiento sobre la aplicación existente. No se reconstruyó nada: se corrigió
lo que estaba mal, se ordenó lo que estaba disperso y se añadió lo que faltaba
sin duplicar motores.

---

# Parte A — Diagnóstico

Método: lectura completa de `src/`, `src-tauri/src/`, las trece hojas de estilo
y el arnés `?mock`; medición del DOM real en Chromium (cajas, desbordes,
cascada, hit-testing) y comprobación de la línea base de compilación antes de
tocar nada (`tsc --noEmit` limpio, `vite build` en 155,11 kB de CSS y 330,47 kB
de JS).

| # | Problema | Archivo | Causa | Solución | Riesgo de regresión | Prueba |
|---|---|---|---|---|---|---|
| 1 | Cuatro hojas de estilo nunca se cargan (`bitflix.css`, `polish/home.css`, `polish/shell.css`, `polish/base.css`), pero definían tokens vivos | `src/styles/*` | Capas históricas que quedaron fuera de `main.tsx` sin limpiar | Tokens consolidados en `tokens.css`; las hojas muertas quedan marcadas `NO IMPORTADO` | Bajo: no estaban en el bundle | `grep` de imports en `main.tsx` |
| 2 | `--display` se usaba en 18 sitios y solo se definía en la hoja muerta | `app-bridge.css`, `bottom-nav.css`, `bitflix-ui.css` | Token huérfano | `--display` definido en `tokens.css` con pila del sistema | Bajo | Inspección de `font-family` computada |
| 3 | Dos rojos distintos: `--accent #e11d48` (rosa) y `--red #e50914` (marca) | `tokens.css`, `bitflix-ui.css` | Sistemas de diseño superpuestos | Un solo rojo: `--accent` = `#e50914`, `--red` alias | Medio (afecta a foco y reproductor) | Revisión de `rgba(var(--accent-rgb))` |
| 4 | Titulares en Impact porque `Bebas Neue` no se carga | `bitflix-ui.css` | Referencia a webfont inexistente en una app de escritorio | Titulares con `--display` (grotesca del sistema) y tracking negativo | Bajo | `font-family` computada en `.hero__title` y `.card__title` |
| 5 | `.hero` con `margin-top:-68px` fijo y `.topbar` a 60 px por debajo de 820 px → el hero se metía 8 px bajo la barra | `bitflix-ui.css` | Altura duplicada en dos sitios | `--topbar-h` como única fuente; el hero lo consume | Bajo | `getBoundingClientRect().y` del hero = 0 |
| 6 | Inicio pintaba las filas del addon en el orden del manifiesto | `features/Home.tsx` | No existía taxonomía | `lib/catalogs.ts`: rol por `catalogId` + tipo real de la clave del motor | Medio | `scripts/check-logic.ts` + recuento de filas en `?mock` |
| 7 | Recomendaciones: una sola fila, sin descartes, sin «Porque viste», tope fijo | `lib/recommend.ts` | Motor mínimo | `buildRecommendations` + `buildBecause`, diversidad compartida y exclusión acumulada | Medio | 8 comprobaciones unitarias |
| 8 | Cada tarjeta pedía `watchlist_has` por IPC al pasar el ratón | `components/Card.tsx` | Estado local por tarjeta | Caché compartida `lib/watchlist.ts` con `useSyncExternalStore` | Bajo | 24 focos seguidos = 0 llamadas IPC (medido) |
| 9 | Hover de tarjeta sin descripción ni géneros; `will-change:transform` en las 62 tarjetas | `bitflix-ui.css`, `Card.tsx` | Diseño anterior | Panel de hover completo, zoom de imagen, `will-change` retirado | Bajo | Opacidad/transform computadas con transiciones desactivadas |
| 10 | Carrusel solo con flechas; `scroll-behavior:smooth` en CSS peleaba con el arrastre | `components/Row.tsx` | Implementación mínima | Rueda, arrastre, teclado, tacto, centinela de carga progresiva | Medio | Arrastre medido 178→356 px; rueda 0→178 px |
| 11 | Catálogos sin banner ni cabecera compacta | `features/Browse.tsx` | No existía | `browse-hero` + `is-compact` al filtrar | Bajo | Altura 230 px → 53 px al aplicar filtro |
| 12 | Filtros solo de género/año del proveedor | `features/Browse.tsx` | Sin modelo de filtros | `lib/filters.ts` + `components/FilterPanel.tsx` (año, nota, orden, género) | Medio | Recuento previo 48 → 17 y grid filtrado |
| 13 | El scroll infinito no se rellenaba si los filtros dejaban pocos títulos y dependía solo de `IntersectionObserver` | `features/Browse.tsx` | Umbral fijo de 42 sin realimentación | El bucle inicial cuenta títulos *visibles*; respaldo por `scroll` en `.main` | Medio | 48 → 96 tarjetas sin tocar el botón |
| 14 | Liquid Glass con nueve valores de desenfoque distintos y blur permanente en la topbar | `liquid-glass.css` y otros | Sin sistema | Tres intensidades en tokens; blur solo cuando hay scroll | Bajo | `backdrop-filter` computado |
| 15 | Arnés `?mock` con 12 películas y catálogos que devolvían el mismo conjunto | `lib/mock.ts` | Datos de prueba escasos | 30 películas, 24 series, páginas distintas por catálogo, notas repartidas | Bajo (solo dev) | Recuento de filas y secciones en `?mock` |
| 16 | Flechas del carril con `opacity:0` pero clicables | `bitflix-ui.css` | Solo se ocultaba la opacidad | `pointer-events:none` + `tabIndex=-1` cuando no aplican | Bajo | Hit-testing de los botones del hover |

## Limitaciones reales encontradas (no se inventaron capacidades)

- **Idioma**: el contrato `Preview` (Rust) no expone idioma; ningún addon
  estándar lo manda por catálogo. No se ofrece filtro de idioma.
- **Paginación**: solo existe si el manifiesto declara `skip`. Si no, la vista
  lo detecta y termina la lista en vez de repetir páginas.
- **`home_rows`** devuelve una página por catálogo. El pozo de la portada es el
  que hay: no se piden páginas extra para inflar secciones.
- **`skip` no garantizado**: un proveedor puede ignorarlo; el motor corta tras
  dos páginas sin novedades (`MAX_EMPTY_PAGES`).

---

# Parte B — Informe final

## 1. Diagnóstico inicial

Ver Parte A. Línea base: TypeScript limpio, Vite correcto, sin errores de
consola en `?mock`. El problema no era de estabilidad sino de orden: tres
sistemas visuales superpuestos, catálogos sin criterio y un motor de
recomendaciones con una sola salida.

## 2. Problemas encontrados

Los 16 de la tabla, más dos de accesibilidad (foco del panel de filtros y
flechas invisibles pero clicables) y uno de rendimiento (`will-change` masivo).

## 3. Funciones refinadas

**Inicio** (`features/Home.tsx`)

- Orden curado: Continuar viendo → Recomendaciones para ti → Películas
  populares → Series populares → Anime popular → Tendencias → Estrenos
  recientes → En emisión → Porque viste… → Joyas ocultas → Mi lista → filas no
  clasificadas.
- Cada sección consume títulos del pozo común: lo que sale arriba no vuelve a
  salir abajo. Las secciones que no reúnen seis títulos no se pintan.
- «Recomendaciones para ti» revela 12 títulos y sigue hasta 18 al llegar al
  final del carril, sin repetir y sin pedir red.
- «No me interesa» por título, persistente (`localStorage`), con aviso y
  «Deshacer» durante nueve segundos. Es una lista de exclusión que se pasa al
  motor existente: no hay motor paralelo.

**Catálogos** (`features/Browse.tsx`)

- Banner cinematográfico con arte del catálogo, recuento y fuentes.
- Al elegir vista, género o filtro, el banner se convierte en cabecera compacta
  pegajosa de 53 px.
- Filas personales (Continuar, Mi lista) y «Porque viste…» calculadas sobre la
  primera tanda, para que no cambien mientras se hace scroll.
- Scroll infinito con deduplicación, `skip` real cuando existe, recuperación de
  error sin perder lo cargado, posición conservada al volver de una ficha.

**Recomendaciones** (`lib/recommend.ts`)

- Una fila agregada y hasta dos «Porque viste…», con presupuestos de diversidad
  (dos por saga, cuatro por género primario, techo por tipo) y exclusión
  acumulada entre filas.
- Ponderación: señal de género ×2, afinidad de tipo ×0,9, nota ×0,6, año ×0,01.
  La nota ordena dentro de la señal, no la sustituye.
- Sin señal suficiente devuelve `null`: no finge personalización.

**Tarjetas** (`components/Card.tsx`)

- Hover con elevación (1,055), zoom de imagen (1,075), degradado, título, año,
  nota, tipo, géneros y descripción a dos líneas cuando la tarjeta pasa de
  212 px (container query).
- Acciones reales: reproducir, Mi lista, ficha y descartar. Sin botones
  invisibles: `pointer-events` explícito por estado.
- Estado de Mi lista desde caché compartida: una lectura por sesión.

**Carruseles** (`components/Row.tsx`)

- Flechas discretas al pasar el ratón o al enfocar, rueda del ratón (solo si el
  carril puede moverse en esa dirección), arrastre con ratón, teclado
  (←/→/Inicio/Fin), trackpad y tacto nativo.
- Arrastre con umbral de 8 px: un arrastre no dispara el clic de la tarjeta.
- Carga progresiva al acercarse al final del carril.

**Filtros** (`lib/filters.ts`, `components/FilterPanel.tsx`)

- Panel Liquid Glass con género (proveedor), rango de año, nota mínima y orden.
- Borrador con recuento en vivo en el botón «Aplicar».
- Estado en `sessionStorage` por sección; género y vista en el hash (comparten
  historial con la navegación).

## 4. Mejoras visuales

- **Un solo rojo** (`#e50914`) y un solo sistema de tokens.
- **Tipografía**: titulares en grotesca del sistema con tracking negativo, en
  lugar de Impact; jerarquía por peso y tamaño, no por mayúsculas forzadas.
- **Liquid Glass con tres intensidades** (`12/22/34 px`) aplicadas a dock,
  topbar con scroll, píldora de búsqueda, panel de notificaciones, panel de
  búsqueda y panel de filtros. El desenfoque desaparece cuando no hay nada
  detrás que difuminar.
- **Profundidad**: sombras en dos niveles (elevación de tarjeta y superficie
  flotante), reflejo interior de 1 px en las superficies de cristal.
- **Densidad**: tarjetas de 16:9 con 8 px de radio, rejilla `auto-fill` de
  160–196 px, huecos de 12 px. Cuatro columnas a 800 px, siete a 1400 px.
- **Movimiento**: 150–260 ms, `--ease` único, respeto a
  `prefers-reduced-motion` y `prefers-reduced-transparency`.
- **Estados**: vacío, error, cargando, sin resultados por filtro y fin de
  catálogo, todos con texto propio.

## 5. Archivos modificados

Nuevos:

- `src/lib/catalogs.ts` — taxonomía de catálogos y composición de la portada.
- `src/lib/filters.ts` — modelo de filtros y orden.
- `src/lib/watchlist.ts` — caché compartida de Mi lista.
- `src/lib/preferences.ts` — descartes persistentes.
- `src/components/FilterPanel.tsx` — panel de filtros.
- `src/styles/refine.css` — capa final: banner de sección, cabecera compacta,
  panel de filtros, aviso de descarte, onboarding.
- `scripts/check-logic.ts` — 31 comprobaciones de la lógica pura.
- `docs/refinamiento-2026-12-01.md` — este documento.

Modificados:

- `src/features/Home.tsx`, `src/features/Browse.tsx`
- `src/components/Card.tsx`, `Row.tsx`, `Hero.tsx`
- `src/lib/recommend.ts`, `src/lib/mock.ts`
- `src/styles/tokens.css`, `bitflix-ui.css`, `app-bridge.css`,
  `liquid-glass.css`, `bottom-nav.css`
- `src/main.tsx` (importa `refine.css`)
- `src/styles/bitflix.css`, `polish/home.css`, `polish/shell.css`,
  `polish/base.css` (solo cabecera: marcadas como no importadas)

Sin tocar: `src-tauri/**`, `src/features/Player.tsx`, `Title.tsx`,
`Search.tsx`, `Downloads.tsx`, `Settings.tsx`, `Watchlist.tsx`,
`src/lib/api.ts`, `src/lib/router.tsx`.

## 6. Funciones conservadas

Reproductor mpv y su superficie, audio y subtítulos, atajos, pantalla completa,
siguiente episodio, progreso y Continuar viendo, Mi lista, descargas, búsqueda,
addons, ajustes, navegación por hash, contratos IPC y núcleo Rust.

Comprobado por rutas en `?mock`: `#/`, `#/series`, `#/anime`, `#/watchlist`,
`#/downloads`, `#/settings`, `#/search?q=dune`, `#/title/movie/…`,
`#/title/series/…` — todas sin errores de consola y sin desbordamiento
horizontal.

## 7. Resultados de compilación

| Comprobación | Antes | Después |
|---|---|---|
| `tsc --noEmit` | limpio | limpio |
| `vite build` | correcto | correcto |
| `cargo check` | correcto | correcto (sin cambios en Rust) |
| `node scripts/check-logic.ts` | no existía | 31/31 correctas |

Bundle (sin comprimir / gzip):

| | Antes | Después |
|---|---|---|
| CSS | 155,11 kB / 29,19 kB | 162,45 kB / 30,62 kB |
| JS | 330,47 kB / 100,15 kB | 347,18 kB / 104,96 kB |
| Módulos | 65 | 71 |

El aumento (+7,3 kB CSS, +16,7 kB JS) corresponde a las cuatro piezas nuevas
(panel de filtros, taxonomía, caché de Mi lista, descartes) y a los datos
ampliados del arnés. No hay dependencias nuevas.

## 8. Pruebas realizadas

Unitarias (`scripts/check-logic.ts`, 31 comprobaciones): taxonomía, claves del
motor, deduplicación, orden y exclusiones de secciones, filtros por nota, rango,
orden y recuento, y recomendaciones (tope, sin repetidos, exclusiones, descartes,
sin señal).

En navegador (`?mock`, Chromium, ventana 800×686):

- Inicio: 8 carriles en orden, 62 tarjetas, 0 desbordes.
- Hover (con transiciones desactivadas para poder medir en pestaña oculta):
  opacidad 1, escala 1,055, panel dentro de la tarjeta, cuatro botones con
  hit-testing correcto.
- Carrusel: rueda 0→178 px, arrastre 178→356 px, flecha siguiente habilitada y
  anterior deshabilitada al inicio.
- Catálogo: banner de 230 px → cabecera compacta de 53 px al filtrar; recuento
  previo «Aplicar · 17»; grid de 17 tarjetas tras aplicar nota 8,0+.
- Género: chip «Acción» → hash `#/movies?genero=Action`, 48 títulos, enlace
  cruzado a series.
- Scroll infinito: 48 → 96 tarjetas con el respaldo de scroll.
- Carga progresiva de recomendaciones: 12 → 18 tarjetas al llegar al final del
  carril, sin repetir.
- Descartes: tarjeta fuera de la fila, aviso con «Deshacer», `localStorage`
  con `["series:tt13443470"]`, restauración correcta.
- IPC: 24 tarjetas enfocadas seguidas = 0 llamadas (antes, una por tarjeta).

## 9. Pruebas pendientes

- **Motor real**: `npm run tauri dev` con Cinemeta real y mpv. No ejecutado en
  esta sesión; el núcleo Rust no se ha modificado y `cargo check` pasa, pero la
  reproducción, el audio y los subtítulos siguen sin verificarse aquí.
- **Ventana grande**: la ventana disponible medía 800×686. Las reglas de 1200 px
  en adelante (tarjetas de 222 px con descripción en el hover, siete columnas)
  están razonadas, no medidas.
- **Inspección visual con píxeles**: no hay captura disponible en este entorno
  (la ventana no es visible), así que la comprobación fue geométrica y de
  hit-testing, no fotográfica.
- **Tacto y trackpad**: el arrastre táctil se delega en `overflow-x`; no se ha
  probado en un dispositivo táctil.
- **Sesión prolongada**: sin prueba de memoria de varias horas.

## 10. Problemas conocidos

- **Tendencias** y **Porque viste…** no aparecen en `?mock`: el arnés no declara
  catálogo de tendencias y su pozo (60 títulos) se agota antes de dejar cuatro
  títulos libres para «Porque viste». La lógica está cubierta por pruebas
  unitarias; con un catálogo real de 100+ títulos las dos filas se pintan.
- **Joyas ocultas** completa con títulos ya vistos cuando el catálogo es corto,
  para no dejar una fila de tres. Es la única repetición permitida y está
  acotada al mínimo de seis.
- **Filtro de idioma** no implementado: el contrato no lleva idioma. Se
  documenta en vez de inventarlo.
- **El panel de filtros** no atrapa el foco en bucle (Escape cierra y el foco
  entra al abrir), pero tabular puede salir del panel.
- **`bitflix-ui.css`** conserva bloques muertos del diseño anterior (`.scene`,
  `.stills`, `.detail__*`). No se han borrado para no tocar reglas vivas sin
  poder revisarlas una a una; quedan como deuda.
- **La flecha del carrusel** usa desplazamiento suave nativo: en una pestaña sin
  compositor no se mueve (comprobado), en ventana visible sí. La rueda y el
  arrastre no dependen de eso.

## 11. Métricas antes/después

| Métrica | Antes | Después |
|---|---|---|
| Llamadas IPC al recorrer 24 tarjetas | 24 (`watchlist_has` por tarjeta) | 0 |
| Filas de la portada | 8 (orden del manifiesto) | 8 en `?mock`, hasta 12 con catálogo completo |
| Títulos repetidos entre secciones curadas | sí, sin control | 0 |
| Valores de desenfoque distintos | 9 | 3 |
| Hojas de estilo cargadas | 13 | 14 (`refine.css`), con 4 muertas marcadas |
| Desbordamiento horizontal | no | no (verificado en 8 rutas) |
| `will-change` en tarjetas | todas | ninguna |
| Comprobaciones automáticas | 0 | 31 |

---

## Cómo reproducir

```powershell
cd cinevia
node node_modules\typescript\bin\tsc --noEmit
node node_modules\vite\bin\vite.js build
node scripts\check-logic.ts
node node_modules\vite\bin\vite.js --port 5199
# abrir http://localhost:5199/?mock
```

En esta máquina `npm` está bloqueado por la política de ejecución de
PowerShell, por eso los comandos invocan los binarios con `node` directamente.
