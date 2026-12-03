import { useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { errorText } from "./api";
import { isAndroid } from "./platform";

/**
 * Autoactualizador.
 *
 * Compara la versión instalada con el `latest.json` que cuelga de la última
 * release del repositorio. Si hay una nueva, la descarga, la instala y reinicia.
 *
 * El manifiesto va firmado: la clave pública está en `tauri.conf.json` y la
 * privada no entra al repositorio. Un `latest.json` manipulado no se instala.
 */

export type UpdatePhase =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "downloading"
  | "ready"
  | "error";

export type UpdaterState = {
  phase: UpdatePhase;
  /** Versión instalada. */
  version: string;
  /** Versión que ofrece el manifiesto, cuando hay. */
  next?: string;
  notes?: string;
  percent?: number;
  error?: string;
};

let state: UpdaterState = { phase: "idle", version: "" };
let pending: Update | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: Partial<UpdaterState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updaterState(): UpdaterState {
  return state;
}

export function useUpdater(): UpdaterState {
  return useSyncExternalStore(subscribe, updaterState, updaterState);
}

/** Lee la versión instalada una sola vez. */
export async function ensureVersion(): Promise<string> {
  if (state.version) return state.version;
  try {
    const version = await getVersion();
    emit({ version });
    return version;
  } catch {
    return "";
  }
}

/**
 * Busca actualización. Sin `force` no repite si ya hay una disponible o si ya
 * se comprobó en esta sesión: el arranque no debe martillear GitHub.
 */
export function checkForUpdates(force = false): Promise<void> {
  // Android se actualiza reinstalando el APK: el plugin de escritorio no existe.
  if (isAndroid()) return Promise.resolve();
  if (inflight) return inflight;
  if (!force && (state.phase === "available" || state.phase === "current")) {
    return Promise.resolve();
  }

  inflight = (async () => {
    emit({ phase: "checking", error: undefined });
    await ensureVersion();
    try {
      const update = await check();
      pending = update;
      if (update) {
        emit({
          phase: "available",
          next: update.version,
          notes: update.body?.trim() || undefined,
        });
      } else {
        emit({ phase: "current", next: undefined, notes: undefined });
      }
    } catch (e) {
      // Sin red o sin manifiesto: no es un error que el usuario deba ver al
      // arrancar. El detalle queda para cuando lo pida a mano.
      pending = null;
      emit({ phase: "error", error: errorText(e) });
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

/** Descarga e instala la actualización pendiente, y reinicia la app. */
export async function installUpdate(): Promise<void> {
  if (isAndroid()) return;
  if (!pending) {
    await checkForUpdates(true);
    if (!pending) return;
  }

  const update = pending;
  emit({ phase: "downloading", percent: 0, error: undefined });

  let total = 0;
  let done = 0;

  try {
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
      } else if (event.event === "Progress") {
        done += event.data.chunkLength;
        const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : undefined;
        emit({ percent });
      } else if (event.event === "Finished") {
        emit({ phase: "ready", percent: 100 });
      }
    });
    // En Windows el instalador corre en silencio y la app tiene que reiniciar.
    await relaunch();
  } catch (e) {
    emit({ phase: "error", error: errorText(e) });
  }
}
