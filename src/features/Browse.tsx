import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../lib/api";
import { navigate } from "../lib/router";
import type { CatalogRef, ContinueItem, Preview, WatchItem } from "../lib/types";
import { buildRecommendations } from "../lib/recommend";
import {
  EMPTY_FILTERS,
  applyFilters,
  availableYears,
  localFilterCount,
  type FilterState,
} from "../lib/filters";
import { useDislikes } from "../lib/preferences";
import { Card } from "../components/Card";
import { FilterPanel } from "../components/FilterPanel";
import { Row } from "../components/Row";
import { CardSkeleton, EmptyState, ErrorState } from "../components/States";

type Kind = "movies" | "series" | "anime";

type FeedId = "popular" | "top" | "new" | "airing";

type Feed = { id: FeedId; label: string; match: RegExp };

type FeedEntry = { id: FeedId; label: string; catalog: CatalogRef };

type Section = { key: string; title: string; items: Preview[] };

/** Una primera pantalla llena: el centinela no debe dispararse con seis cards. */
const INITIAL_TARGET = 42;
/** Techo de páginas: una fuente que repite la misma página no puede colgar la vista. */
const MAX_PAGES = 80;
/** Páginas seguidas sin nada nuevo antes de dar la lista por terminada. */
const MAX_EMPTY_PAGES = 2;
/** Una página más corta que esto es el final del catálogo. */
const MIN_PAGE_ITEMS = 8;
/** Años que se enseñan como chips en el catálogo `year` de Cinemeta. */
const YEAR_CHIPS = 18;
/** Tope de páginas en la carga inicial (con filtros puestos hace falta más). */
const MAX_INITIAL_PAGES = 8;

const SCROLL_KEY = "cinevia.browse.scroll";
const FILTERS_KEY = "cinevia.browse.filters";

const FEEDS: Record<Kind, Feed[]> = {
  movies: [
    { id: "popular", label: "Tendencias", match: /top|popular|tendenc/i },
    { id: "top", label: "Mejor valoradas", match: /imdb|rating|valorad|featured/i },
    { id: "new", label: "Estrenos", match: /year|latest|nuev|estreno|recent/i },
  ],
  series: [
    { id: "popular", label: "Tendencias", match: /top|popular|tendenc/i },
    { id: "top", label: "Mejor valoradas", match: /imdb|rating|valorad|featured/i },
    { id: "new", label: "Estrenos", match: /year|latest|nuev|estreno|recent/i },
  ],
  anime: [
    { id: "popular", label: "Populares", match: /popular/i },
    { id: "airing", label: "Emitiéndose", match: /airing/i },
    { id: "top", label: "Mejor valoradas", match: /rating|rated/i },
    { id: "new", label: "Tendencias", match: /trending/i },
  ],
};

const TITLES: Record<Kind, string> = {
  movies: "Películas",
  series: "Series",
  anime: "Anime",
};

const SUBTITLES: Record<Kind, string> = {
  movies: "Descubre tu próxima película",
  series: "Descubre tu próxima serie",
  anime: "Anime subtitulado y doblado",
};

/** Nombres de género en cristiano. Lo que no esté aquí se enseña tal cual. */
const GENRE_LABELS: Record<string, string> = {
  Action: "Acción",
  Adventure: "Aventura",
  Animation: "Animación",
  Biography: "Biografía",
  Comedy: "Comedia",
  Crime: "Crimen",
  Documentary: "Documental",
  Drama: "Drama",
  Family: "Familia",
  Fantasy: "Fantasía",
  History: "Historia",
  Horror: "Terror",
  Music: "Música",
  Musical: "Musical",
  Mystery: "Misterio",
  Romance: "Romance",
  "Sci-Fi": "Ciencia ficción",
  Sport: "Deporte",
  Sports: "Deportes",
  Thriller: "Suspense",
  War: "Bélica",
  Western: "Western",
  "Reality-TV": "Reality",
  "Talk-Show": "Talk show",
  "Game-Show": "Concursos",
  Space: "Espacial",
  Magic: "Magia",
  Supernatural: "Sobrenatural",
  Police: "Policías",
  Cars: "Coches",
  "Slice of Life": "Recuentos de la vida",
  Racing: "Carreras",
  Psychological: "Psicológico",
  "Martial Arts": "Artes marciales",
  "Super Power": "Superpoderes",
  School: "Escolar",
  Vampire: "Vampiros",
  Historical: "Histórico",
  Military: "Militar",
  Dementia: "Dementia",
  Mecha: "Mecha",
  Demons: "Demonios",
  Samurai: "Samurái",
  Harem: "Harem",
  Parody: "Parodia",
  Kids: "Infantil",
  Hentai: "Hentai",
  Yuri: "Yuri",
  Yaoi: "Yaoi",
  Doujinshi: "Doujinshi",
  "Mahou Shoujo": "Mahou Shoujo",
  "Mahou Shounen": "Mahou Shounen",
  Gore: "Gore",
  Law: "Legal",
  Cooking: "Cocina",
  Food: "Comida",
  Mature: "Adulto",
  Medical: "Médico",
  Political: "Político",
  Tokusatsu: "Tokusatsu",
  Youth: "Juventud",
  Workplace: "Trabajo",
  Zombies: "Zombis",
  Friendship: "Amistad",
  Tragedy: "Tragedia",
};

