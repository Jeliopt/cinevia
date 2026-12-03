import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../lib/api";
import type { DownloadRow, NetState } from "../lib/types";
import { Loading } from "../components/States";

const POLL_MS = 1200;

const STATE_LABEL: Record<string, string> = {
  queued: "En cola",
  downloading: "Descargando",
  paused: "En pausa · datos móviles",
  done: "Completada",
  error: "Error",
};

// Piel del chip de estado: verde cerrada, rojo viva, gris en espera.
const STATE_TONE: Record<string, string> = {
  queued: "idle",
  downloading: "live",
  paused: "idle",
  done: "ok",
  error: "bad",
};

// Descargas vivas arriba, cerradas abajo: lo que se mueve se lee primero.
const ORDER: Record<string, number> = { downloading: 0, paused: 1, queued: 2, done: 3, error: 4 };

function sizeText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb.toFixed(0)} MB`;
}

function episodeTag(row: DownloadRow): string {
  // Rust manda `null` para los campos ausentes, no `undefined`.
  if (row.season == null || row.episode == null) return "";
  return `T${row.season}E${row.episode}`;
}

function progress(row: DownloadRow): number {
  if (row.state === "done") return 100;
  if (!row.sizeBytes || row.sizeBytes <= 0) return 0;
  const ratio = row.bytesDone / row.sizeBytes;
  return Math.max(0, Math.min(100, ratio * 100));
}

/** Metahub sirve el póster por id de IMDb; el resto cae a un monograma. */
function posterFor(mediaId: string): string | null {
  return /^tt\d+$/.test(mediaId)
    ? `https://images.metahub.space/poster/small/${mediaId}/img`
    : null;
}

function initials(title: string): string {
  const words = title.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/);
  const letters = words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
  return letters || "CV";
}

function Thumb({ row }: { row: DownloadRow }) {
  const [broken, setBroken] = useState(false);
  const src = broken ? null : posterFor(row.mediaId);

  return (
    <div className="dl-thumb" aria-hidden="true">
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="dl-thumb__mono">{initials(row.title)}</span>
      )}
      <span className="dl-thumb__sheen" />
    </div>
  );
}

