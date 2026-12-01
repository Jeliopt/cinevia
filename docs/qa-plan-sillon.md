# Cinevia — plan de pruebas de salón

**Build observada:** 30 nov 2026, 20:51 (árbol de trabajo en vivo; `Browse.tsx`, `Search.tsx` y `mock.ts` cambiaron durante la sesión).
**Actualización:** 1 dic 2026 — correcciones aplicadas; ver sección 12.
**Modo de la pasada:** Tauri 2 + React 19, UI en `?mock` sobre Chromium 800×686. El motor mpv real no se pudo ejercitar desde el arnés del navegador.
**Objetivo:** comprobar que una persona cansada, en el sofá, con mando o teclado, encuentra y reproduce una película sin fricción; y que recomendaciones, scroll y reproducción aguantan un uso real.

---

## 0. Veredicto rápido

Lo que ya se ve sólido en la pasada exploratoria:

- Inicio, Explorar, Buscar, Ficha, Descargas, Ajustes y Mi lista cargan sin errores de consola.
- Reanudar una serie elige el episodio más avanzado y el botón lleva a `T1E3`, no al piloto.
- Cambiar de calidad conserva la posición; el error de red del reproductor se recupera con **Reintentar**.
- La búsqueda tiene debounce real (4 teclas, 1 petición), filtros por tipo, navegación con flechas e historial.
- El scroll de raíles funciona; la restauración de posición al volver de una ficha quedó en 600 px exactos. (El `smooth` se congela si la pestaña no está visible; verificado con la ventana al frente.)

Lo que puede arruinar la noche:

- El filtro de Explorar se queda pegado al cambiar de URL: la barra dice `#/movies` y la vista sigue en «Películas · Acción».
- Los controles de salto, volumen y «Siguiente episodio» viven dentro de **Opciones**; el muelle solo tiene play, barra, mute y pantalla completa.
- No hay atajos de teclado en el reproductor (espacio, flechas, F).
- Al terminar un episodio no pasa nada: no hay siguiente automático ni aviso.
- «Idioma de la interfaz» guarda `locale=en` pero la UI sigue en español.
- El mock no es stateful: pausa, seek y descargas no persisten, así que varias pruebas solo valen con mpv real.

---

## 1. Persona y contrato de experiencia

**Marta, 34.** Sofá, 22:40, cansada, atención baja. TV de 55" a 2,5 m; teclado inalámbrico con trackpad y un mando que hace las veces de flechas. Quiere «algo que no tenga que pensar». No tolera más de tres acciones para empezar; si algo falla, se va a YouTube.

Contrato medible:

| Regla | Criterio |
|---|---|
| Tiempo a contenido | De abrir a primer fotograma ≤ 30 s con torrent sano; desde **Reproducir**, p95 ≤ 8 s |
| Sin callejones | Todo error ofrece **Reintentar** y **Volver**; ningún estado vacío sin acción |
| Estado que sobrevive | Pausa, cambio de pantalla, cierre y siguiente episodio conservan posición, volumen y pista |
| Mando a distancia | Flujo completo con teclado: foco visible, Enter/Espacio, flechas, Escape |
| 10-foot UI | Texto legible a 2,5 m; controles ≥ 44 px; contraste ≥ 4.5:1 |
| Silencio | Nada suena solo al abrir; ningún cambio de pantalla inesperado |
| Reversibilidad | Borrar descarga o salir de Mi lista pide confirmación o permite deshacer |

---

## 2. Guion de sesión: 90 minutos de sofá

| Tiempo | Acción de Marta | Lo que espera | Qué se prueba |
|---|---|---|---|
| 0:00 | Abre Cinevia | Ver algo que le llame en menos de 10 s | Arranque, hero, primera fila |
| 0:15 | Mira el hero rotar | Que no cambie mientras lee la sinopsis | B-02, B-03 |
| 0:30 | Baja con la rueda | Scroll suave, sin saltos ni trabas | C-01, C-02 |
| 0:45 | Arrastra un raíl | Avanzar y volver; flechas coherentes | C-03…C-06 |
| 1:00 | Abre una ficha | Póster, sinopsis, duración, reparto | F-01 |
| 1:15 | Pulsa **Continuar** | Arranca donde lo dejó | F-03, G-01 |
| 1:25 | Espera el primer fotograma | ≤ 8 s; spinner claro | G-02, G-03 |
| 1:40 | Pausa para coger agua | Pausa real; al volver sigue ahí | G-04 |
| 2:10 | Baja el volumen | Control directo, no escondido | G-07 |
| 2:30 | Activa subtítulos | Un clic o dos; coincide lo que ve | G-09, G-10 |
| 3:00 | Se acomoda | Nada se mueve solo | B-02, G-21 |
| 30:00 | Retrocede 10 s | Salto exacto, sin congelar | G-05, G-06 |
| 45:00 | Llamada: pausa y bloquea | Al volver, mismo punto | G-04, J-02 |
| 50:00 | Reanuda | Sin volver a cargar el torrent | G-04 |
| 80:00 | Termina el episodio | Siguiente episodio o volver al catálogo | G-23, G-13 |
| 82:00 | Vuelve a Explorar | Filtros limpios; no queda pegado el anterior | D-08, D-09 |
| 85:00 | Busca «dune» | Resultados en < 1 s; teclado funciona | E-03…E-07 |
| 88:00 | Elige otra película | Ficha y play en dos clics | F-09 |
| 90:00 | Apaga | Sin audio fantasma ni proceso mpv vivo | G-16, G-17 |