function typeOf(kind: Kind): string {
  if (kind === "anime") return "anime";
  return kind === "series" ? "series" : "movie";
}

const isYearValue = (value: string) => /^\d{4}$/.test(value);

function genreLabel(raw: string): string {
  return GENRE_LABELS[raw] ?? raw;
}

/** Año natural del catálogo `year`: el más alto de sus opciones. */
function latestYear(options: string[]): string | null {
  const years = options.filter(isYearValue).map(Number);
  if (years.length === 0) return null;
  return String(Math.max(...years));
}

function continueToPreview(item: ContinueItem): Preview {
  return {
    id: item.mediaId,
    type: item.mediaType,
    name: item.name,
    poster: item.poster,
    background: item.backdrop,
    releaseInfo: item.season && item.episode ? `T${item.season}E${item.episode}` : undefined,
  };
}

function watchToPreview(item: WatchItem): Preview {
  return {
    id: item.mediaId,
    type: item.mediaType,
    name: item.name,
    poster: item.poster,
    background: item.backdrop,
    releaseInfo: item.releaseInfo,
  };
}

/**
 * Un catálogo sirve para explorar si no exige datos que no tenemos.
 *
 * Cinemeta declara `search` en su catálogo `top`, pero es opcional: sirve para
 * explorar y para buscar. El que lo exige (`kitsu-anime-list`) solo vale para
 * buscar. Y el `year` exige `genre`, pero sus opciones son años: se puede
 * mandar uno por defecto.
 */
function isUsable(catalog: CatalogRef): boolean {
  const blocked = catalog.required.filter((name) => name !== "genre" && name !== "skip");
  if (blocked.length > 0) return false;
  if (catalog.required.includes("genre")) {
    const options = catalog.genreOptions ?? [];
    return options.length > 0 && options.every(isYearValue);
  }
  return true;
}

function readHashState(kind: Kind): { feed: FeedId | null; genre: string | null } {
  if (typeof window === "undefined") return { feed: null, genre: null };

  const raw = window.location.hash.replace(/^#/, "");
  const cut = raw.indexOf("?");
  const path = (cut === -1 ? raw : raw.slice(0, cut)).replace(/^\/+|\/+$/g, "");
  if (path !== kind) return { feed: null, genre: null };

  const params = new URLSearchParams(cut === -1 ? "" : raw.slice(cut + 1));
  const rawFeed = params.get("vista");
  const feed = FEEDS[kind].some((option) => option.id === rawFeed)
    ? (rawFeed as FeedId)
    : null;

  return { feed, genre: params.get("genero") };
}

/**
 * El filtro vive en el hash con `replaceState`: vuelve con el botón atrás
 * después de abrir una ficha y la categoría sigue puesta, sin llenar el
 * historial de entradas por cada chip.
 */
function writeHash(kind: Kind, feed: FeedId, genre: string | null): void {
  if (typeof window === "undefined") return;

  const params = new URLSearchParams();
  if (feed !== FEEDS[kind][0]?.id) params.set("vista", feed);
  if (genre) params.set("genero", genre);

  const query = params.toString();
  window.history.replaceState(null, "", `#/${kind}${query ? `?${query}` : ""}`);
}

function readSavedScroll(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    if (!raw) return 0;
    const saved = JSON.parse(raw) as { hash?: string; top?: number };
    if (saved.hash !== window.location.hash) return 0;
    const top = Number(saved.top);
    return Number.isFinite(top) && top > 0 ? top : 0;
  } catch {
    return 0;
  }
}

