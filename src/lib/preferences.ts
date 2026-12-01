import { useSyncExternalStore } from "react";

/**
 * «No me interesa»: un descarte por título, guardado en el cliente.
 *
 * No es un motor de recomendaciones paralelo. Es una lista de exclusión que se
 * le pasa a `recommend()` como ya se le pasa el hero o «Continuar viendo». El
 * motor Rust no toca: es una preferencia de interfaz, no de catálogo.
 */

const STORAGE_KEY = "cinevia.notInterested";
const MAX_ENTRIES = 400;

let snapshot: Set<string> | null = null;
const listeners = new Set<() => void>();

function read(): Set<string> {
  if (snapshot) return snapshot;
  const next = new Set<string>();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const value of parsed) {
          if (typeof value === "string" && value) next.add(value);
        }
      }
    }
  } catch {
    // Almacenamiento roto o JSON inválido: se empieza de cero sin romper la UI.
  }
  snapshot = next;
  return next;
}

function commit(next: Set<string>): void {
  // Techo de memoria: lo más viejo se cae antes que llenar el disco.
  const values = [...next].slice(-MAX_ENTRIES);
  snapshot = new Set(values);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  } catch {
    // Sin almacenamiento el descarte dura la sesión; la vista sigue igual.
  }
  for (const listener of listeners) listener();
}

export const dislikeKey = (type: string, id: string): string => `${type}:${id}`;

export function dismissTitle(key: string): void {
  const current = read();
  if (current.has(key)) return;
  const next = new Set(current);
  next.add(key);
  commit(next);
}

export function restoreTitle(key: string): void {
  const current = read();
  if (!current.has(key)) return;
  const next = new Set(current);
  next.delete(key);
  commit(next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hook: el `Set` completo. Cambia de identidad solo cuando cambia el contenido. */
export function useDislikes(): Set<string> {
  return useSyncExternalStore(
    subscribe,
    () => read(),
    () => read(),
  );
}
