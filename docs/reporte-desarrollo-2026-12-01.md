# Reporte de desarrollo — Cinevia

**Fecha:** 1 de diciembre de 2026, 00:40
**Rama/build:** árbol de trabajo local (sin repositorio Git en esta carpeta)
**Alcance:** cerrar los hallazgos del plan de QA del 30/11, pulir funciones y añadir recomendaciones.
**Estado:** frontend compilando y verificado en navegador con el arnés `?mock`. Motor mpv real pendiente de pasada manual.

---

## 1. Resumen ejecutivo

Se corrigieron **10 de los 12 hallazgos** del informe de QA, se mitigó uno y se dejó uno sin cambio por decisión de diseño. Además se implementó la fila de recomendaciones, se mejoró el hero, se reordenó Inicio y se convirtió el mock en un banco de pruebas stateful.

| Métrica | Resultado |
|---|---|
| Hallazgos corregidos | 10 |
| Hallazgos mitigados | 1 (idioma de interfaz) |
| Hallazgos sin cambio | 1 (filtros de búsqueda con 0) |
| Funciones nuevas | Recomendaciones, panel de fin de reproducción, acciones de tarjeta, búsqueda compacta |
| TypeScript | `tsc --noEmit` limpio |
| Build de producción | `vite build` correcto, 65 módulos |
| Consola del navegador | Sin errores en los flujos probados |
| Pruebas con mpv real | Pendientes |

El build de producción genera:

```text
dist/assets/index-CLMaM_g4.css   155.11 kB  (gzip 29.19 kB)
dist/assets/index-Dddoy8UX.js    330.47 kB  (gzip 100.15 kB)
```

---

## 2. Contexto y alcance

El 30/11 se hizo una pasada de QA exploratoria en modo `?mock` y se documentó en `docs/qa-plan-sillon.md`. Durante esa pasada el árbol de trabajo cambió por ediciones concurrentes (`Browse.tsx`, `Search.tsx`, `mock.ts`, `App.tsx`), así que esta iteración parte del estado de las 20:53 del 30/11.

Objetivo de esta iteración:

- Resolver la fricción de sofá detectada: filtros que se quedan pegados, controles escondidos, falta de atajos, fin de episodio sin salida, acciones de tarjeta decorativas.
- Añadir recomendaciones reales y explicables, no una fila decorativa.
- Pulir copy, estados de Mi lista, descargas y ajustes.
- Dejar el arnés de pruebas en condiciones para la siguiente pasada con motor real.

Fuera de alcance en esta iteración:

- Port Android (M7 del `PLAN.md`).
- Traducción completa a inglés/portugués.
- Cambios en el núcleo Rust o en el pipeline de torrents/mpv.
- Empaquetado NSIS y pruebas en instalador.

---

## 3. Entregado por área

### 3.1 Recomendaciones

**Archivo nuevo:** `src/lib/recommend.ts`.

La fila se calcula en cliente con la información que ya está en pantalla:

- **Fuentes de gusto:** títulos de «Continuar viendo» (peso 3) y «Mi lista» (peso 1).
- **Géneros:** se toman del `Preview` de las filas; si el título no aparece en ningún catálogo, Home pide hasta 4 `get_meta` y cachea los géneros.
- **Puntuación:** solape de géneros × 2, afinidad por tipo (película/serie/anime), note × 0,5 y un pequeño bonus de recencia.
- **Exclusiones:** lo ya visto, lo que está en Mi lista y los títulos del hero.
- **Diversidad:** máximo 2 títulos por saga y 4 por género primario. Sin esto, un perfil de drama devolvía doce dramas seguidos.
- **Mínimo:** si no hay al menos 4 candidatos con señal, la fila no se pinta. No se finge personalización.
- **Explicación:** el título de la fila es `Porque viste «X»` o `Basado en Mi lista`.

En el mock actual produce 12 títulos sin repetidos: *Wednesday, Sherlock, Deadpool & Wolverine, Stranger Things, Arcane, Attack on Titan, Spider-Man: No Way Home, Kimi no Na wa., Top Gun: Maverick, Dune, Kimetsu no Yaiba, Oppenheimer*.