**Interrupciones que hay que meter a propósito:** llamada, niño que coge el mando, portátil que se suspende, auriculares Bluetooth que se desconectan, wifi que cae 10 s, ventana que pasa a 1024×640, y `Alt+Tab` a otra app.

---

## 3. Matriz de entornos y datos

| Eje | Valores |
|---|---|
| Build | `tauri dev`, instalador NSIS, `?mock` para UI |
| Ventana | 1024×640 (mínimo), 1200×780, 1920×1080, 4K, maximizada, pantalla completa |
| DPI | 100 %, 125 %, 150 %, 200 % |
| Red | 100 Mbps, 20 Mbps, 5 Mbps, 1 Mbps, 4G, offline, DNS caído |
| Torrent | 60 seeds, 10 seeds, 1 seed, 0 seeds, archivo incompleto |
| Audio | Altavoces, auriculares jack, Bluetooth, HDMI a TV; cambio en caliente |
| Vídeo | H.264 1080p, HEVC 4K HDR, AV1, MKV/MP4, AC3/EAC3/AAC, SRT/ASS |
| Fuentes | Cinemeta, Torrentio, Anime Kitsu; una caída; manifest inválido; addon duplicado |
| Contenido | Película suelta, serie de 7 episodios, anime subtitulado, multi-audio, subtítulos forzados |
| Estados | Sin addons, sin red, sin streams, disco lleno, descarga en curso, Mi lista vacía |

**Datos mínimos:** una película con progreso > 25 s, una con progreso > 93 %, una sin progreso, una serie con progreso solo en el episodio 3, un anime con audio original y subtítulos, y un título sin torrents.

---

## 4. Suites de prueba

Prioridad: **P0** bloquea la noche; **P1** fricción grave; **P2** molesta; **P3** cosmética.
Tipo: **M** manual, **A** automatizable.

### A. Arranque y fuentes

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| A-01 | Primer arranque sin addons | Onboarding con campo de manifest y botón Cinemeta | P0 | M |
| A-02 | Añadir Cinemeta | Filas en < 10 s; sin recargar a mano | P0 | M |
| A-03 | Manifest inválido o inaccesible | Error legible; el addon no se añade; se puede reintentar | P1 | M |
| A-04 | Añadir addon duplicado | No duplica filas ni catálogos | P1 | M |
| A-05 | Arranque sin red | Banner «Sin conexión», onboarding usable, sin crash | P0 | M |
| A-06 | Addons sin catálogos | Estado «Sin filas todavía» con reintento | P1 | M |
| A-07 | Arranque con 3 addons | Skeleton ≤ 1,5 s; sin layout shift > 0,1 | P1 | A |
| A-08 | Cerrar y reabrir | Conserva addons, ajustes, Mi lista y descargas | P0 | M |

### B. Inicio y recomendaciones

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| B-01 | Hero | Backdrop, título, meta, sinopsis, CTA, 5 puntos y punto actual marcado | P1 | M |
| B-02 | Rotación del hero | Cambia cada 8 s; se pausa con hover y con foco; sin saltos | P1 | A |
| B-03 | CTA del hero | Reproducir abre ficha; Mi lista alterna y persiste | P0 | M |
| B-04 | Orden de filas | Continuar viendo primero; Mi lista accesible sin 6 filas de scroll | P2 | M |
| B-05 | Continuar viendo | Título, episodio y barra de progreso correctos; sin duplicados | P0 | M |
| B-06 | Click en Continuar | Abre ficha; el play reanuda en el punto guardado | P0 | M |
| B-07 | Mi lista | Refleja la lista real; Ver todo lleva a `/watchlist` | P1 | M |
| B-08 | Ver todo | Películas→`/movies`, Series→`/series`, Anime→`/anime` | P1 | M |
| B-09 | Fila vacía | No se pinta; no deja hueco | P2 | M |
| B-10 | Portada rota | Fallback con inicial y color; sin imagen rota | P2 | M |
| B-11 | Una fuente caída | Home sigue con las demás filas | P0 | M |
| B-12 | Repetición entre filas | Máximo 2 repeticiones del mismo título sobre el pliegue | P2 | M |
| B-13 | Volver de ficha | Scroll de Inicio restaurado (±40 px) | P1 | A |
| B-14 | Skeletons | Desaparecen sin salto ni parpadeo | P2 | A |
| B-15 | Recarga en Inicio | Misma composición y orden | P2 | M |

### C. Scroll

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| C-01 | Scroll vertical 5 s | ≥ 55 fps; 0 frames > 50 ms; sin jank perceptible | P0 | A |
| C-02 | Topbar al bajar | Cambia de estado sin tapar contenido | P2 | A |
| C-03 | Flecha siguiente de raíl | Avanza ~85 % del ancho; vuelve con la anterior | P0 | M |
| C-04 | Extremos del raíl | Anterior deshabilitada al inicio; siguiente al final | P1 | M |
| C-05 | Trackpad y rueda | Horizontal fluido; la rueda vertical no queda atrapada en el raíl | P0 | M |
| C-06 | Snap | Al soltar no queda media tarjeta cortada a la izquierda | P2 | M |
| C-07 | Teclado | Tab llega a flechas y tarjetas; foco visible; Enter abre | P1 | M |
| C-08 | Raíl con 1 tarjeta | Sin flechas o deshabilitadas; sin scroll elástico | P2 | M |
| C-09 | Resize 1024↔1920 | No se pierde posición; no se rompe el ancho de las tarjetas | P1 | M |
| C-10 | Volver de ficha | Posición restaurada ±40 px | P1 | A |
| C-11 | Autoload en Explorar | El centinela pide página al acercarse; spinner discreto | P0 | A |
| C-12 | Cargar más manual | Repite hasta el final; muestra «No hay más» | P1 | M |
| C-13 | 144 tarjetas | Sin huecos, sin reflow, imágenes lazy | P1 | A |
| C-14 | `prefers-reduced-motion` | Sin smooth scroll ni animaciones largas | P2 | M |
| C-15 | Overscroll | No salta a otra pantalla ni arrastra la ventana | P2 | M |
| C-16 | Barra de scroll | Visible y usable en listas largas | P3 | M |

