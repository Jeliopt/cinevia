import { api } from "./api";
import type { Insets } from "./api";

/**
 * Diferencias reales entre escritorio y teléfono.
 *
 * La interfaz es la misma; lo único que cambia es que en Android el webview va
 * a sangre (detrás de la barra de estado), la pantalla completa la controla el
 * sistema y el teclado físico no existe.
 */

export function isAndroid(): boolean {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

/** Marca el documento antes del primer render para que el CSS no dé un salto. */
export function markPlatform(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (isAndroid()) root.dataset.platform = "android";
  else if (window.matchMedia?.("(pointer: coarse)")?.matches) root.dataset.platform = "touch";
}

async function setInsets(insets: Insets): Promise<void> {
  const root = document.documentElement;
  root.style.setProperty("--safe-top", `${Math.max(0, insets.top)}px`);
  root.style.setProperty("--safe-bottom", `${Math.max(0, insets.bottom)}px`);
  root.style.setProperty("--safe-left", `${Math.max(0, insets.left)}px`);
  root.style.setProperty("--safe-right", `${Math.max(0, insets.right)}px`);
}

/** Pide al sistema el tamaño de las barras y lo publica como variables CSS. */
export async function refreshInsets(): Promise<void> {
  if (!isAndroid()) return;
  try {
    await setInsets(await api.appInsets());
  } catch {
    // Sin plugin nativo (por ejemplo en el navegador) se queda en cero.
  }
}

export async function applyPlatform(): Promise<void> {
  markPlatform();
  if (!isAndroid()) return;

  await refreshInsets();

  let frame = 0;
  const schedule = () => {
    if (frame) window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      void refreshInsets();
    });
  };

  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", schedule);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) schedule();
  });
}

/** Entra o sale de pantalla completa nativa y devuelve el foco al layout. */
export async function setImmersive(active: boolean): Promise<void> {
  if (!isAndroid()) return;
  document.documentElement.dataset.immersive = active ? "true" : "false";
  try {
    await api.appFullscreen(active);
  } catch {
    // Sin soporte nativo se queda como estaba.
  }
  await refreshInsets();
}
