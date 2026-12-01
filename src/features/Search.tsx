import { useEffect, useMemo, useState } from "react";
import { api, errorText } from "../lib/api";
import { navigate } from "../lib/router";
import type { Preview } from "../lib/types";

type Filter = "all" | "movie" | "series" | "anime";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "movie", label: "Películas" },
  { id: "series", label: "Series" },
  { id: "anime", label: "Anime" },
];

const SUGGESTIONS = ["Dune", "Batman", "Stranger Things", "Breaking Bad", "Attack on Titan"];

const HISTORY_KEY = "cinevia.search.history";
const HISTORY_MAX = 6;
/** Una pausa de escritura, no una petición por tecla. */
const DEBOUNCE_MS = 280;

function filterOf(type: string): Filter {
  if (type === "anime") return "anime";
  if (type === "series") return "series";
  return "movie";
}

function kindLabel(type: string): string {
  const filter = filterOf(type);
  return filter === "anime" ? "Anime" : filter === "series" ? "Serie" : "Película";
}

function readHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .slice(0, HISTORY_MAX);
  } catch {
    return [];
  }
}

function saveHistory(list: string[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    // Sin almacenamiento la búsqueda sigue: solo se pierde la lista de recientes.
  }
}

export function Search({ query }: { query: string }) {
  const [items, setItems] = useState<Preview[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState(query);
  const [filter, setFilter] = useState<Filter>("all");
  const [active, setActive] = useState(-1);
  const [history, setHistory] = useState<string[]>(() => readHistory());

  const term = query.trim();
  const hasTerm = term.length > 0;

  // La ruta manda: si el término cambia por fuera (barra superior, atrás), el
  // input del panel se pone al día.
  useEffect(() => {
    setDraft((current) => (current.trim() === term ? current : term));
  }, [term]);

  // La ruta se actualiza tras una pausa al escribir, para buscar de verdad sin
  // una petición por pulsación. Enter fuerza el commit inmediato.
  useEffect(() => {
    const next = draft.trim();
    if (next === term) return;
    const id = window.setTimeout(() => {
      navigate(next ? `/search?q=${encodeURIComponent(next)}` : "/search");
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [draft, term]);

  useEffect(() => {
    const next = query.trim();
    if (!next) {
      setItems([]);
      setError("");
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError("");

    api
      .searchTitles(next)
      .then((result) => {
        if (!cancelled) setItems(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(errorText(e));
          setItems([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [query, attempt]);

  // Un filtro nuevo empieza sin fila resaltada.
  useEffect(() => {
    setActive(-1);
  }, [term, filter]);

  // La fila activa con teclado no puede quedarse fuera del panel.
  useEffect(() => {
    if (active < 0) return;
    document.getElementById(`search-result-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const filtered = useMemo(() => {
    if (filter === "all") return items;
    return items.filter((item) => filterOf(item.type) === filter);
  }, [items, filter]);

  const counts = useMemo(() => {
    const out: Record<Filter, number> = {
      all: items.length,
      movie: 0,
      series: 0,
      anime: 0,
    };
    for (const item of items) out[filterOf(item.type)] += 1;
    return out;
  }, [items]);

  // Si la búsqueda nueva no tiene nada del tipo que estaba filtrado, el chip
  // desaparece: se vuelve a "Todo" en vez de dejar una pestaña fantasma.
  useEffect(() => {
    if (filter !== "all" && counts[filter] === 0) setFilter("all");
  }, [counts, filter]);

  const remember = (value: string) => {
    const clean = value.trim();
    if (clean.length < 2) return;
    const next = [
      clean,
      ...history.filter((entry) => entry.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, HISTORY_MAX);
    setHistory(next);
    saveHistory(next);
  };

  const openAt = (index: number) => {
    const item = filtered[index];
    if (!item) return;
    remember(term);
    navigate(`/title/${encodeURIComponent(item.type)}/${encodeURIComponent(item.id)}`);
  };

  const commit = () => {
    const next = draft.trim();
    remember(next);
    if (next === term) {
      setAttempt((n) => n + 1);
      return;
    }
    navigate(next ? `/search?q=${encodeURIComponent(next)}` : "/search");
  };

  const clearHistory = () => {
    setHistory([]);
    saveHistory([]);
  };

  const recentShown = useMemo(
    () => history.filter((value) => value.toLowerCase() !== term.toLowerCase()).slice(0, 4),
    [history, term],
  );

  const suggestionsShown = useMemo(
    () =>
      SUGGESTIONS.filter(
        (value) =>
          value.toLowerCase() !== term.toLowerCase() &&
          !history.some((entry) => entry.toLowerCase() === value.toLowerCase()),
      ).slice(0, 4),
    [history, term],
  );

  const searchIcon = (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="6.8" />
      <path d="m20 20-3.7-3.7" />
    </svg>
  );

  const closeIcon = (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );

  const chevron = (
    <svg
      className="srow__chev"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 5 7 7-7 7" />
    </svg>
  );

  const rowArt = (item: Preview) => {
    const sources = [item.poster, item.background].filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
    const initial = item.name.trim().charAt(0).toUpperCase() || "?";
    return (
      <span className="srow__art" aria-hidden="true">
        {initial}
        {sources[0] ? (
          <img
            src={sources[0]}
            alt=""
            loading="lazy"
            decoding="async"
            onError={(e) => {
              const img = e.currentTarget;
              const index = Number(img.dataset.fallback ?? "0");
              const next = sources[index + 1];
              if (next) {
                img.dataset.fallback = String(index + 1);
                img.src = next;
              } else {
                img.style.display = "none";
              }
            }}
          />
        ) : null}
      </span>
    );
  };

  const metaOf = (item: Preview) => {
    const year = item.releaseInfo?.match(/\d{4}/)?.[0] ?? item.releaseInfo;
    const genres = (item.genres ?? []).slice(0, 2).join(" · ");
    return [kindLabel(item.type), year, genres].filter(Boolean).join(" · ");
  };

  const resultRow = (item: Preview, index: number) => (
    <button
      key={`${item.type}-${item.id}`}
      id={`search-result-${index}`}
      type="button"
      className={index === active ? "srow is-active" : "srow"}
      onClick={() => openAt(index)}
      onMouseEnter={() => setActive(index)}
    >
      {rowArt(item)}
      <span className="srow__txt">
        <b>{item.name}</b>
        <small>{metaOf(item)}</small>
      </span>
      {item.imdbRating ? <span className="srow__rating">★ {item.imdbRating}</span> : null}
      {chevron}
    </button>
  );

  const hint = !hasTerm
    ? "Sugerencias"
    : loading
      ? "Buscando…"
      : error
        ? "La búsqueda falló"
        : `${filtered.length} ${filtered.length === 1 ? "resultado" : "resultados"}`;

  return (
    <section className="searchview" aria-label="Buscar">
      <div className="searchview__backdrop" aria-hidden="true" />
      <div className="searchview__shade" aria-hidden="true" />

      <div
        className="searchview__panel"
        role="dialog"
        aria-label="Buscar en Cinevia"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            navigate("/");
          }
        }}
      >
        <form
          className="searchbox"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            if (active >= 0) openAt(active);
            else commit();
          }}
        >
          {searchIcon}
          <input
            className="searchbox__input"
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((current) => Math.min(filtered.length - 1, current + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((current) => Math.max(0, current - 1));
              } else if (e.key === "Enter" && active >= 0) {
                e.preventDefault();
                openAt(active);
              } else if (e.key === "Escape") {
                e.preventDefault();
                navigate("/");
              }
            }}
            placeholder="Busca películas, series, anime…"
            aria-label="Buscar en todas tus fuentes"
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
          <button
            type="button"
            className="icon-btn"
            onClick={() => navigate("/")}
            aria-label="Cerrar búsqueda"
          >
            {closeIcon}
          </button>
        </form>

        {hasTerm && items.length > 0 ? (
          <div className="search-tabs" role="group" aria-label="Tipo de resultado">
            {FILTERS.map((option) => {
              if (option.id !== "all" && counts[option.id] === 0) return null;
              return (
                <button
                  key={option.id}
                  type="button"
                  className={option.id === filter ? "chip chip--active" : "chip"}
                  aria-pressed={option.id === filter}
                  onClick={() => setFilter(option.id)}
                >
                  {option.label}
                  <span className="chip__count">{counts[option.id]}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        <p className="searchview__hint" aria-live="polite">
          {hint}
        </p>

        {loading ? (
          <div className="results" aria-busy="true" aria-label="Cargando resultados">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="srow srow--skeleton" aria-hidden="true">
                <span className="srow__art" />
                <span className="srow__txt">
                  <span className="srow__line srow__line--title" />
                  <span className="srow__line srow__line--meta" />
                </span>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="results">
            <div className="results__empty">
              <b>La búsqueda falló</b>
              {error}
              <div>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => setAttempt((n) => n + 1)}
                >
                  Reintentar
                </button>
              </div>
            </div>
          </div>
        ) : !hasTerm ? (
          <div className="results" aria-label="Sugerencias de búsqueda">
            {recentShown.length > 0 ? (
              <>
                <div className="search-recent">
                  <span>Recientes</span>
                  <button type="button" onClick={clearHistory}>
                    Borrar
                  </button>
                </div>
                {recentShown.map((tip) => (
                  <button
                    key={tip}
                    type="button"
                    className="srow"
                    onClick={() => {
                      remember(tip);
                      navigate(`/search?q=${encodeURIComponent(tip)}`);
                    }}
                  >
                    <span className="srow__art srow__art--icon" aria-hidden="true">
                      {searchIcon}
                    </span>
                    <span className="srow__txt">
                      <b>{tip}</b>
                      <small>Búsqueda reciente</small>
                    </span>
                    {chevron}
                  </button>
                ))}
                <div className="search-recent">
                  <span>Sugerencias</span>
                </div>
              </>
            ) : null}
            {suggestionsShown.map((tip) => (
              <button
                key={tip}
                type="button"
                className="srow"
                onClick={() => {
                  remember(tip);
                  navigate(`/search?q=${encodeURIComponent(tip)}`);
                }}
              >
                <span className="srow__art srow__art--icon" aria-hidden="true">
                  {searchIcon}
                </span>
                <span className="srow__txt">
                  <b>{tip}</b>
                  <small>Buscar este término</small>
                </span>
                {chevron}
              </button>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="results">
            <div className="results__empty">
              <b>
                {items.length === 0
                  ? `No hay resultados para «${term}»`
                  : `Sin ${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} para «${term}»`}
              </b>
              {items.length === 0
                ? "Prueba con otro título, género o actor."
                : "El título está en otra categoría. Cambia el filtro para verlo."}
              {items.length > 0 && filter !== "all" ? (
                <div>
                  <button type="button" className="btn btn--ghost" onClick={() => setFilter("all")}>
                    Ver todo
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="results" aria-label={`Resultados para ${term}`}>
            {filtered.map((item, index) => resultRow(item, index))}
          </div>
        )}
      </div>
    </section>
  );
}