### D. Explorar

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| D-01 | Chips de vista | Salen de los catálogos reales; sin duplicados ni chips muertos | P1 | M |
| D-02 | Cambiar vista | Resetea el género si no existe; lo conserva si existe | P1 | M |
| D-03 | Filtro de género | Se envía al addon si lo soporta; contador coincide con la rejilla | P0 | M |
| D-04 | Estrenos | Género obligatorio = año más reciente; sin chip «Todas» | P1 | M |
| D-05 | Chips de año | 18 + el activo; cambiar filtra y actualiza el título | P1 | M |
| D-06 | Enlace cruzado | «¿Buscas series de Acción?» lleva a Series con el género puesto | P2 | M |
| D-07 | Deep link limpio | `#/movies?genero=Action` entra con Acción seleccionada | P1 | M |
| D-08 | Atrás/adelante | La vista y la URL siempre coinciden | P0 | M |
| D-09 | Nav «Películas» | Limpia filtros y vuelve a Tendencias | P0 | M |
| D-10 | Paginación | Dedupe por `type:id`; `skip` avanza; sin repetidos visibles | P0 | M |
| D-11 | Error a mitad de scroll | Conserva lo cargado y ofrece Reintentar | P1 | M |
| D-12 | Filtro sin resultados | EmptyState con «Quitar filtros» que realmente limpia | P1 | M |
| D-13 | Sorpréndeme | Abre un título de la vista actual, no de otra sección | P2 | M |
| D-14 | Sin catálogo usable | Mensaje claro y enlace a Ajustes | P1 | M |
| D-15 | Techo de páginas | Se detiene a las 80; no hay bucle infinito | P1 | M |
| D-16 | Cambiar vista mientras carga | La generación vieja no mezcla resultados | P0 | A |

### E. Buscar

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| E-01 | Atajo `/` | Enfoca el buscador; en ventana estrecha debe abrir el overlay | P1 | M |
| E-02 | Sin término | Sugerencias y recientes, sin resultados vacíos | P2 | M |
| E-03 | Debounce | 4 teclas → 1 petición; Enter fuerza el commit | P0 | A |
| E-04 | Contadores | Totales por tipo correctos; filtros solo con resultados | P1 | M |
| E-05 | Filtro por tipo | Películas/Series/Anime coherentes con el contador | P1 | M |
| E-06 | Flechas + Enter | Activo se mueve, se ve y Enter abre la ficha | P1 | M |
| E-07 | Click en resultado | Abre ficha y guarda historial | P0 | M |
| E-08 | Sin resultados | «No hay resultados para «x»» con sugerencia de otro término | P1 | M |
| E-09 | Error de red | Mensaje + Reintentar; al recuperar, resultados | P0 | M |
| E-10 | Historial | Máx. 6, sin duplicados, Borrar funciona | P2 | M |
| E-11 | Escape | Cierra el overlay y vuelve a Inicio | P1 | M |
| E-12 | Entradas raras | Acentos, mayúsculas, emoji, query larga; sin crash | P1 | M |
| E-13 | Carrera de búsquedas | La respuesta vieja no pisa la nueva | P0 | A |
| E-14 | Foco en overlay | Tab no se escapa; foco vuelve al cerrar | P1 | M |

### F. Ficha

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| F-01 | Película | Título, año, duración, rating, géneros, sinopsis, dirección, reparto | P1 | M |
| F-02 | Serie | Temporadas, episodios, fechas y overview | P1 | M |
| F-03 | Progreso 25 s–93 % | «Continuar» con tiempo restante | P0 | M |
| F-04 | Progreso < 25 s | «Reproducir» desde el principio | P1 | M |
| F-05 | Progreso > 93 % | «Reproducir» desde el principio, no reanudar créditos | P1 | M |
| F-06 | Serie a medias | Continuar elige el episodio más avanzado, no el primero | P0 | M |
| F-07 | Especiales | La temporada 0 no es la que se abre por defecto | P2 | M |
| F-08 | Progreso por episodio | Cada episodio muestra su % real | P1 | M |
| F-09 | Play película | Player con título y duración correctos | P0 | M |
| F-10 | Play episodio | Player con T/E correctos y siguiente disponible | P0 | M |
| F-11 | Mi lista | Alterna y sobrevive a recarga | P1 | M |
| F-12 | Descargar episodio | Cola + aviso; no duplica si ya está | P1 | M |
| F-13 | Descargar temporada | Encola todos los episodios pendientes | P1 | M |
| F-14 | Sin streams | Aviso claro; no un player vacío | P0 | M |
| F-15 | Id inválido | Error + Volver | P2 | M |
| F-16 | Volver a la sección | Scroll conservado | P1 | M |

