import { useEffect } from "react";
import {
  checkForUpdates,
  ensureVersion,
  installUpdate,
  useUpdater,
} from "../lib/updater";

const PHASE_LABEL: Record<string, string> = {
  idle: "Sin comprobar",
  checking: "Buscando…",
  current: "Estás al día",
  available: "Actualización disponible",
  downloading: "Descargando…",
  ready: "Instalada, reiniciando…",
  error: "No se pudo comprobar",
};

/**
 * Tarjeta de Ajustes: versión instalada, comprobación manual y descarga.
 * La comprobación automática del arranque la lanza `App`.
 */
export function UpdateCard() {
  const update = useUpdater();

  useEffect(() => {
    void ensureVersion();
  }, []);

  const busy = update.phase === "checking" || update.phase === "downloading";

  return (
    <>
      <div className="set-row">
        <div className="set-row__text">
          <div className="set-row__label">
            Versión instalada{update.version ? `: ${update.version}` : ""}
          </div>
          <p className="set-row__hint">
            {update.phase === "available" && update.next
              ? `Hay una versión nueva: ${update.next}.`
              : update.phase === "downloading" && update.percent !== undefined
                ? `Descargando: ${update.percent}%.`
                : update.phase === "error"
                  ? update.error ?? PHASE_LABEL.error
                  : PHASE_LABEL[update.phase]}
          </p>
          {update.phase === "available" && update.notes ? (
            <p className="set-row__hint">{update.notes}</p>
          ) : null}
        </div>
        <div className="set-row__ctrl">
          {update.phase === "available" || update.phase === "downloading" || update.phase === "ready" ? (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => void installUpdate()}
            >
              {update.phase === "downloading" ? "Descargando…" : "Actualizar"}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => void checkForUpdates(true)}
            >
              {update.phase === "checking" ? "Buscando…" : "Buscar"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
