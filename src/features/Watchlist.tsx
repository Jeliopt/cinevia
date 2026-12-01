import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../lib/api";
import type { Preview, WatchItem } from "../lib/types";
import { Card } from "../components/Card";
import { CardSkeleton, EmptyState } from "../components/States";
import { navigate } from "../lib/router";

/** La grilla usa el mismo `Preview` que el resto de la app. */
function toPreview(item: WatchItem): Preview {
  return {
    id: item.mediaId,
    type: item.mediaType,
    name: item.name,
    poster: item.poster,
    background: item.backdrop,
    releaseInfo: item.releaseInfo,
  };
}

function kindOf(type: string): string {
  return type === "series" ? "Serie" : type === "anime" ? "Anime" : "Película";
}

const SKELETONS = 12;
const LEAVE_MS = 220;
const FLASH_MS = 2600;

function BookmarkIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4h10a1 1 0 0 1 1 1v16l-6-4.4L6 21V5a1 1 0 0 1 1-1z" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4.6 21 20H3z" />
      <path d="M12 10v4.4M12 17.2v.2" />
    </svg>
  );
}

export function Watchlist() {
  const [items, setItems] = useState<WatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");

  const leaveTimer = useRef<number | null>(null);
  const flashTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const list = await api.listWatchlist();
      setItems(list);
      setError("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (item: WatchItem) => {
    if (removing || leaving) return;
    setRemoving(item.mediaId);
    setError("");
    try {
      const nextState = await api.watchlistToggle({
        mediaId: item.mediaId,
        mediaType: item.mediaType,
        name: item.name,
        poster: item.poster ?? null,
        backdrop: item.backdrop ?? null,
        releaseInfo: item.releaseInfo ?? null,
      });
      if (!nextState) {
        // Confirmación sin salto: el aviso ocupa una línea ya reservada y la
        // tarjeta se apaga antes de que la grilla se reacomode.
        setFlash(`✓ “${item.name}” salió de Mi lista`);
        setLeaving(item.mediaId);
        if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
        flashTimer.current = window.setTimeout(() => {
          setFlash("");
          flashTimer.current = null;
        }, FLASH_MS);
        leaveTimer.current = window.setTimeout(() => {
          setItems((prev) => prev.filter((entry) => entry.mediaId !== item.mediaId));
          setLeaving(null);
          leaveTimer.current = null;
        }, LEAVE_MS);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRemoving(null);
    }
  };

  const count = items.length;

  return (
    <section className="page page--watchlist" aria-busy={loading}>
      <header className="page-head">
        <div className="page-head__main">
          <h1 className="page-head__title">Mi lista</h1>
          <p className="page-head__sub">
            {loading
              ? "Leyendo tu lista…"
              : count > 0
                ? `${count} ${
                    count === 1 ? "título guardado" : "títulos guardados"
                  } · Solo en este equipo`
                : "Tu colección personal"}
          </p>
        </div>
        <div className="page-head__aside">
          <button
            type="button"
            className={busy ? "refresh is-busy" : "refresh"}
            disabled={busy || loading}
            onClick={() => void load()}
          >
            <span className="refresh__glyph" aria-hidden="true">
              ↻
            </span>
            <span className="refresh__label">{busy ? "Actualizando" : "Actualizar"}</span>
          </button>
        </div>
      </header>

      <p className="page-flash" role="status" aria-live="polite">
        {flash}
      </p>

      {error && (count > 0 || loading) ? (
        <div className="page-alert" role="alert">
          <span className="page-alert__text">{error}</span>
          <button
            type="button"
            className="page-alert__close"
            onClick={() => setError("")}
          >
            Cerrar
          </button>
        </div>
      ) : null}

      {loading ? (
        <>
          <p className="sr-only" role="status">
            Leyendo tu lista…
          </p>
          <div className="list-grid" aria-hidden="true">
            {Array.from({ length: SKELETONS }, (_, i) => (
              <div key={i} className="list-item">
                <div className="list-item__media">
                  <CardSkeleton />
                </div>
                <div className="list-item__caption">
                  <span className="skeleton skeleton--line" />
                  <span className="skeleton skeleton--line skeleton--line-sm" />
                </div>
              </div>
            ))}
          </div>
        </>
      ) : error && count === 0 ? (
        <div className="page-state page-state--error">
          <div className="empty-mark">
            <AlertIcon />
          </div>
          <div className="state">
            <h2 className="state__title">No se pudo leer Mi lista</h2>
            <p className="state__text">{error}</p>
            <div className="page-state__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void load()}
              >
                Reintentar
              </button>
            </div>
          </div>
        </div>
      ) : count === 0 ? (
        <div className="page-state page-state--empty">
          <div className="empty-mark">
            <BookmarkIcon />
          </div>
          <EmptyState
            title="Tu lista está vacía"
            message="Pulsa ＋ Mi lista en cualquier título para guardarlo aquí y verlo cuando quieras."
            action={
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => navigate("/")}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="8.4" />
                  <path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1z" />
                </svg>
                Explorar catálogo
              </button>
            }
          />
        </div>
      ) : (
        <div className="list-grid">
          {items.map((item) => {
            const key = `${item.mediaType}-${item.mediaId}`;
            return (
              <article
                key={key}
                className={leaving === item.mediaId ? "list-item is-leaving" : "list-item"}
              >
                <div className="list-item__media">
                  <Card
                    item={toPreview(item)}
                    wide
                    onRemove={() => void remove(item)}
                    removeBusy={removing === item.mediaId}
                  />
                </div>
                <div className="list-item__caption">
                  <b>{item.name}</b>
                  <span>
                    {kindOf(item.mediaType)}
                    {item.releaseInfo ? ` · ${item.releaseInfo}` : ""}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
