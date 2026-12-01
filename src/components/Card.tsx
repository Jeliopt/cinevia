import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { Preview } from "../lib/types";
import { navigate } from "../lib/router";
import { initialOf, ratingText, yearOf } from "../lib/format";
import { ensureWatchlist, toggleWatchlist, useInWatchlist } from "../lib/watchlist";

type CardProps = {
  item: Preview;
  wide?: boolean;
  onRemove?: () => void;
  removeBusy?: boolean;
  /** Cuando existe, la tarjeta ofrece «No me interesa» (filas personales). */
  onNotInterested?: () => void;
};

const PALETTES = [
  ["#e50914", "#3d0710"],
  ["#7b5cff", "#1b1440"],
  ["#38bdf8", "#082433"],
  ["#f59e0b", "#3a2205"],
  ["#10b981", "#06261c"],
  ["#ec4899", "#3a0a23"],
];

function paletteFor(id: string): CSSProperties {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const [a, b] = PALETTES[hash % PALETTES.length];
  return { "--card-a": a, "--card-b": b } as CSSProperties;
}

/**
 * Tarjeta de la cartelera. El arte entero abre la ficha; al pasar el ratón se
 * eleva, la imagen hace zoom y aparece la capa de información con las acciones
 * reales: reproducir, Mi lista, ficha y —en filas personales— descartar.
 *
 * El estado de Mi lista sale de la caché compartida (`lib/watchlist`): una
 * lectura por sesión en vez de una consulta IPC por tarjeta.
 */
export function Card({
  item,
  wide = false,
  onRemove,
  removeBusy = false,
  onNotInterested,
}: CardProps) {
  const [broken, setBroken] = useState(false);
  const [imageSrc, setImageSrc] = useState<string | undefined>(item.background ?? item.poster);
  const [listBusy, setListBusy] = useState(false);

  const target = `/title/${encodeURIComponent(item.type)}/${encodeURIComponent(item.id)}`;
  const rating = ratingText(item.imdbRating);
  const inList = useInWatchlist(item.id);

  const kind = item.type === "series" ? "Serie" : item.type === "anime" ? "Anime" : "Película";
  const year = yearOf(item.releaseInfo) || item.releaseInfo || "";
  const sub = [kind, year].filter(Boolean).join(" · ");
  const progress =
    item.progress !== undefined && Number.isFinite(item.progress)
      ? Math.min(100, Math.max(0, item.progress))
      : 0;
  const episodic = item.type === "series" || item.type === "anime";
  const ariaLabel = [item.name, sub].filter(Boolean).join(", ");

  // Dos géneros como mucho: en una tarjeta de 16:9 el tercero ya no se lee.
  const genres = useMemo(() => (item.genres ?? []).slice(0, 2).join(" · "), [item.genres]);
  const description = item.description?.trim() ?? "";

  const className = [
    "card",
    wide ? "card--wide" : "",
    onNotInterested ? "card--dismissable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  useEffect(() => {
    // Idempotente: la primera tarjeta pide la lista, las demás se cuelgan.
    void ensureWatchlist();
  }, []);

  useEffect(() => {
    setBroken(false);
    setImageSrc(item.background ?? item.poster);
  }, [item.id, item.background, item.poster]);

  const open = () => navigate(target);

  const quickPlay = () => {
    // Una serie necesita elegir episodio: la ficha es el sitio correcto. Una
    // película puede arrancar directamente y el motor reanuda si toca.
    if (episodic) {
      navigate(target);
      return;
    }
    navigate(`/watch/${encodeURIComponent(item.type)}/${encodeURIComponent(item.id)}`);
  };

  const toggleList = async () => {
    if (listBusy || inList === null) return;
    setListBusy(true);
    try {
      await toggleWatchlist({
        mediaId: item.id,
        mediaType: item.type,
        name: item.name,
        poster: item.poster ?? null,
        backdrop: item.background ?? null,
        releaseInfo: item.releaseInfo ?? null,
      });
    } catch {
      // Si falla, el estado anterior sigue siendo válido y se puede reintentar.
    } finally {
      setListBusy(false);
    }
  };

  return (
    <div className={className} style={paletteFor(item.id)}>
      <div className="card__art">
        <div className="poster-fallback" aria-hidden="true">
          {initialOf(item.name)}
        </div>

        {imageSrc && !broken ? (
          <img
            className="card__img"
            src={imageSrc}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => {
              const poster = item.poster;
              if (poster && imageSrc !== poster) setImageSrc(poster);
              else setBroken(true);
            }}
          />
        ) : null}

        <span className="card__shade" aria-hidden="true" />

        {rating ? <span className="card__badge">{rating}</span> : null}

        <button type="button" className="card__open" aria-label={ariaLabel} onClick={open} />

        <div className="card__body">
          <h3 className="card__title">{item.name}</h3>
          <p className="card__sub">{sub}</p>
        </div>

        <div className="card__hover">
          <div className="card__actions">
            <button
              type="button"
              className="mini mini--play"
              aria-label={episodic ? `Ver episodios de ${item.name}` : `Reproducir ${item.name}`}
              title={episodic ? "Ver episodios" : "Reproducir"}
              onClick={quickPlay}
            >
              ▶
            </button>
            <button
              type="button"
              className={inList ? "mini is-on" : "mini"}
              aria-label={
                inList === null
                  ? `Comprobando Mi lista para ${item.name}`
                  : inList
                    ? `Quitar ${item.name} de Mi lista`
                    : `Añadir ${item.name} a Mi lista`
              }
              aria-pressed={inList === true}
              disabled={listBusy || inList === null}
              title={inList ? "Quitar de Mi lista" : "Añadir a Mi lista"}
              onClick={toggleList}
            >
              {inList === null ? "…" : inList ? "✓" : "＋"}
            </button>
            <button
              type="button"
              className={onNotInterested ? "mini" : "mini mini--last"}
              aria-label={`Más información de ${item.name}`}
              title="Más información"
              onClick={open}
            >
              ⋯
            </button>
            {onNotInterested ? (
              <button
                type="button"
                className="mini mini--last mini--dismiss"
                aria-label={`No me interesa ${item.name}`}
                title="No me interesa"
                onClick={onNotInterested}
              >
                ✕
              </button>
            ) : null}
          </div>

          <div className="card__hover-info">
            <p className="card__hover-title">{item.name}</p>
            <div className="card__meta">
              {rating ? <span className="match">{rating}</span> : null}
              {year ? <span className="tag">{year}</span> : null}
              <span className="tag">{kind}</span>
            </div>
            {genres ? <p className="card__genres">{genres}</p> : null}
            {description ? <p className="card__desc">{description}</p> : null}
          </div>
        </div>

        {progress > 0 ? (
          <span className="card__progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </span>
        ) : null}

        {onRemove ? (
          <button
            type="button"
            className="card__remove"
            disabled={removeBusy}
            aria-label={`Quitar ${item.name} de Mi lista`}
            onClick={onRemove}
          >
            ✓
          </button>
        ) : null}
      </div>
    </div>
  );
}