### G. Reproductor

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| G-01 | Apertura | Título, T/E, tiempo total y barra a 0 | P0 | M |
| G-02 | Primer fotograma | ≤ 8 s con torrent sano; spinner durante | P0 | M |
| G-03 | Buffer bajo | «Cargando…» visible y desaparece al recuperar | P1 | M |
| G-04 | Pausa/reanuda | Icono y estado reales coinciden | P0 | M |
| G-05 | Seek con arrastre | Salto exacto; tiempo actualizado tras soltar | P0 | M |
| G-06 | ±10 / ±30 | Dentro de Opciones; límites 0 y duración | P1 | M |
| G-07 | Volumen y mute | 0–100; mute; restaurar volumen anterior | P0 | M |
| G-08 | Persistencia | Volumen y mute pasan al siguiente episodio | P2 | M |
| G-09 | CC | Activa/desactiva y refleja la pista elegida | P1 | M |
| G-10 | Subtítulos | Selector aplica la pista; sin desincronía | P0 | M |
| G-11 | Audio | Selector aplica la pista; sin corte | P0 | M |
| G-12 | Cambio de calidad | Conserva posición ±2 s; si falla, revierte y avisa | P0 | M |
| G-13 | Siguiente episodio | Visible y funcional en series | P1 | M |
| G-14 | Película | Sin botón Siguiente | P2 | M |
| G-15 | Pantalla completa | La superficie de mpv cubre el stage; salir restaura | P0 | M |
| G-16 | Volver a ficha | Detiene mpv; sin audio fantasma | P0 | M |
| G-17 | Cerrar app | Mata mpv; sin proceso huérfano | P0 | M |
| G-18 | Error de red | Mensaje + Reintentar/Volver; retry arranca | P0 | M |
| G-19 | Sin torrents | Mensaje específico, no genérico | P1 | M |
| G-20 | Opciones con teclado | Escape cierra y devuelve foco; Tab navega | P1 | M |
| G-21 | Mientras arranca | Controles deshabilitados; sin estados contradictorios | P2 | M |
| G-22 | Seeks rápidos | Gana el último; no se congela la barra | P1 | M |
| G-23 | Fin de archivo | Estado final claro y acción siguiente (hoy no existe) | P1 | M |
| G-24 | 4K HDR | Sin pixelado, sin caída de fps, tonemapping correcto | P1 | M |
| G-25 | Cambio de audio | Bluetooth/HDMI en caliente no rompe la reproducción | P2 | M |
| G-26 | Subtítulos ASS | Sincronía y estilos; sin frames negros al cambiar pista | P1 | M |
| G-27 | Multi-monitor | Pantalla completa en el monitor correcto | P2 | M |
| G-28 | 3 h seguidas | Sin fuga, sin deriva A/V, sin crash | P1 | M |

**Métricas de reproducción**

| Métrica | Umbral |
|---|---|
| Time to first frame (TTFF) | p95 ≤ 8 s con 20 Mbps y 60 seeds |
| Fallo de arranque | < 2 % |
| Rebuffering | < 1 % del tiempo visto |
| Latencia de seek | p95 ≤ 1,5 s |
| Precisión de reanudar | ±2 s |
| Sincronía A/V | ±100 ms |
| Sincronía de subtítulos | ±200 ms |
| Procesos mpv al salir | 0 |

### H. Descargas

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| H-01 | Película | Cola, estado, tamaño y título | P1 | M |
| H-02 | Episodio y temporada | Trabajos correctos; sin duplicar | P1 | M |
| H-03 | Progreso | Se actualiza ~1,2 s; velocidad y ETA creíbles | P2 | M |
| H-04 | Resumen | Completadas, en curso, en cola y en disco | P2 | M |
| H-05 | Cancelar | Detiene y libera el trabajo | P1 | M |
| H-06 | Quitar | Confirmación; no borra archivo sin avisar | P1 | M |
| H-07 | Copiar ruta | Portapapeles o mensaje claro; nunca un fallo mudo | P2 | M |
| H-08 | Completada sin red | Se reproduce desde disco | P0 | M |
| H-09 | Error | Fila con motivo y reintento | P1 | M |
| H-10 | Offline | Oculta en cola; muestra completadas | P1 | M |

### I. Ajustes

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| I-01 | Carga | Sin errores; estado de red visible | P1 | M |
| I-02 | Idioma de interfaz | Los textos cambian de verdad (hoy no) | P1 | M |
| I-03 | Audio/subs | Persisten y afectan al ranking | P1 | M |
| I-04 | Resolución | Se refleja en las fuentes ofrecidas | P2 | M |
| I-05 | Datos móviles | Bloqueo/permiso coherente | P2 | M |
| I-06 | Abrir puerto | Efecto real y aviso de red | P2 | M |
| I-07 | Carpeta de descargas | Selección válida; permisos; error legible | P2 | M |
| I-08 | Addons | Añadir/eliminar sin romper Inicio | P1 | M |
| I-09 | Perfil local | Copy coherente con Mi lista y Descargas | P3 | M |
| I-10 | Persistencia | Todo sobrevive a reiniciar | P1 | M |

### J. Red y offline

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| J-01 | Arranque offline | Banner y contenido descargado | P0 | M |
| J-02 | Corte en reproducción | Mensaje, sin crash; al volver, reanuda | P0 | M |
| J-03 | Reconexión | Banner desaparece ≤ 20 s | P1 | M |
| J-04 | Red medida | Aviso antes de descargar | P2 | M |
| J-05 | 1 Mbps | Buffer, calidad y timeouts acotados | P1 | M |
| J-06 | Addon caído | Inicio sigue con el resto | P1 | M |