/** Los filtros locales sobreviven a la ficha y a la vuelta, no al cierre. */
function readSavedFilters(kind: Kind): FilterState {
  if (typeof window === "undefined") return EMPTY_FILTERS;
  try {
    const raw = sessionStorage.getItem(`${FILTERS_KEY}.${kind}`);
    if (!raw) return EMPTY_FILTERS;
    const parsed = JSON.parse(raw) as Partial<FilterState>;
    return {
      genre: null,
      from: typeof parsed.from === "number" ? parsed.from : null,
      to: typeof parsed.to === "number" ? parsed.to : null,
      minRating: typeof parsed.minRating === "number" ? parsed.minRating : 0,
      sort:
        parsed.sort === "rating" || parsed.sort === "year" || parsed.sort === "title"
          ? parsed.sort
          : "relevance",
    };
  } catch {
    return EMPTY_FILTERS;
  }
}

export function Browse({ kind }: { kind: Kind }) {
  const initial = useMemo(() => readHashState(kind), [kind]);

  const [catalogs, setCatalogs] = useState<CatalogRef[]>([]);
  const [catalogsLoaded, setCatalogsLoaded] = useState(false);
  const [items, setItems] = useState<Preview[]>([]);
  /** Primera tanda cargada: alimenta las filas «Porque viste…» sin moverse. */
  const [pool, setPool] = useState<Preview[]>([]);
  const [personal, setPersonal] = useState<Section[]>([]);
  const [continueRaw, setContinueRaw] = useState<ContinueItem[]>([]);
  const [watchRaw, setWatchRaw] = useState<WatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [moreError, setMoreError] = useState(false);
  const [error, setError] = useState("");
  const [feedId, setFeedId] = useState<FeedId>(() => initial.feed ?? FEEDS[kind][0].id);
  const [genre, setGenre] = useState<string | null>(() => initial.genre);
  const [filters, setFilters] = useState<FilterState>(() => readSavedFilters(kind));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pageTick, setPageTick] = useState(0);

  const dislikes = useDislikes();

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<{ catalog: CatalogRef; genre: string | null } | null>(null);
  /** Cuántos títulos crudos se han pedido: el `skip` se calcula con esto. */
  const offsetRef = useRef(0);
  const seenRef = useRef<Set<string>>(new Set());
  const pagesRef = useRef(0);
  const emptyRef = useRef(0);
  const busyRef = useRef(false);
  const moreRef = useRef(true);
  const failedRef = useRef(false);
  const genRef = useRef(0);
  const restoreRef = useRef(readSavedScroll());
  /** Los filtros locales, legibles desde el bucle asíncrono de carga. */
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const type = typeOf(kind);

  useEffect(() => {
    let cancelled = false;
    api
      .list_catalogs()
      .then((all) => {
        if (cancelled) return;
        setCatalogs(all.filter((c) => c.type === type));
      })
      .catch(() => {
        if (!cancelled) setCatalogs([]);
      })
      .finally(() => {
        if (!cancelled) setCatalogsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [type]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.listContinue().catch(() => [] as ContinueItem[]),
      api.listWatchlist().catch(() => [] as WatchItem[]),
    ]).then(([cont, watch]) => {
      if (cancelled) return;
      setContinueRaw(cont);
      setWatchRaw(watch);
      const rows: Section[] = [];
      const contItems = cont.filter((c) => c.mediaType === type).map(continueToPreview);
      if (contItems.length > 0) {
        rows.push({ key: "continuar", title: "Continuar viendo", items: contItems });
      }
      const watchItems = watch.filter((w) => w.mediaType === type).map(watchToPreview);
      if (watchItems.length > 0) {
        rows.push({ key: "mi-lista", title: "Mi lista", items: watchItems });
      }
      setPersonal(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [type]);

  // Persistencia de los filtros locales de esta sección.
  useEffect(() => {
    try {
      sessionStorage.setItem(`${FILTERS_KEY}.${kind}`, JSON.stringify(filters));
    } catch {
      // Sin almacenamiento el filtro dura la visita; la vista sigue igual.
    }
  }, [filters, kind]);

  // Un chip por catálogo real del addon: si no hay catálogo de "Mejor
  // valoradas", el chip no existe en vez de repetir el mismo catálogo.
  const feedEntries = useMemo(() => {
    const usable = catalogs.filter(isUsable);
    const used = new Set<string>();
    const out: FeedEntry[] = [];

    for (const spec of FEEDS[kind]) {
      const catalog = usable.find((c) => spec.match.test(`${c.id} ${c.name}`));
      if (!catalog) continue;
      const key = `${catalog.addonId}:${catalog.id}`;
      if (used.has(key)) continue;
      used.add(key);
      out.push({ id: spec.id, label: spec.label, catalog });
    }

    // Manifiesto raro: nada encaja con los nombres conocidos. Se usa el primer
    // catálogo paginable para no dejar la sección vacía.
    if (out.length === 0 && usable.length > 0) {
      out.push({ id: "popular", label: "Tendencias", catalog: usable[0] });
    }
    return out;
  }, [catalogs, kind]);

  // El hash manda: si se llega desde otro enlace de la barra o con atrás, la
  // vista se sincroniza aquí en vez de quedarse con el filtro anterior.
  useEffect(() => {
    if (feedEntries.length === 0) return;

    const onHashChange = () => {
      const raw = window.location.hash.replace(/^#/, "");
      const path = (raw.split("?")[0] ?? "").replace(/^\/+|\/+$/g, "");
      if (path !== kind) return;

      const parsed = readHashState(kind);
      const nextFeed =
        parsed.feed && feedEntries.some((entry) => entry.id === parsed.feed)
          ? parsed.feed
          : feedEntries[0].id;
      const entry =
        feedEntries.find((candidate) => candidate.id === nextFeed) ?? feedEntries[0];
      const options = entry.catalog.genreOptions ?? [];
      let nextGenre = parsed.genre;

      if (entry.catalog.required.includes("genre")) {
        if (!nextGenre || !options.includes(nextGenre)) {
          nextGenre = latestYear(options) ?? options[0] ?? null;
        }
      } else if (nextGenre && !options.includes(nextGenre)) {
        nextGenre = null;
      }

      setFeedId((current) => (current === nextFeed ? current : nextFeed));
      setGenre((current) => (current === nextGenre ? current : nextGenre));
    };

    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [feedEntries, kind]);

  const activeEntry = feedEntries.find((entry) => entry.id === feedId) ?? feedEntries[0] ?? null;
  const genreChoices = activeEntry?.catalog.genreOptions ?? [];
  const genreRequired = activeEntry?.catalog.required.includes("genre") ?? false;
  const supportsGenre =
    Boolean(activeEntry) &&
    genreChoices.length > 0 &&
    (activeEntry?.catalog.extra.includes("genre") || genreRequired);

  const effectiveGenre = useMemo(() => {
    if (!activeEntry || !supportsGenre) return null;
    if (genre && genreChoices.includes(genre)) return genre;
    if (genreRequired) return latestYear(genreChoices) ?? genreChoices[0] ?? null;
    return null;
  }, [activeEntry, genre, genreChoices, genreRequired, supportsGenre]);

  const isYearColumn = genreChoices.length > 0 && genreChoices.every(isYearValue);

  // Un catálogo con cien años no necesita cien chips: los recientes y el que
  // esté puesto.
  const visibleChoices = useMemo(() => {
    if (!isYearColumn) return genreChoices;
    const head = genreChoices.slice(0, YEAR_CHIPS);
    if (effectiveGenre && !head.includes(effectiveGenre)) head.push(effectiveGenre);
    return head;
  }, [effectiveGenre, genreChoices, isYearColumn]);

  const catalogKey = activeEntry
    ? `${activeEntry.catalog.addonId}:${activeEntry.catalog.id}:${effectiveGenre ?? "-"}`
    : "none";

  const markMore = useCallback((value: boolean) => {
    moreRef.current = value;
    setHasMore(value);
  }, []);

  const fetchPage = useCallback(
    async (
      catalog: CatalogRef,
      genreValue: string | null,
      offset: number,
      generation: number,
    ) => {
      const parts: string[] = [];
      if (genreValue) parts.push(`genre=${genreValue}`);
      const canSkip = catalog.extra.includes("skip");
      if (offset > 0) parts.push(`skip=${offset}`);

      const previews = await api.getCatalog({
        addonId: catalog.addonId,
        mediaType: catalog.type,
        catalogId: catalog.id,
        extra: parts.length > 0 ? parts.join("&") : null,
      });

      if (generation !== genRef.current) {
        return { raw: 0, added: 0, canSkip, fresh: [] as Preview[] };
      }

      const fresh: Preview[] = [];
      for (const item of previews) {
        const key = `${item.type}:${item.id}`;
        if (seenRef.current.has(key)) continue;
        seenRef.current.add(key);
        fresh.push(item);
      }

      offsetRef.current = offset + previews.length;
      if (fresh.length > 0) {
        setItems((current) => [...current, ...fresh]);
      }

      return { raw: previews.length, added: fresh.length, canSkip, fresh };
    },
    [],
  );

  // Reinicio: catálogo, vista, género o reintento.
  useEffect(() => {
    if (!catalogsLoaded) return;

    const generation = ++genRef.current;
    activeRef.current = activeEntry
      ? { catalog: activeEntry.catalog, genre: effectiveGenre }
      : null;

    seenRef.current = new Set();
    offsetRef.current = 0;
    pagesRef.current = 0;
    emptyRef.current = 0;
    busyRef.current = true;
    failedRef.current = false;
    moreRef.current = true;

    setItems([]);
    setPool([]);
    setError("");
    setMoreError(false);
    setHasMore(true);
    setLoadingMore(false);
    setLoading(true);

    // Cambiar de categoría mientras se está abajo deja la vista a media lista
    // nueva. Se vuelve arriba; la restauración de scroll corre después y repone
    // la posición solo cuando se viene de una ficha.
    const main = document.querySelector<HTMLElement>(".main");
    if (main) main.scrollTop = 0;

    if (!activeEntry) {
      busyRef.current = false;
      markMore(false);
      setLoading(false);
      return;
    }

    const canSkip = activeEntry.catalog.extra.includes("skip");

    void (async () => {
      try {
        const collected: Preview[] = [];

        // Se llena la primera pantalla antes de soltar el centinela. Con
        // filtros locales puestos hacen falta más páginas para juntar el mismo
        // número de títulos visibles, así que el tope es más alto.
        for (let page = 0; page < MAX_INITIAL_PAGES; page += 1) {
          if (generation !== genRef.current) return;

          let result: Awaited<ReturnType<typeof fetchPage>>;
          try {
            result = await fetchPage(
              activeEntry.catalog,
              effectiveGenre,
              offsetRef.current,
              generation,
            );
          } catch (e) {
            if (generation !== genRef.current) return;
            // Si ya hay títulos, un fallo al pedir más no borra la pantalla:
            // se corta el automático y queda el botón de reintentar. Sin nada
            // cargado, el error sí es la vista.
            if (collected.length > 0) {
              failedRef.current = true;
              setMoreError(true);
              break;
            }
            throw e;
          }
          if (generation !== genRef.current) return;

          collected.push(...result.fresh);
          pagesRef.current += 1;

          const visible = applyFilters(collected, filtersRef.current).length;
          if (result.raw === 0 || !canSkip || visible >= INITIAL_TARGET) {
            if (result.raw === 0 || !canSkip) markMore(false);
            break;
          }
        }

        if (generation !== genRef.current) return;
        setPool(collected);
        setLoading(false);
      } catch (e) {
        if (generation !== genRef.current) return;
        setError(errorText(e));
        markMore(false);
        setLoading(false);
      } finally {
        if (generation === genRef.current) busyRef.current = false;
      }
    })();
    // `catalogKey` resume catálogo + filtro: con el objeto no hace falta depender
    // de `catalogs` entero.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogsLoaded, catalogKey, attempt, fetchPage, markMore]);

  const loadMore = useCallback(async () => {
    const active = activeRef.current;
    if (!active || busyRef.current || !moreRef.current || failedRef.current) return;

    if (pagesRef.current >= MAX_PAGES) {
      markMore(false);
      return;
    }
    if (!active.catalog.extra.includes("skip")) {
      markMore(false);
      return;
    }

    const generation = genRef.current;
    busyRef.current = true;
    setLoadingMore(true);

    try {
      const result = await fetchPage(
        active.catalog,
        active.genre,
        offsetRef.current,
        generation,
      );
      if (generation !== genRef.current) return;

      pagesRef.current += 1;
      setPageTick((n) => n + 1);

      if (result.raw < MIN_PAGE_ITEMS) {
        markMore(false);
        return;
      }

      if (result.added === 0) {
        emptyRef.current += 1;
        if (emptyRef.current >= MAX_EMPTY_PAGES) markMore(false);
      } else {
        emptyRef.current = 0;
      }
    } catch {
      // Un fallo a mitad de scroll no borra lo cargado: se corta el automático
      // y queda el botón para reintentar a mano.
      if (generation === genRef.current) {
        failedRef.current = true;
        setMoreError(true);
      }
    } finally {
      if (generation === genRef.current) {
        busyRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [fetchPage, markMore]);

  const retryMore = () => {
    failedRef.current = false;
    setMoreError(false);
    void loadMore();
  };

  // Centinela: se pide la siguiente página cuando entra en pantalla.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || loading) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "700px 0px" },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore, loading]);

  // Si el centinela sigue a la vista después de pintar (pantalla alta, primera
  // página corta o filtros que dejan pocos títulos), el observer solo no vuelve
  // a dispararse: se comprueba a mano.
  useEffect(() => {
    if (loading || !hasMore || moreError) return;
    const node = sentinelRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (rect.top <= window.innerHeight + 700) void loadMore();
  }, [items.length, pageTick, loading, hasMore, moreError, loadMore]);

  // El IntersectionObserver depende del pipeline de pintado: con la ventana
  // oculta o el compositor parado no llega. Este segundo camino mira la
  // posición real en cada scroll del contenedor y cubre ese hueco.
  useEffect(() => {
    if (loading || !hasMore || moreError) return;
    const main = document.querySelector<HTMLElement>(".main");
    if (!main) return;

    const check = () => {
      const node = sentinelRef.current;
      if (!node) return;
      if (node.getBoundingClientRect().top <= window.innerHeight + 700) void loadMore();
    };

    main.addEventListener("scroll", check, { passive: true });
    return () => main.removeEventListener("scroll", check);
  }, [loading, hasMore, moreError, loadMore]);

  // Vuelta desde una ficha: se repone la posición cuando ya hay altura.
  useEffect(() => {
    if (loading || restoreRef.current <= 0) return;
    const main = document.querySelector<HTMLElement>(".main");
    if (!main) {
      restoreRef.current = 0;
      return;
    }
    const max = main.scrollHeight - main.clientHeight;
    if (max >= restoreRef.current - 8) {
      main.scrollTop = restoreRef.current;
      restoreRef.current = 0;
    } else if (!hasMore) {
      restoreRef.current = 0;
    } else {
      void loadMore();
    }
  }, [items.length, loading, hasMore, loadMore]);

  useEffect(() => {
    const main = document.querySelector<HTMLElement>(".main");
    if (!main) return;

    const store = () => {
      try {
        sessionStorage.setItem(
          SCROLL_KEY,
          JSON.stringify({ hash: window.location.hash, top: main.scrollTop }),
        );
      } catch {
        // Sin almacenamiento no hay restauración: la vista sigue funcionando.
      }
    };

    let frame = 0;
    const save = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        store();
      });
    };
    // Antes de que un clic cambie el hash: si se guarda en el rAF del scroll,
    // la navegación ya ocurrió y se apunta la ficha, no la sección.
    const saveBeforeLeave = () => store();
    const saveOnKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") store();
    };

    main.addEventListener("scroll", save, { passive: true });
    document.addEventListener("pointerdown", saveBeforeLeave, true);
    document.addEventListener("keydown", saveOnKey, true);

    return () => {
      main.removeEventListener("scroll", save);
      document.removeEventListener("pointerdown", saveBeforeLeave, true);
      document.removeEventListener("keydown", saveOnKey, true);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  const localCount = localFilterCount(filters);
  const hasFilters =
    effectiveGenre !== null ||
    localCount > 0 ||
    (activeEntry !== null && activeEntry.id !== FEEDS[kind][0].id);

  const visibleItems = useMemo(() => applyFilters(items, filters), [items, filters]);
  const years = useMemo(() => availableYears(items), [items]);
  const previewCount = useCallback(
    (draft: FilterState) => applyFilters(items, draft).length,
    [items],
  );

  // «Porque viste…»: se calcula sobre la primera tanda, no sobre el catálogo
  // entero, para que la fila no cambie mientras el usuario hace scroll.
  const becauseRows = useMemo(() => {
    if (pool.length === 0) return [];
    const rowsLike = [{ key: `${type}-pool`, title: TITLES[kind], items: pool }];
    return buildRecommendations(rowsLike, continueRaw, watchRaw, {}, new Set(), dislikes).because;
  }, [pool, continueRaw, watchRaw, dislikes, type, kind]);

  const surprise = () => {
    const source = visibleItems.length > 0 ? visibleItems : items;
    if (source.length === 0) return;
    const pick = source[Math.floor(Math.random() * source.length)];
    navigate(`/title/${encodeURIComponent(pick.type)}/${encodeURIComponent(pick.id)}`);
  };

  const pickFeed = (entry: FeedEntry) => {
    if (entry.id === activeEntry?.id) return;

    const options = entry.catalog.genreOptions ?? [];
    const keeps = options.length > 0 && options.includes(genre ?? "");
    const nextGenre = keeps ? genre : null;
    const requiredDefault = entry.catalog.required.includes("genre")
      ? latestYear(options)
      : null;

    setFeedId(entry.id);
    setGenre(nextGenre);
    writeHash(kind, entry.id, nextGenre ?? requiredDefault);
  };

  const pickGenre = (value: string | null) => {
    const effective = value ?? (genreRequired ? latestYear(genreChoices) : null);
    setGenre(value);
    writeHash(kind, activeEntry?.id ?? feedId, effective);
  };

  const applyDraft = (draft: FilterState) => {
    setFilters({
      genre: null,
      from: draft.from,
      to: draft.to,
      minRating: draft.minRating,
      sort: draft.sort,
    });
    // El género lo resuelve el proveedor: cambia por el mismo camino que el chip.
    if (supportsGenre && draft.genre !== effectiveGenre) pickGenre(draft.genre);
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    const first = feedEntries[0];
    if (first && activeEntry?.id !== first.id) {
      setFeedId(first.id);
      setGenre(null);
      writeHash(kind, first.id, null);
      return;
    }
    pickGenre(null);
  };

  const activeGenreLabel =
    effectiveGenre === null
      ? null
      : isYearColumn
        ? effectiveGenre
        : genreLabel(effectiveGenre);

  const crossKind: Kind | null = kind === "anime" ? null : kind === "movies" ? "series" : "movies";
  const crossLabel = crossKind === "series" ? "series" : "películas";

  const emptyMessage = !activeEntry
    ? kind === "anime"
      ? "No hay catálogo de anime en tus fuentes. Se añade solo con la fuente Anime Kitsu; si la borraste, vuelve a añadirla en Ajustes."
      : "No hay catálogos de esta sección en tus fuentes. Añade Cinemeta en Ajustes."
    : hasFilters
      ? "Ningún título cumple los filtros de esta vista. Prueba otra categoría o quita alguno."
      : "Este catálogo no devolvió títulos.";

  const bannerItem = useMemo(() => {
    const source = pool.length > 0 ? pool : items;
    return source.find((item) => item.background) ?? source[0] ?? null;
  }, [pool, items]);

  const sourceNames = useMemo(() => {
    const names = new Set(catalogs.map((catalog) => catalog.addonName));
    return [...names].join(" · ");
  }, [catalogs]);

  return (
    <section className={hasFilters ? "browse is-compact" : "browse"}>
      <header className="browse-hero">
        <div
          className="browse-hero__media"
          style={bannerItem?.background ? { backgroundImage: `url(${bannerItem.background})` } : undefined}
          aria-hidden="true"
        />
        <div className="browse-hero__scrim" aria-hidden="true" />

        <div className="browse-hero__body">
          <p className="browse-hero__eyebrow">
            {activeGenreLabel ? `${TITLES[kind]} · ${activeGenreLabel}` : SUBTITLES[kind]}
          </p>
          <h1 className="browse-hero__title">{TITLES[kind]}</h1>
          <p className="browse-hero__meta">
            {!loading && items.length > 0 ? `${visibleItems.length} títulos` : "Cargando catálogo"}
            {sourceNames ? <span className="browse-hero__source">{sourceNames}</span> : null}
          </p>

          <div className="browse-hero__cta">
            <button type="button" className="btn btn--play" onClick={surprise}>
              <span aria-hidden="true">⤨</span> Sorpréndeme
            </button>
            <button
              type="button"
              className={localCount > 0 ? "btn btn--ghost is-on" : "btn btn--ghost"}
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(true)}
            >
              Filtros{localCount > 0 ? ` · ${localCount}` : ""}
            </button>
          </div>
        </div>

        <div className="browse-hero__compact">
          <h1 className="browse-hero__compact-title">
            {activeGenreLabel ? `${TITLES[kind]} · ${activeGenreLabel}` : TITLES[kind]}
          </h1>
          <div className="browse-hero__compact-actions">
            <span className="browse-hero__count" aria-live="polite">
              {!loading && items.length > 0 ? `${visibleItems.length} títulos` : ""}
            </span>
            <button
              type="button"
              className={localCount > 0 ? "chip chip--active" : "chip"}
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(true)}
            >
              Filtros{localCount > 0 ? ` · ${localCount}` : ""}
            </button>
            <button type="button" className="chip" onClick={surprise}>
              Sorpréndeme
            </button>
          </div>
        </div>
      </header>

      <div className="browse-controls">
        {feedEntries.length > 0 ? (
          <div className="grid__filters" role="group" aria-label="Vista">
            {feedEntries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={entry.id === activeEntry?.id ? "chip chip--active" : "chip"}
                aria-pressed={entry.id === activeEntry?.id}
                onClick={() => pickFeed(entry)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        ) : null}

        {supportsGenre ? (
          <div className="grid__filters" role="group" aria-label={isYearColumn ? "Año" : "Categoría"}>
            {!genreRequired ? (
              <button
                type="button"
                className={effectiveGenre === null ? "chip chip--active" : "chip"}
                aria-pressed={effectiveGenre === null}
                onClick={() => pickGenre(null)}
              >
                Todas
              </button>
            ) : null}
            {visibleChoices.map((value) => (
              <button
                key={value}
                type="button"
                className={value === effectiveGenre ? "chip chip--active" : "chip"}
                aria-pressed={value === effectiveGenre}
                onClick={() => pickGenre(value)}
              >
                {isYearColumn ? value : genreLabel(value)}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {hasFilters && crossKind && activeGenreLabel && !isYearColumn ? (
        <p className="browse-cross">
          ¿Buscas {crossLabel} de {activeGenreLabel}?{" "}
          <a href={`#/${crossKind}?genero=${encodeURIComponent(effectiveGenre ?? "")}`}>
            Ver {crossLabel}
          </a>
        </p>
      ) : null}

      {personal.length > 0 && !hasFilters ? (
        personal.map((section) => (
          <Row key={section.key} title={section.title} items={section.items} />
        ))
      ) : null}

      {becauseRows.length > 0 && !hasFilters && !loading ? (
        becauseRows.map((row) => (
          <Row key={row.key} title={row.title} items={row.items} />
        ))
      ) : null}

      {loading ? (
        <div className="grid" aria-busy="true" aria-label="Cargando títulos">
          {Array.from({ length: 12 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <ErrorState
          title="No se pudo cargar la sección"
          message={error}
          action={
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Reintentar
            </button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="Sin resultados"
          message={emptyMessage}
          action={
            hasFilters ? (
              <button type="button" className="btn btn--ghost" onClick={clearFilters}>
                Quitar filtros
              </button>
            ) : undefined
          }
        />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="Ningún título con estos filtros"
          message={emptyMessage}
          action={
            <button type="button" className="btn btn--ghost" onClick={clearFilters}>
              Quitar filtros
            </button>
          }
        />
      ) : (
        <>
          {personal.length > 0 && !hasFilters ? (
            <h2 className="browse-gridhead">Todo el catálogo</h2>
          ) : null}

          <div className="grid">
            {visibleItems.map((item) => (
              <Card key={`${item.type}-${item.id}`} item={item} />
            ))}
          </div>

          <div ref={sentinelRef} className="browse-sentinel" aria-hidden="true" />

          {moreError ? (
            <div className="browse-end">
              <button type="button" className="btn btn--primary" onClick={retryMore}>
                Reintentar
              </button>
            </div>
          ) : loadingMore ? (
            <div className="state">
              <div className="spinner" />
            </div>
          ) : !hasMore ? (
            <div className="state">
              <p className="state__text">
                No hay más títulos para este filtro ({visibleItems.length} en total).
              </p>
            </div>
          ) : (
            <div className="browse-end">
              <button type="button" className="btn btn--ghost" onClick={() => void loadMore()}>
                Cargar más
              </button>
            </div>
          )}
        </>
      )}

      <FilterPanel
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={{ ...filters, genre: effectiveGenre }}
        onApply={applyDraft}
        onClear={clearFilters}
        previewCount={previewCount}
        genreOptions={supportsGenre ? visibleChoices : []}
        genreLabel={(raw) => (isYearColumn ? raw : genreLabel(raw))}
        years={years}
      />
    </section>
  );
}