export function Downloads() {
  const [rows, setRows] = useState<DownloadRow[]>([]);
  const [net, setNet] = useState<NetState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, state] = await Promise.all([
        api.listDownloads(),
        api.netState().catch(() => null),
      ]);
      setRows(list);
      setNet(state);
      setError("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  // El aviso de "copiada" se apaga solo; el temporizador muere con la vista.
  useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (confirming === null) return;
    const id = window.setTimeout(() => setConfirming(null), 4000);
    return () => window.clearTimeout(id);
  }, [confirming]);

  const remove = async (row: DownloadRow) => {
    setBusy(row.id);
    try {
      await api.removeDownload(row.id);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const copyPath = async (row: DownloadRow) => {
    if (!row.path) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("El portapapeles no está disponible.");
      }
      await navigator.clipboard.writeText(row.path);
      setCopied(row.id);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const offline = net !== null && !net.online;
  const done = rows.filter((row) => row.state === "done").length;
  const running = rows.filter((row) => row.state === "downloading").length;
  const queued = rows.filter((row) => row.state === "queued").length;
  const doneBytes = rows.reduce(
    (total, row) => (row.state === "done" ? total + Math.max(0, row.sizeBytes) : total),
    0,
  );

  const active = rows.filter((row) => row.state === "downloading");
  const activeSize = active.reduce((total, row) => total + Math.max(0, row.sizeBytes), 0);
  const activeDone = active.reduce((total, row) => total + Math.max(0, row.bytesDone), 0);
  const activePct =
    activeSize > 0 ? Math.max(0, Math.min(100, (activeDone / activeSize) * 100)) : 0;

  const visible = (offline ? rows.filter((row) => row.state !== "queued") : rows)
    .slice()
    .sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9) || a.id - b.id);

  if (loading) return <Loading label="Leyendo descargas…" />;

  return (
    <section className="downloads dl-page">
      <header className="pg-head">
        <div className="pg-head__text">
          <span className="pg-eyebrow">Biblioteca</span>
          <h1 className="pg-title">Descargas</h1>
          <p className="pg-sub">
            Todo lo que baja al disco, con su progreso. Lo completado se reproduce
            sin conexión.
          </p>
        </div>
        <div className="pg-head__side">
          <button
            type="button"
            className="btn btn--ghost dl-refresh"
            onClick={() => void load()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Actualizar
          </button>
        </div>
      </header>

      {offline ? (
        <div className="banner banner--warn pg-banner dl-banner dl-banner--offline">
          <span className="dl-banner__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path
                d="M3 3l18 18M8.6 8.6A6 6 0 0 0 5 12m14-1a6 6 0 0 0-4.9-5.9M12 20h.01"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>Sin conexión. Se muestra lo descargado.</span>
        </div>
      ) : null}

      {error && rows.length > 0 ? (
        <div className="banner banner--warn pg-banner dl-banner dl-banner--error" role="alert">
          <span>{error}</span>
          <div className="banner__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setError("")}>
              Cerrar
            </button>
          </div>
        </div>
      ) : null}

      {error && rows.length === 0 ? (
        <div className="dl-empty dl-empty--error">
          <div className="dl-empty__icon dl-empty__icon--error" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path
                d="M12 8v5m0 3.5h.01M10.3 4.4 3.5 16.2A2 2 0 0 0 5.2 19h13.6a2 2 0 0 0 1.7-2.8L13.7 4.4a2 2 0 0 0-3.4 0Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h2 className="dl-empty__title">No se pudieron leer las descargas</h2>
          <p className="dl-empty__text">{error}</p>
          <button type="button" className="btn btn--primary" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="dl-empty">
          <div className="dl-empty__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path
                d="M12 4v10m0 0 4-4m-4 4-4-4M5 18h14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h2 className="dl-empty__title">Todavía no has descargado nada</h2>
          <p className="dl-empty__text">
            Aquí aparecerá todo lo que descargues, con su progreso y el espacio que
            ocupa en disco. Lo descargado se reproduce sin conexión.
          </p>
        </div>
      ) : (
        <>
          <div className="dl-overview">
            <div className="dl-stats" role="group" aria-label="Resumen de descargas">
              <div className="dl-stats__cell">
                <span className="dl-stats__value">{done}</span>
                <span className="dl-stats__label">
                  {done === 1 ? "Completada" : "Completadas"}
                </span>
              </div>
              <div className={`dl-stats__cell${running > 0 ? " dl-stats__cell--live" : ""}`}>
                <span className="dl-stats__value">{running}</span>
                <span className="dl-stats__label">En curso</span>
              </div>
              <div className="dl-stats__cell">
                <span className="dl-stats__value">{queued}</span>
                <span className="dl-stats__label">En cola</span>
              </div>
              <div className="dl-stats__cell">
                <span className="dl-stats__value">{sizeText(doneBytes)}</span>
                <span className="dl-stats__label">En disco</span>
              </div>
            </div>

            {running > 0 ? (
              <div className="dl-meter">
                <span className="dl-meter__label">Progreso en curso</span>
                <div
                  className="dl-track dl-track--live"
                  role="progressbar"
                  aria-label="Progreso de las descargas en curso"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(activePct)}
                >
                  <div className="dl-track__fill" style={{ width: `${activePct}%` }} />
                </div>
                <span className="dl-meter__pct">{Math.round(activePct)}%</span>
              </div>
            ) : null}
          </div>

          {visible.length === 0 ? (
            <div className="dl-empty dl-empty--compact">
              <h2 className="dl-empty__title">No hay descargas visibles sin conexión</h2>
              <p className="dl-empty__text">
                Lo que está en cola se reanuda cuando vuelve la red.
              </p>
            </div>
          ) : (
            <div className="dl-list">
              {visible.map((row) => {
                const tag = episodeTag(row);
                const stateLabel = STATE_LABEL[row.state] ?? row.state;
                const tone = STATE_TONE[row.state] ?? "idle";
                const pct = Math.round(progress(row));

                return (
                  <article className={`dl-card dl-card--${tone}`} key={row.id}>
                    <Thumb row={row} />

                    <div className="dl-card__body">
                      <div className="dl-card__head">
                        <span className="dl-card__title" title={row.title}>
                          {row.title}
                        </span>
                        {tag ? <span className="dl-card__tag">{tag}</span> : null}
                      </div>

                      <div className="dl-card__meta">
                        <span className={`dl-chip dl-chip--${tone}`}>
                          <span className="dl-chip__dot" aria-hidden="true" />
                          {stateLabel}
                        </span>
                        <span className="dl-card__size">
                          {sizeText(row.bytesDone)} de {sizeText(row.sizeBytes)}
                        </span>
                        <span className="dl-card__pct">{pct}%</span>
                      </div>

                      <div className={`dl-track dl-track--${tone}`}>
                        <div className="dl-track__fill" style={{ width: `${pct}%` }} />
                      </div>

                      {row.state === "error" && row.error ? (
                        <p className="dl-card__error">{row.error}</p>
                      ) : null}

                      {row.state === "done" && row.path ? (
                        <div className="dl-card__path">
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path
                              d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span title={row.path}>{row.path}</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="dl-card__actions">
                      {row.state === "done" && row.path ? (
                        <button
                          type="button"
                          className="dl-act"
                          onClick={() => void copyPath(row)}
                          aria-label={`Copiar la ruta de ${row.title}`}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path
                              d="M9 9V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3M6 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                            />
                          </svg>
                          {copied === row.id ? "Copiada" : "Copiar ruta"}
                        </button>
                      ) : null}

                      <button
                        type="button"
                        className={
                          confirming === row.id
                            ? "dl-act dl-act--danger is-confirming"
                            : "dl-act dl-act--danger"
                        }
                        disabled={busy === row.id}
                        onClick={() => {
                          if (confirming !== row.id) {
                            setConfirming(row.id);
                            return;
                          }
                          setConfirming(null);
                          void remove(row);
                        }}
                        aria-label={
                          confirming === row.id
                            ? `Confirmar quitar ${row.title}`
                            : `Quitar ${row.title}`
                        }
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                          <path
                            d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6M14 11v6"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                        {busy === row.id
                          ? "Quitando…"
                          : confirming === row.id
                            ? "¿Seguro?"
                            : "Quitar"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