### K. Accesibilidad y teclado

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| K-01 | Orden de tabulación | Lógico: cabecera → contenido → nav | P1 | M |
| K-02 | Foco visible | En todos los controles, también en raíles | P1 | M |
| K-03 | Roles y etiquetas | Cards, flechas, player y opciones con nombre | P1 | M |
| K-04 | Imágenes | Decorativas con `alt=""`; pósters con nombre | P2 | M |
| K-05 | Contraste | ≥ 4.5:1 texto; ≥ 3:1 controles | P1 | M |
| K-06 | Estados dinámicos | Contadores y buffering en `aria-live` | P2 | M |
| K-07 | Reduced motion | Sin animaciones largas | P2 | M |
| K-08 | Zoom 150/200 % | Sin recortes ni scroll horizontal | P1 | M |
| K-09 | Flujo solo teclado | Inicio → ficha → play → pausa → volver | P1 | M |
| K-10 | Lector de pantalla | Anuncia título, tiempo y estado | P2 | M |

### L. Rendimiento y estabilidad

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| L-01 | Arranque en frío | ≤ 5 s primer render; ≤ 10 s filas | P1 | A |
| L-02 | Sesión de 3 h | RSS +<15 %; sin crash | P1 | A |
| L-03 | 100 scrolls | Sin crecimiento de listeners | P1 | A |
| L-04 | 30 fichas | Sin fugas; imágenes liberadas | P1 | A |
| L-05 | CPU en reposo | < 3 % con player pausado; < 1 % en Inicio | P2 | A |
| L-06 | 4K | CPU/GPU y frames descartados dentro de presupuesto | P1 | M |
| L-07 | Proceso mpv | Uno solo; se limpia al salir | P0 | M |
| L-08 | Red intermitente | Sin estado zombi tras 10 min | P1 | M |

### M. Regresión y navegación

| ID | Caso | Esperado | P | T |
|---|---|---|---|---|
| M-01 | Atrás/adelante | URL y vista coinciden en todas las rutas | P0 | M |
| M-02 | Deep links | Carga limpia de cada hash, incluido `?genero=` | P1 | M |
| M-03 | Refresh | Cada ruta recarga en el mismo estado | P1 | M |
| M-04 | Resize | 1024/1200/1920/fullscreen sin romper | P1 | M |
| M-05 | Multi-monitor y DPI | 125/150/200 % sin recortes | P2 | M |
| M-06 | Cambio de tema del SO | Contraste intacto | P3 | M |
| M-07 | Hash con query | El router no pierde parámetros | P1 | M |
| M-08 | Addon eliminado en caliente | No quedan filas fantasma | P1 | M |

---

## 5. Recomendaciones: qué significa «probarlas» aquí

Estado actual: **no hay motor de personalización**. Las filas de Inicio son catálogos del addon, más «Continuar viendo» y «Mi lista». Por tanto, hoy se prueba **calidad, composición y confianza del catálogo**, no un ranking de ML. Cuando exista personalización, esta rúbrica se mantiene y se añade la comparación contra el baseline.

Rúbrica:

| ID | Comprobación | Criterio |
|---|---|---|
| R-01 | Relevancia percibida | 5 personas encuentran algo que abrirían en el top 12 de la primera fila |
| R-02 | Diversidad | ≤ 2 títulos de la misma saga en las primeras 12 tarjetas |
| R-03 | Frescura | «Estrenos» cae en el año actual o el anterior, no en 2010 |
| R-04 | No repetición | Un título no aparece dos veces sobre el pliegue |
| R-05 | Continuar | Posición ±5 s; el episodio es el correcto; al terminar avanza |
| R-06 | Orden | Continuar primero; Mi lista a un scroll razonable |
| R-07 | Cold start | Con historial vacío, Inicio sigue teniendo contenido |
| R-08 | Explicabilidad | Cada fila se puede atribuir a una fuente; no hay filas fantasma |
| R-09 | Feedback | Añadir a Mi lista o terminar un título se refleja en la siguiente carga |
| R-10 | Estabilidad | El orden no cambia entre dos recargas seguidas |
| R-11 | Tolerancia | Una fuente caída no deja Inicio vacío |
| R-12 | Cobertura | Películas, series y anime tienen filas propias |
| R-13 | Control | Existe «no me interesa»/ocultar (hoy no; propuesta) |
| R-14 | Perfiles | Infantil/adulto separados (hoy no; fuera de alcance) |

Método: tarea «elige una película para esta noche» con 5 personas; medir tiempo a decisión, clics, abandonos y si abren la primera fila. Registrar también si el título elegido estaba en el hero o en la primera fila (sesgo de posición).

---

## 6. Scroll: método y umbrales

- **Instrumentación:** sampler de `requestAnimationFrame` durante 5 s; contar frames > 16,7 ms y > 50 ms. Usar también `PerformanceObserver` de `longtask`.
- **Umbral:** ≥ 55 fps de media; 0 frames > 50 ms en ventana 1200×780; sin layout shift visible.
- **Prueba de mano torpe:** rueda vertical sobre un raíl, trackpad horizontal, arrastre con el dedo, flechas de teclado y `Home/End`. Nada debe atrapar el scroll vertical.
- **Prueba de resistencia:** 20 raíles o 144 tarjetas; bajar hasta el final y volver; comprobar memoria y que las imágenes no se queden cargadas indefinidamente.
- **Restauración:** abrir ficha desde la tarjeta 12, volver y medir `scrollTop`; tolerancia ±40 px.
- **Resize:** 1024 → 1920 con la ventana a media lista; no debe perderse la posición ni aparecer scroll horizontal.