Además:

- El hero mezcla las tres primeras filas en vez de vivir solo del primer catálogo.
- Inicio queda ordenado: Continuar → recomendaciones → Mi lista → catálogos.
- La fila de recomendaciones se coloca antes de Mi lista para que sea visible sin recorrer medio catálogo.

### 3.2 Reproductor

Archivo: `src/features/Player.tsx`.

- **Muelle ampliado:** −10 s, play/pausa, +10 s, tiempo, barra, duración, volumen con slider, silencio, pantalla completa y Siguiente episodio.
- **Atajos de teclado:** Espacio/K pausa, ←/→ ±10 s, Shift+←/→ ±30 s, J/L ±10 s, M silencio, F pantalla completa, C subtítulos. Se ignoran cuando el foco está en un input/select.
- **Panel de fin:** al llegar al final aparece «Fin de la reproducción» con Repetir/Volver, o «Siguiente episodio» con cuenta atrás de 8 s, botón para reproducir ya, Cancelar y Volver a la ficha.
- **Auto-next cancelable:** no arranca a espaldas del usuario. Si cancela y rebobina, se vuelve a ofrecer.
- **Detección de fin robusta:** se comprueba `position ≈ duration` antes de mirar `active`, porque algunos reproductores cierran el archivo al terminar.
- **Seek:** se confirma con `pointerup`/`pointercancel` en ventana mientras dura el arrastre, con guarda para no enviar dos seeks; `onBlur` y teclado siguen cubiertos.
- **Volumen:** los cambios se agrupan cada 50 ms; la UI responde al instante y no se manda un IPC por píxel.
- **Pistas:** audio y subtítulos se resuelven primero por `selected`, luego por `status.audioTrack`/`subTrack` y solo después por la primera pista. Reduce el desajuste entre lo que mpv tiene abierto y lo que enseña la UI.
- **Opciones:** se mantienen ±30, el slider de volumen grande y una línea de atajos.

### 3.3 Tarjetas y Mi lista

Archivo: `src/components/Card.tsx` y `src/styles/app-bridge.css`.

- La tarjeta usa un botón de apertura que cubre el arte (`.card__open`) en vez de un `div role="button"` con botones anidados.
- Las acciones del hover son botones reales:
  - ▶ reproduce una película o abre la ficha de una serie/anime (necesita elegir episodio).
  - ＋ consulta `watchlistHas` al hover y añade/quita de Mi lista con estado real (＋/✓/…).
  - ⋯ abre la ficha.
- Cuando la tarjeta no está en hover/foco, las acciones tienen `pointer-events: none`: no interceptan clics invisibles.
- **Sincronización:** `api.watchlistToggle` emite `cinevia:watchlist`; las tarjetas montadas se actualizan y las nuevas consultan al hover. Se eliminó la caché local que podía quedar obsoleta al cambiar desde la ficha.
- Mi lista ya no se queda al fondo de Inicio.

### 3.4 Navegación y Explorar

Archivo: `src/features/Browse.tsx`.

- Se añadió un listener de `hashchange` que sincroniza vista y género con la URL.
- `#/movies?genero=Action` → clic «Películas» → `#/movies`, título «Películas», chip «Todas».
- Atrás devuelve a «Películas · Acción».
- Se respeta el género obligatorio de «Estrenos» (último año) y se descartan géneros que el catálogo no admite.
- Los filtros siguen viviendo en el hash con `replaceState` para no llenar el historial por cada chip.

### 3.5 Búsqueda compacta

Archivos: `src/components/Shell.tsx`, `src/styles/bottom-nav.css`.

- En ventanas ≤ 820 px el campo de búsqueda desaparece por diseño; ahora hay un botón de buscar en la cabecera.
- El atajo `/` enfoca el campo si está visible; si está oculto, abre `#/search` y enfoca el input del overlay.
- Verificado a 800 px: botón visible, click abre búsqueda, `/` abre y enfoca.

### 3.6 Descargas

Archivo: `src/features/Downloads.tsx`.

