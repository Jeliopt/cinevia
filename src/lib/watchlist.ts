import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { WatchlistToggleArgs } from "./api";

/**
 * Estado de Mi lista compartido por toda la app.
 *
 * Antes cada tarjeta preguntaba por IPC al pasar el ratón: barrer una fila de
 * doce tarjetas eran doce llamadas. Aquí se pide la lista una vez, se guarda en
 * un `Set` y se mantiene al día con el evento `cinevia:watchlist` que ya emite
 * `api.watchlistToggle`. Rust sigue siendo la única fuente de verdad: esto es
 * una caché de lectura, no persistencia paralela.
 */

const ids = new Set<string>();
const listeners = new Set<() => void>();
let loaded = false;
let inflight: Promise<void> | null = null;

function emit(): void {
  for (const listener of listeners) listener();
}

function apply(mediaId: string, inList: boolean): void {
  if (inList) ids.add(mediaId);
  else ids.delete(mediaId);
  emit();
}

// El mismo evento que refresca las tarjetas alimenta la caché: una sola vía.
if (typeof window !== "undefined") {
  window.addEventListener("cinevia:watchlist", (event) => {
    const detail = (event as CustomEvent<{ mediaId?: string; inList?: boolean }>).detail;
    if (!detail?.mediaId || typeof detail.inList !== "boolean") return;
    apply(detail.mediaId, detail.inList);
  });
}

export function subscribeWatchlist(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `null` mientras no se sabe; `true`/`false` cuando la lista ya está leída. */
export function inWatchlist(mediaId: string): boolean | null {
  if (!loaded) return null;
  return ids.has(mediaId);
}

/** Carga la lista una vez. Varias llamadas simultáneas comparten la petición. */
export function ensureWatchlist(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (inflight) return inflight;

  inflight = api
    .listWatchlist()
    .then((items) => {
      ids.clear();
      for (const item of items) ids.add(item.mediaId);
      loaded = true;
    })
    .catch(() => {
      // Sin motor no hay lista que cachear: las tarjetas se quedan en "no sé"
      // y el botón sigue deshabilitado en vez de mentir.
    })
    .finally(() => {
      inflight = null;
      emit();
    });

  return inflight;
}

/** Alterna y devuelve el estado nuevo. El evento del API actualiza la caché. */
export async function toggleWatchlist(args: WatchlistToggleArgs): Promise<boolean> {
  const next = await api.watchlistToggle(args);
  apply(args.mediaId, next);
  return next;
}

/** Hook: estado de un título concreto, sin pedir nada por tarjeta. */
export function useInWatchlist(mediaId: string): boolean | null {
  return useSyncExternalStore(
    subscribeWatchlist,
    () => inWatchlist(mediaId),
    () => null,
  );
}