---

## 7. Reproducción: método y umbrales

- **Instrumentación:** marcar `t0` al click de Play; `t1` en el primer `player_status` con `active` y posición > 0; `t2` en el primer frame visible (log de mpv o vídeo sintético).
- **Registro:** cada `player_control` con acción, valor y latencia; cada cambio de pista; cada `play_candidate`.
- **Matriz de códecs:** H.264/HEVC/AV1; MKV/MP4; AC3/EAC3/AAC; SRT/ASS; audio 2.0/5.1.
- **Casos manuales obligatorios con mpv real:** G-02, G-05, G-10, G-11, G-12, G-15, G-16, G-17, G-24, G-26.
- **Prueba de fuego:** 3 h de reproducción con un cambio de calidad, dos pausas, un corte de red y un cambio de dispositivo de audio.

---

## 8. Hallazgos de la pasada exploratoria

**Fecha:** 30 nov 2026, 20:51. **Build:** árbol de trabajo en vivo (HMR). **Modo:** `?mock`, Chromium 800×686.

### 8.1 Producto

| ID | Sev. | Estado | Hallazgo | Evidencia / repro | Causa probable |
|---|---|---|---|---|---|
| H-01 | P1 | Confirmado | El filtro de Explorar sobrevive al cambiar de URL. En `/movies?genero=Action`, pulsar «Películas» deja `#/movies` pero la vista sigue «Películas · Acción» y el chip Acción activo. Atrás/adelante entre vistas no es fiable. | Reproducido 2 veces; el estado inicial se lee una sola vez al montar (`Browse.tsx:238`), no hay listener de `hashchange` | `Browse` no reacciona a cambios de hash/query; `App` no lo remonta por query |
| H-02 | P2 | Confirmado | Salto ±10/±30, volumen y «Siguiente episodio» están solo dentro de **Opciones**. El muelle tiene play, barra, mute y pantalla completa. | `Player.tsx`, sheet 761–925; dock 933+ | Decisión de diseño que castiga el uso de sofá |
| H-03 | P2 | Confirmado | No hay atajos de teclado en el reproductor: espacio, flechas y F no hacen nada. | Prueba con `keydown` en body; estado sin cambios | No hay listener global de teclado |
| H-04 | P2 | Confirmado | Al terminar un episodio no hay siguiente automático ni aviso; solo el botón manual dentro de Opciones. | No hay manejo de fin de archivo; `nextEpisode` solo pinta el botón | Producto: falta flujo de maratón |
| H-05 | P2 | Confirmado | Las acciones de hover de las tarjetas (▶, ＋, ⋯) son decorativas: al pulsarlas se abre la ficha, no se reproduce ni se añade. | `Card.tsx:106–117`, spans con `aria-hidden` y sin handler | Se pintan como botones sin serlo |
| H-06 | P2 | Confirmado | «Idioma de la interfaz» guarda `locale=en` pero los textos siguen en español; el selector promete «Textos de la app». | `Settings.tsx:276`; `set_setting` recibido; heading/nav sin cambios | No hay capa de i18n en la UI |
| H-07 | P2/P3 | Confirmado | En ventana ≤ 820 px desaparece el buscador de la cabecera y no hay entrada alternativa; `/` enfoca un input de 0×0 y no hace nada. En escritorio no aplica por `minWidth: 1024`, pero afecta al port Android/web. | `bitflix-ui.css:939`; input `display:none`; atajo en `Shell.tsx:176` | Falta botón de búsqueda en el layout compacto |
| H-08 | P3 | Confirmado | «1 COMPLETADAS» (concordancia); Mi lista dice «Se sincroniza con tu perfil» mientras Ajustes dice «Perfil local, no hay sincronización en la nube». | Descargas y Ajustes, texto en pantalla | Copy sin revisar |
| H-09 | P2 | A verificar | Si mpv no marca ninguna pista de subtítulos como `selected`, la UI cae a «Sin subtítulos» aunque mpv tenga subtítulos activos. | `Player.tsx:524–525` | Dependencia del flag `selected` de mpv |
| H-10 | P3 | Confirmado | El slider de volumen envía un IPC por cada evento `input`; 12 eventos → 12 llamadas. | Prueba instrumentada | Falta throttle |
| H-11 | P3 | A verificar | Si el puntero se suelta fuera del slider, el seek sintético no se confirma y la barra queda congelada hasta otro evento. Con puntero real el `pointer capture` puede evitarlo. | Prueba con `pointerup` en body; `isSeeking` quedó activo | `commitSeek` solo en `pointerup` del input |
| H-12 | P3 | Confirmado | Los filtros de búsqueda con 0 resultados no se muestran; el usuario no sabe que existen pero están vacíos. | `Search.tsx:365` | Decisión de diseño |

### 8.2 Arnés y mock (no son bugs de producto)

| ID | Hallazgo | Impacto |
|---|---|---|
| M-01 | `get_progress` devuelve siempre el mismo objeto (Breaking Bad T1E3) para cualquier `videoId` | Todos los episodios pintan 62 % y cualquier ficha parece «Continuar»; no se puede probar la lógica de reanudar |
| M-02 | `player_status` es estático | Pausa/seek/volumen no persisten; la UI revierte al siguiente poll de 700 ms |
| M-03 | Faltan handlers `remove_download`, `add_addon`, `queue_download` | No se pueden probar altas/bajas de descargas ni de fuentes |
| M-04 | Los géneros del mock no coinciden con los catálogos (Dune aparece como Animation/Fantasy) | Los filtros y las tarjetas pueden parecer correctos/incorrectos por datos falsos |
| M-05 | El viewport del arnés es 800×686, por debajo del mínimo de 1024 | El layout compacto y el atajo `/` no representan la app de escritorio |
| M-06 | El mock no simula buffering, errores de torrent ni cambios de pista | G-03, G-08, G-09, G-10, G-11 y G-12 solo valen con mpv real |