- Quitar una descarga ahora es en dos pasos: primer clic «¿Seguro?», segundo clic borra; timeout de 4 s para desarmar.
- Copy corregido: «1 Completada» en singular.
- El mock ahora permite añadir, quitar y encolar descargas, así que el flujo se puede probar sin motor.

### 3.7 Ajustes y copy

Archivos: `src/features/Settings.tsx`, `src/features/Watchlist.tsx`.

- «Idioma de la interfaz» ya no promete lo que no hace: solo Español seleccionable; English y Português aparecen deshabilitados como «próximamente».
- Mi lista dice «Solo en este equipo», coherente con el perfil local de Ajustes.
- Se mantiene el resto de ajustes de audio, subtítulos, resolución, datos móviles, puerto y carpeta.

### 3.8 Arnés `?mock`

Archivo: `src/lib/mock.ts`.

- Reproductor stateful: avanza con el tiempo, respeta pausa/seek/volumen/mute y calcula duración según película/episodio.
- Progreso por `videoId`: solo el episodio 3 de Breaking Bad y Dune tienen punto de reanudación.
- Pistas de audio/subtítulos mutables con `selected`.
- Descargas mutables: `queue_download`, `queue_season`, `remove_download`.
- Addons mutables: `add_addon`, `remove_addon`, `list_addons` filtrado.
- Watchlist mutable: `watchlist_has`, `watchlist_toggle`, `list_watchlist`.
- `get_progress` ya no devuelve el mismo objeto para todo.

Esto elimina la principal limitación de la pasada anterior: la UI ya no revierte la pausa a los 700 ms ni muestra el 62 % en todos los episodios.

---

## 4. Archivos tocados

| Archivo | Tipo | Cambio |
|---|---|---|
| `src/lib/recommend.ts` | Nuevo | Motor de recomendaciones, diversidad y explicación |
| `src/features/Home.tsx` | Modificado | Fila de recomendaciones, hero mezclado, nuevo orden, metas de géneros |
| `src/features/Player.tsx` | Modificado | Muelle, atajos, fin de reproducción, auto-next, seek, volumen, pistas |
| `src/components/Card.tsx` | Modificado | Botón de apertura, acciones reales, Mi lista, sincronización |
| `src/features/Browse.tsx` | Modificado | Sincronización con hash y atrás/adelante |
| `src/components/Shell.tsx` | Modificado | Botón de búsqueda compacto y atajo `/` |
| `src/features/Downloads.tsx` | Modificado | Confirmación de borrado y copy |
| `src/features/Watchlist.tsx` | Modificado | Copy «Solo en este equipo» |
| `src/features/Settings.tsx` | Modificado | Idiomas honestos |
| `src/lib/api.ts` | Modificado | Evento `cinevia:watchlist` tras toggle |
| `src/lib/mock.ts` | Modificado | Arnés stateful |
| `src/styles/app-bridge.css` | Modificado | Capas de tarjeta y pointer-events |
| `src/styles/player-liquid.css` | Modificado | Estilos de muelle, volumen y panel de fin |
| `src/styles/bottom-nav.css` | Modificado | Botón de búsqueda compacto |
| `src/styles/polish/settings.css` | Modificado | Estado «¿Seguro?» de descargas |
| `docs/qa-plan-sillon.md` | Modificado | Sección 11 con estado de correcciones |
| `dist/*` | Regenerado | Build de producción |

No se modificó `src-tauri/`.

---

## 5. Decisiones técnicas

**Recomendaciones en cliente, no en Rust.**
No hay perfiles ni historial de gustos persistido; el motor solo guarda progreso y Mi lista. Calcular la fila en cliente permite usar cualquier addon sin cambiar el contrato IPC y sin una migración de base de datos. Con 12–70 candidatos el coste es despreciable. Si en el futuro hay perfiles, la lógica se mueve al backend sin cambiar la UI.

**Explicar la recomendación.**
La fila dice por qué existe. Una recomendación sin motivo es indistinguible de un catálogo más. También se evita pintarla cuando no hay señal suficiente.

