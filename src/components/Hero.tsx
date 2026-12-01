import { useEffect, useState } from "react";
import type { Preview } from "../lib/types";
import { navigate } from "../lib/router";
import { ratingText } from "../lib/format";
import { errorText } from "../lib/api";
import { ensureWatchlist, toggleWatchlist, useInWatchlist } from "../lib/watchlist";

const MAX_SLIDES = 5;
const ROTATE_MS = 8000;

export function Hero({ items }: { items: Preview[] }) {
  const slides = items.slice(0, MAX_SLIDES);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState("");

  // Si la lista se acorta entre renders, el índice guardado no debe desbordar.
  const active = slides.length > 0 ? Math.min(index, slides.length - 1) : 0;
  const item = slides.length > 0 ? slides[active] : null;
  const itemId = item?.id ?? "";
  const inList = useInWatchlist(itemId);

  useEffect(() => {
    void ensureWatchlist();
  }, []);

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const id = window.setInterval(() => {
      setIndex((current) => (current + 1) % slides.length);
    }, ROTATE_MS);
    return () => window.clearInterval(id);
  }, [slides.length, paused]);

  useEffect(() => {
    setLogoBroken(false);
    setListError("");
  }, [itemId]);

  if (!item) return null;

  const art = item.background ?? item.poster;
  const rating = ratingText(item.imdbRating);
  const typeLabel =
    item.type === "series" ? "Serie" : item.type === "anime" ? "Anime" : "Película";
  const open = () => navigate(`/title/${item.type}/${item.id}`);

  const toggleList = async () => {
    if (inList === null || listBusy) return;
    setListBusy(true);
    setListError("");
    try {
      await toggleWatchlist({
        mediaId: item.id,
        mediaType: item.type,
        name: item.name,
        poster: item.poster ?? null,
        backdrop: item.background ?? null,
        releaseInfo: item.releaseInfo ?? null,
      });
    } catch (e) {
      setListError(errorText(e));
    } finally {
      setListBusy(false);
    }
  };

  return (
    <section
      className="hero"
      aria-roledescription="carrusel"
      aria-label="Título destacado"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div className="hero__media" aria-hidden="true">
        {art ? (
          <img
            key={itemId}
            className="hero__bg"
            src={art}
            alt=""
            decoding="async"
          />
        ) : null}
        <div className="hero__scrim" />
      </div>

      <div className="hero__content">
        <p className="hero__badge">
          <span className="n" aria-hidden="true">
            C
          </span>
          <span>{typeLabel} destacada</span>
        </p>

        {item.logo && !logoBroken ? (
          <img
            className="hero__logo"
            src={item.logo}
            alt={item.name}
            onError={() => setLogoBroken(true)}
          />
        ) : (
          <h1 className="hero__title">{item.name}</h1>
        )}

        <div className="hero__meta">
          {item.releaseInfo ? <span>{item.releaseInfo}</span> : null}
          {item.genres && item.genres.length > 0 ? (
            <span>{item.genres.slice(0, 3).join(" · ")}</span>
          ) : null}
          {rating ? <span className="rating">{rating}</span> : null}
        </div>

        {item.description ? <p className="hero__desc">{item.description}</p> : null}

        <div className="hero__cta">
          <button type="button" className="btn btn--play" onClick={open}>
            <span aria-hidden="true">▶</span> Reproducir
          </button>
          <button
            type="button"
            className={inList ? "btn btn--ghost is-on" : "btn btn--ghost"}
            disabled={inList === null || listBusy}
            aria-pressed={inList === true}
            onClick={() => void toggleList()}
          >
            {inList ? "✓ En Mi lista" : "＋ Mi lista"}
          </button>
        </div>

        {listError ? <p className="hero__notice">{listError}</p> : null}
      </div>

      {slides.length > 1 ? (
        <div className="hero__dots" role="group" aria-label="Elegir destacado">
          {slides.map((slide, i) => (
            <button
              key={`${slide.type}-${slide.id}`}
              type="button"
              className={i === active ? "dot is-active" : "dot"}
              aria-label={`Ir a ${slide.name}`}
              aria-current={i === active}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