**Recomendación de arnés:** convertir `?mock` en un fixture stateful (posición que avanza, pausa real, pistas seleccionadas, descargas mutables) y sembrar casos con `?mock&case=resume-62`, `?mock&case=no-streams`, `?mock&case=multi-audio`. Así las pruebas de UI dejan de depender del motor.

### 8.3 Cobertura de esta pasada

| Suite | Ejecutado | Pendiente para la próxima |
|---|---|---|
| A. Arranque | Con addons y datos; sin onboarding | Onboarding, manifest inválido, sin red |
| B. Inicio | Hero, rotación, raíles, Continuar, Mi lista, Ver todo, duplicados | Hover/foco del hero, poster roto, fuente caída |
| C. Scroll | Raíles, flechas, snap, restauración | FPS instrumentado, resize, reduced motion, 144 tarjetas |
| D. Explorar | Vistas, género, año, enlace cruzado, paginación manual, deep link | Autoload por centinela, error mid-scroll, generaciones |
| E. Buscar | Debounce, filtros, teclado, historial, vacío | Error de red, carrera de respuestas, entradas raras |
| F. Ficha | Película, serie, reanudar E3, progreso, Mi lista, descargas | Umbrales 25 s/93 %, especiales, id inválido |
| G. Reproductor | Pausa, seek, ±10, volumen, mute, CC, audio, subs, calidad, siguiente, buffer, error/retry, volver | mpv real, fullscreen, 4K, fin de archivo, audio en caliente |
| H. Descargas | Lista, stats, acciones visibles | Alta real, progreso, quitar, portapapeles, offline |
| I. Ajustes | Carga, idioma (no-op), addons, perfil local | Persistencia, carpeta, datos móviles |
| J. Red | — | Toda la suite |
| K. Accesibilidad | Roles y etiquetas básicas | Foco, contraste, teclado completo, lector |
| L. Rendimiento | — | Toda la suite |
| M. Regresión | Deep link, atrás/adelante, nav | Resize, DPI, multi-monitor |

### 8.4 Correcciones sugeridas para los tres primeros

- **H-01:** sincronizar `Browse` con el hash (`hashchange`/`popstate`) o montarlo con `key` que incluya vista y género; al pulsar un enlace de nav sin query, limpiar el estado. Un test de regresión: `#/movies?genero=Action` → clic «Películas» → título «Películas», chip «Todas».
- **H-02/H-03:** subir ±10/±30 y «Siguiente» al muelle (o a un segundo nivel visible) y añadir `keydown` global: espacio pausa, ←/→ ±10, Shift+←/→ ±30, F pantalla completa, M mute. El foco no debe quedar atrapado en Opciones.
- **H-06:** o se implementa un diccionario de textos y se aplica `locale`, o el ajuste se renombra a «Idioma de audio y subtítulos» y se quita «Textos de la app». Hoy promete algo que no hace.

---

## 9. Criterios de salida

- **0 P0** y **0 P1** abiertos; los P2 con dueño y fecha.
- 100 % de los casos P0 ejecutados; ≥ 90 % de los P1.
- Métricas dentro de umbral: TTFF p95 ≤ 8 s; seek p95 ≤ 1,5 s; rebuffer < 1 %; reanudar ±2 s; scroll ≥ 55 fps; 0 crashes en 3 h; 0 procesos mpv huérfanos.
- Acta con evidencia (vídeo o log) por cada P0/P1.
- Pasada final en instalador NSIS, no solo en `tauri dev`.

---

## 10. Plan de ejecución (5 días)

| Día | Foco |
|---|---|
| 1 | Arranque, Inicio, recomendaciones, scroll (A, B, C) |
| 2 | Explorar, Buscar, Ficha (D, E, F) |
| 3 | Reproducción con mpv real, red, audio, pantalla completa (G, J) |
| 4 | Descargas, Ajustes, accesibilidad, offline (H, I, K) |
| 5 | Rendimiento, regresión, cierre e informe (L, M) |

---

## 11. Estado de correcciones (1 dic 2026)

La pasada original queda arriba como referencia. Esto es lo que se corrigió después.