**Idioma: honestidad antes que traducción a medias.**
Traducir toda la app requiere tocar decenas de textos y dejaría zonas mezcladas. Se prefirió dejar el selector en Español y marcar los otros idiomas como próximos, en vez de guardar `locale=en` sin efecto.

**Evento de Mi lista en vez de caché.**
Una caché compartida ahorra IPCs pero se queda obsoleta cuando el cambio viene de la ficha o de la página Mi lista. El evento mantiene coherentes las tarjetas montadas y las nuevas consultan al hover. El coste es una consulta local por tarjeta visitada.

**Panel de fin cancelable.**
El auto-next silencioso es cómodo para maratón y agresivo para quien se quedó dormido. Cuenta atrás visible + Cancelar cubre ambos casos.

**Mock stateful.**
Sin él, pausa, seek, progreso por episodio y descargas no se podían validar en navegador. Ahora el mock es un banco de pruebas, no solo un escaparate visual.

---

## 6. Verificación

### 6.1 Compilación

| Comando | Resultado |
|---|---|
| `node .\node_modules\typescript\bin\tsc --noEmit` | Sin errores |
| `node .\node_modules\vite\bin\vite.js build` | 65 módulos; build correcto |
| Consola del navegador | Sin errores en los flujos probados |

### 6.2 Smoke en navegador (`?mock`, Chromium)

| Caso | Resultado |
|---|---|
| Inicio: fila «Porque viste …» | Visible, 12 títulos, sin duplicados |
| Inicio: orden Continuar → recomendaciones → Mi lista | Correcto |
| Hero con 5 diapositivas y puntos | Correcto |
| Explorar: filtro Acción → nav Películas | Limpia a «Todas» y «Películas» |
| Explorar: atrás | Restaura «Películas · Acción» |
| Tarjeta: hover + ＋ | Añade y cambia a ✓ |
| Tarjeta: ▶ en película | Abre el reproductor |
| Tarjeta: ▶ en serie | Abre la ficha para elegir episodio |
| Tarjeta: ⋯ / arte | Abre la ficha |
| Ficha → Mi lista | En Mi lista / Mi lista alternan |
| Volver a Inicio y hover | El estado de Mi lista está fresco |
| Reproductor: muelle | −10, play, +10, volumen, silencio, fullscreen, siguiente |
| Reproductor: Espacio / ← / → | Pausa y seeks correctos |
| Reproductor: pista de audio | Cambia a English y persiste en el select |
| Reproductor: subtítulos | CC y pista coherentes |
| Reproductor: seek cerca del final | Panel «Siguiente episodio» con cuenta atrás |
| Reproductor: Cancelar | No navega; el panel sigue |
| Reproductor: siguiente | Pasa a T1E2 y luego T1E3 |
| Reproductor: película al final | «Fin de la reproducción» + Repetir |
| Descargas: quitar | Primer clic «¿Seguro?», segundo borra |
| Descargas: stats | «1 Completada» |
| Mi lista: subtítulo | «Solo en este equipo» |
| Ajustes: idioma | Solo Español; English/Português deshabilitados |
| Búsqueda compacta (800 px) | Botón visible; click y `/` abren el overlay |
| Dune: Continuar | «Continuar 35:00»; reanuda en 35:01 |
| Breaking Bad: progreso | Solo T1E3 muestra 62 % y «Continuar» |

### 6.3 Pendiente de motor real

No verificable en el arnés del navegador:

- Primer fotograma real y tiempo de arranque con torrent.
- Superficie de mpv y pantalla completa en la ventana Tauri.
- 4K/HDR, tone mapping y carga de CPU/GPU.
- Cambio de pista de audio/subtítulos en caliente.
- Audio por Bluetooth/HDMI y cambio de dispositivo.
- Fin de archivo real de mpv (la lógica contempla `active=false`).
- Descargas reales, offline, reconexión y red medida.
- Instalador NSIS y arranque en frío.

Tampoco se ejecutaron pruebas Rust (`cargo test`) ni `tauri build` en esta pasada.

---

## 7. Hallazgos del QA: estado

| ID | Hallazgo | Estado |
|---|---|---|
| H-01 | Filtro de Explorar pegado al cambiar de URL | Corregido |
| H-02 | Controles de salto/volumen/siguiente escondidos | Corregido |
| H-03 | Sin atajos de teclado en el reproductor | Corregido |
| H-04 | Sin siguiente automático ni aviso al terminar | Corregido |
| H-05 | Acciones de tarjeta decorativas | Corregido |
| H-06 | Idioma de interfaz sin efecto | Mitigado (solo Español + próximos) |
| H-07 | Búsqueda inaccesible en ventana estrecha | Corregido |
| H-08 | Copy incoherente (1 Completadas, sincronización) | Corregido |
| H-09 | Pista de subtítulos podía no coincidir con mpv | Corregido con fallback |
| H-10 | Volumen mandaba un IPC por evento | Corregido con throttle |
| H-11 | Seek podía quedarse sin confirmar | Corregido |
| H-12 | Filtros de búsqueda con 0 ocultos | Sin cambio (diseño) |

---

## 8. Riesgos y deuda

1. **Recomendaciones heurísticas.** No hay perfiles ni feedback negativo («no me interesa»). La calidad depende de los géneros que devuelva el addon; algunos manifests no los traen y la fila puede ocultarse.
2. **Sin persistencia de recomendaciones.** La fila se recalcula en cada montaje de Inicio. Es determinista con los mismos datos, pero no hay historial de impresiones ni clics.
3. **i18n pendiente.** El selector es honesto, pero la app sigue monolingüe.
4. **Suposiciones sobre mpv.** El fin de reproducción y la selección de pistas se han diseñado para tolerar variantes, pero solo el motor real confirma el comportamiento.
5. **Mock parcialmente divergente.** Quitar un addon no elimina las filas estáticas de Inicio; los catálogos del mock no dependen de todos los addons. Es aceptable para UI, no para integración.
6. **Sin tests automatizados.** No hay suite de componentes ni E2E; la verificación fue manual + smoke. El siguiente salto de calidad es Playwright/tauri-driver y tests Rust para el motor.
7. **Rendimiento no medido.** No se instrumentaron FPS de scroll ni memoria en sesión larga en esta iteración.

---

## 9. Próximos pasos

1. **Pasada con mpv real** de los casos G-02, G-05, G-10, G-11, G-12, G-15, G-16, G-17, G-24 y G-26 del plan.
2. Probar el instalador NSIS, no solo `tauri dev`.
3. Decidir si se implementa i18n completo o se mantiene el selector limitado.
4. Mover el perfil de recomendaciones al backend cuando existan perfiles de usuario.
5. Añadir «no me interesa» y persistencia de impresiones si se quiere ajustar el ranking.
6. Montar CI mínima: `tsc`, `vite build`, `cargo check`, y un smoke E2E.
7. Retomar el port Android (M7) con la fachada de player ya separada.

---

## 10. Cómo ejecutar

```powershell
# App real (motor Rust + mpv)
npm.cmd run tauri dev

# Build de producción del frontend
npm.cmd run build

# UI con datos falsos y arnés stateful
node .\node_modules\vite\bin\vite.js --port 5173 --strictPort
# abrir http://localhost:5173/?mock
```

Nota: en esta máquina `npm.ps1` está bloqueado por la política de ejecución de PowerShell; usar `npm.cmd`.

---

## 11. Anexo: changelog corto

- Añadida fila de recomendaciones explicable con diversidad y exclusión de vistos.
- Hero mezcla tres filas; Mi lista sube antes de los catálogos.
- Reproductor: ±10, volumen, siguiente, atajos, panel de fin, auto-next cancelable, seek y pistas endurecidos.
- Tarjetas: acciones reales y apertura accesible; Mi lista sincronizada por evento.
- Explorar: URL, filtros y atrás/adelante sincronizados.
- Búsqueda compacta con botón y atajo `/`.
- Descargas: confirmación de borrado y copy.
- Ajustes: idioma honesto; copy de Mi lista.
- Mock stateful: reproductor, progreso, pistas, descargas, addons y watchlist.
- Plan de QA actualizado con el estado de cada hallazgo.