| Hallazgo | Estado | Cambio |
|---|---|---|
| H-01 Filtro pegado al cambiar de URL | Corregido | `Browse` escucha `hashchange`, sincroniza vista y género y respeta atrás/adelante. «Películas» vuelve a Tendencias/Todas. |
| H-02 Controles escondidos | Corregido | El muelle tiene ±10 s, volumen, silencio, pantalla completa y Siguiente episodio. ±30 sigue en Opciones. |
| H-03 Sin atajos | Corregido | Espacio/K pausa, ←/→ ±10, Shift+←/→ ±30, J/L ±10, M silencio, F pantalla completa, C subtítulos. |
| H-04 Sin siguiente automático | Corregido | Panel de fin con «Reproducir siguiente», cuenta atrás de 8 s cancelable y «Volver a la ficha». Películas: «Repetir». |
| H-05 Acciones de tarjeta decorativas | Corregido | ▶ reproduce (película) o abre episodios (serie); ＋ añade/quita de Mi lista con estado real; ⋯ abre ficha. |
| H-06 Idioma de interfaz falso | Mitigado | El selector solo ofrece Español; English y Português aparecen deshabilitados como «próximamente». No se promete traducción que no existe. |
| H-07 Búsqueda en ventana estrecha | Corregido | Botón de buscar en la cabecera compacta; `/` abre el overlay cuando el campo está oculto. |
| H-08 Copy incoherente | Corregido | «1 Completada», «Solo en este equipo» en Mi lista, perfil local coherente. |
| H-09 Subtítulos mal seleccionados | Corregido | La pista se resuelve por `selected`, luego por `status.subTrack`/`audioTrack` y solo después por la primera. |
| H-10 Volumen sin throttle | Corregido | Los cambios se agrupan cada 50 ms; la UI responde al instante. |
| H-11 Seek sin confirmar al soltar fuera | Corregido | `pointerup`/`pointercancel` en ventana con guarda de commit; `onBlur` y teclado siguen cubiertos. |
| H-12 Filtros de búsqueda con 0 ocultos | Sin cambio | Decisión de diseño: la barra enseña solo categorías con resultados. |

Además:

- **Recomendaciones:** nueva fila «Porque viste …» / «Basado en Mi lista», calculada con géneros de Continuar y Mi lista, note, afinidad por tipo, exclusión de vistos, diversidad por saga/género y explicación visible. `src/lib/recommend.ts`.
- **Hero:** mezcla las tres primeras filas en vez de vivir solo del primer catálogo.
- **Orden de Inicio:** Continuar → recomendaciones → Mi lista → catálogos.
- **Quitar descarga:** confirmación en dos pasos («¿Seguro?») con timeout de 4 s.
- **Mi lista sincronizada:** evento `cinevia:watchlist` para que una tarjeta no enseñe estado viejo tras cambiar desde ficha o Mi lista.
- **Mock stateful:** posición que avanza, pausa/seek/volumen reales, progreso por episodio, pistas, descargas y addons mutables. Ya se puede probar la UI sin mpv.

**Verificado:** `tsc --noEmit` limpio; `vite build` correcto; smoke en navegador de filtros/atrás, fila de recomendaciones, acciones de tarjeta, muelle y atajos del reproductor, panel de fin, siguiente automático, confirmación de descarga, copy de Ajustes/Mi lista, búsqueda compacta y sincronización de Mi lista. Sin errores de consola.

**Sigue pendiente de motor real:** primer fotograma, pantalla completa con mpv, 4K/HDR, cambio de pista en caliente, fin de archivo real, audio Bluetooth/HDMI y el port Android.

---

## 12. Anexo

### Comandos

```powershell
# UI sin motor Rust, con datos falsos
node .\node_modules\vite\bin\vite.js --port 5173 --strictPort
# abrir http://localhost:5173/?mock

# App real
npm.cmd run tauri dev

# Build de producción
npm.cmd run build
```

### Arnés stateful mínimo (consola del navegador, tras cargar `?mock`)

```js
(() => {
  const orig = window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__);
  const state = { active: true, position: 0, duration: 2940, paused: false, bufferSeconds: 14 };
  const tracks = [
    { id: 1, kind: "audio", lang: "es", selected: true },
    { id: 2, kind: "audio", lang: "en", selected: false },
    { id: 3, kind: "sub", lang: "es", selected: true },
  ];
  window.__calls = [];
  window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
    window.__calls.push({ cmd, args });
    if (cmd === "player_status") {
      if (!state.paused && state.active) state.position += 0.7;
      return { ...state };
    }
    if (cmd === "player_control") {
      if (args.action === "pause") state.paused = true;
      if (args.action === "resume") state.paused = false;
      if (args.action === "seek") state.position = args.value;
      if (args.action === "volume") state.volume = args.value;
      if (args.action === "mute") state.muted = args.value === 1;
      return null;
    }
    if (cmd === "play_candidate") {
      state.active = true;
      state.paused = false;
      state.position = args.startAt > 0 ? args.startAt : 0;
      state.duration = args.episode != null ? 2940 : 9960;
      return { url: "mock", file: "mock.mkv", size: 0, key: "mock" };
    }
    if (cmd === "player_tracks") return tracks.map((t) => ({ ...t }));
    if (cmd === "set_player_track") {
      for (const t of tracks) if (t.kind === args.kind) t.selected = t.id === args.id;
      return null;
    }
    if (cmd === "get_progress") {
      return args.videoId === "tt0903747:1:3"
        ? { mediaId: "tt0903747", videoId: args.videoId, position: 1820, duration: 2940 }
        : null;
    }
    return orig(cmd, args);
  };
})();
```

### Plantilla de bug

```
Título:
Severidad: P0 / P1 / P2 / P3
Build: (fecha, commit, instalador/dev)
Entorno: Windows, resolución, DPI, red, audio
Precondición:
Pasos:
  1.
  2.
Esperado:
Actual:
Evidencia: captura / vídeo / log / llamada IPC
Repro: siempre / 3 de 5 / una vez
Notas:
```

### Definición de severidad

- **P0:** impide ver o empezar una película; crash; pérdida de datos; audio fantasma.
- **P1:** fricción grave o estado incorrecto que obliga a reiniciar la app; error sin salida.
- **P2:** molesta, pero hay rodeo; inconsistencia visible; accesibilidad relevante.
- **P3:** copy, cosmética, rendimiento menor.
