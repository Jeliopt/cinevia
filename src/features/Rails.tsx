import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, errorText } from "../lib/api";
import type { ContinueItem, Preview, Row as RowData, WatchItem } from "../lib/types";
import { buildBecause, buildRecommendations, buildStarter } from "../lib/recommend";
import { composeGems, composeHome, moreFor, type Section } from "../lib/catalogs";
import { animeKeys, onlyAnime } from "../lib/anime";
import { dislikeKey, dismissTitle, restoreTitle, useDislikes } from "../lib/preferences";
import { Hero } from "../components/Hero";
import { Row } from "../components/Row";
import { ErrorState, RowSkeleton } from "../components/States";

/** Primera tanda de recomendaciones visible; el resto llega al llegar al final. */
const RECOMMEND_PAGE = 12;
const DISMISS_NOTE_MS = 9000;

type Phase = "loading" | "setup" | "ready" | "error";

/** Lo que devuelve el cargador de cada portada. */
export type RailsSource = {
  /** Filas ya resueltas para este alcance. */
  rows: RowData[];
  /** false = ninguna fuente puede pintar este alcance y se enseña `setup`. */
  hasSource: boolean;
};

export type RailsScope = "all" | "anime";

type Props = {
  scope: RailsScope;
  loadRows: () => Promise<RailsSource>;
  /** Pantalla de alta de fuentes; recibe el recargador para usarlo al añadir. */
  setup: (reload: () => void) => ReactNode;
  /** Texto del estado «hay fuentes pero no devolvieron filas». */
  noRows: { title: string; message: string };
};

/** Las filas propias del motor se pintan con el mismo `Preview` que las del addon. */
function continueToPreview(item: ContinueItem): Preview {
  const ratio =
    item.duration > 0 ? Math.min(100, Math.max(0, (item.position / item.duration) * 100)) : undefined;
  return {
    id: item.mediaId,
    type: item.mediaType,
    name: item.name,
    poster: item.poster,
    background: item.backdrop,
    progress: ratio,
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
 * Portada de la app: hero, «Continuar viendo», recomendaciones, secciones de
 * catálogo, «Porque viste…» y joyas ocultas.
 *
 * El alcance decide qué entra: `all` pinta lo que devuelva el motor y `anime`
 * filtra filas, progreso y lista a lo que la fuente declare como anime. Todo lo
 * demás —el orden, el descarte, el cálculo— es el mismo en las dos portadas.
 */
export function Rails({ scope, loadRows, setup, noRows }: Props) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [rows, setRows] = useState<RowData[]>([]);
  const [rawContinue, setRawContinue] = useState<ContinueItem[]>([]);
  const [rawWatch, setRawWatch] = useState<WatchItem[]>([]);
  const [error, setError] = useState("");
  const [metaGenres, setMetaGenres] = useState<Record<string, string[]>>({});
  const [recVisible, setRecVisible] = useState(RECOMMEND_PAGE);
  const [dismissed, setDismissed] = useState<{ key: string; name: string } | null>(null);
  const metaRequested = useRef<Set<string>>(new Set());
  const dismissTimer = useRef<number | null>(null);
  const dislikes = useDislikes();

  const load = useCallback(async () => {
    setPhase("loading");
    setError("");
    try {
      // Las filas del alcance y las del motor salen a la vez: si el progreso o
      // la lista fallan, la portada sigue pintando los catálogos.
      const [source, cont, watch] = await Promise.all([
        loadRows(),
        api.listContinue().catch(() => [] as ContinueItem[]),
        api.listWatchlist().catch(() => [] as WatchItem[]),
      ]);
      setRawContinue(cont);
      setRawWatch(watch);
      if (!source.hasSource) {
        setRows([]);
        setPhase("setup");
        return;
      }
      setRows(source.rows);
      setPhase("ready");
    } catch (e) {
      setError(errorText(e));
      setPhase("error");
    }
  }, [loadRows]);

  useEffect(() => {
    void load();
  }, [load]);

  // En Android las fuentes de fábrica se instalan en segundo plano para no
  // bloquear la apertura. Cuando terminan, este evento repinta la portada sin
  // que el usuario vea el asistente de "añade una fuente".
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;

    void listen("cinevia:sources", () => {
      if (alive) void load();
    })
      .then((stop) => {
        if (alive) unlisten = stop;
        else stop();
      })
      .catch(() => {
        // En modo navegador no hay evento: la carga inicial ya se hizo.
      });

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [load]);

  // Progreso y lista llegan de todo el catálogo: en la portada de anime solo
  // cuenta lo que es anime, o la fila personal recomendaría series occidentales.
  const pool = useMemo(() => animeKeys(rows), [rows]);
  const continueItems = useMemo(
    () => (scope === "anime" ? onlyAnime(rawContinue, pool) : rawContinue),
    [scope, rawContinue, pool],
  );
  const watchItems = useMemo(
    () => (scope === "anime" ? onlyAnime(rawWatch, pool) : rawWatch),
    [scope, rawWatch, pool],
  );

  // Un título que no esté en las filas necesita sus géneros para recomendar:
  // se piden como máximo cuatro metas y se cachean por id.
  useEffect(() => {
    if (rows.length === 0) return;

    const already = new Set<string>();
    for (const row of rows) {
      for (const item of row.items) {
        if (item.genres && item.genres.length > 0) already.add(item.id);
      }
    }

    const wanted: { id: string; mediaType: string }[] = [];
    for (const item of [...continueItems, ...watchItems]) {
      if (already.has(item.mediaId) || metaRequested.current.has(item.mediaId)) continue;
      wanted.push({ id: item.mediaId, mediaType: item.mediaType });
      metaRequested.current.add(item.mediaId);
      if (wanted.length >= 4) break;
    }
    if (wanted.length === 0) return;

    let cancelled = false;
    void Promise.all(
      wanted.map(({ id, mediaType }) =>
        api
          .getMeta({ mediaType, id })
          .then((meta) => [id, meta.genres ?? []] as const)
          .catch(() => null),
      ),
    ).then((results) => {
      if (cancelled) return;
      setMetaGenres((current) => {
        const next = { ...current };
        for (const result of results) {
          if (result && result[1].length > 0) next[result[0]] = result[1];
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [rows, continueItems, watchItems]);

  // El hero no vive solo del primer catálogo: se mezclan las tres primeras
  // filas para que no sea siempre la misma portada.
  const heroItems = useMemo(() => {
    const picked: Preview[] = [];
    const seen = new Set<string>();
    for (const row of rows.slice(0, 3)) {
      for (const item of row.items) {
        if (!item.background) continue;
        const key = `${item.type}:${item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        picked.push(item);
        if (picked.length >= 5) return picked;
      }
    }
    if (picked.length > 0) return picked;

    const fallback: Preview[] = [];
    const seenFallback = new Set<string>();
    for (const row of rows) {
      for (const item of row.items) {
        const key = `${item.type}:${item.id}`;
        if (seenFallback.has(key)) continue;
        seenFallback.add(key);
        fallback.push(item);
        if (fallback.length >= 5) return fallback;
      }
    }
    return fallback;
  }, [rows]);

  const continueRow = useMemo(() => continueItems.map(continueToPreview), [continueItems]);
  const watchRow = useMemo(() => watchItems.map(watchToPreview), [watchItems]);

  const recommendations = useMemo(() => {
    const heroKeys = new Set(heroItems.map((item) => `${item.type}:${item.id}`));
    return buildRecommendations(rows, continueItems, watchItems, metaGenres, heroKeys, dislikes);
  }, [rows, continueItems, watchItems, metaGenres, heroItems, dislikes]);

  /**
   * Orden de la portada. Primero lo personal (continuar, para ti), después el
   * catálogo curado y al final «Porque viste…», calculado sobre lo que ya está
   * colocado. Ninguna fila repite un título de otra.
   */
  const forYou = useMemo(() => {
    if (recommendations.forYou) return recommendations.forYou;
    // Sin historial la fila se calcula con lo que la fuente está empujando.
    const exclude = new Set<string>();
    for (const item of heroItems) exclude.add(`${item.type}:${item.id}`);
    for (const item of continueRow) exclude.add(`${item.type}:${item.id}`);
    return buildStarter(rows, exclude, dislikes);
  }, [recommendations, rows, heroItems, continueRow, dislikes]);

  const composition = useMemo(() => {
    const exclude = new Set<string>();
    for (const item of heroItems) exclude.add(`${item.type}:${item.id}`);
    for (const item of continueRow) exclude.add(`${item.type}:${item.id}`);
    for (const item of forYou?.items ?? []) {
      exclude.add(`${item.type}:${item.id}`);
    }
    return composeHome(rows, exclude);
  }, [rows, heroItems, continueRow, forYou]);

  const becauseRows = useMemo(
    () => buildBecause(rows, continueItems, watchItems, metaGenres, composition.used, dislikes),
    [rows, continueItems, watchItems, metaGenres, composition, dislikes],
  );

  const gems = useMemo(() => {
    const exclude = new Set(composition.used);
    for (const row of becauseRows) {
      for (const item of row.items) exclude.add(`${item.type}:${item.id}`);
    }
    return composeGems(rows, exclude);
  }, [rows, composition, becauseRows]);

  const clearDismissTimer = () => {
    if (dismissTimer.current !== null) {
      window.clearTimeout(dismissTimer.current);
      dismissTimer.current = null;
    }
  };

  const dismiss = useCallback((item: Preview) => {
    const key = dislikeKey(item.type, item.id);
    dismissTitle(key);
    setDismissed({ key, name: item.name });
    clearDismissTimer();
    dismissTimer.current = window.setTimeout(() => setDismissed(null), DISMISS_NOTE_MS);
  }, []);

  const undoDismiss = useCallback(() => {
    if (!dismissed) return;
    restoreTitle(dismissed.key);
    setDismissed(null);
    clearDismissTimer();
  }, [dismissed]);

  useEffect(() => clearDismissTimer, []);

  // Al cambiar la lista de descartes la fila se recalcula; el contador de
  // visibles vuelve al principio para no dejar huecos.
  useEffect(() => {
    setRecVisible(RECOMMEND_PAGE);
  }, [dislikes]);

  if (phase === "loading") {
    return (
      <div className="home home--loading" aria-busy="true">
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>
    );
  }

  if (phase === "error") {
    return (
      <ErrorState
        title="No se pudieron cargar los catálogos"
        message={error}
        action={
          <button type="button" className="btn btn--primary" onClick={() => void load()}>
            Reintentar
          </button>
        }
      />
    );
  }

  if (phase === "setup") {
    return <>{setup(load)}</>;
  }

  if (rows.length === 0 && continueRow.length === 0 && watchRow.length === 0) {
    return (
      <ErrorState
        title={noRows.title}
        message={noRows.message}
        action={
          <button type="button" className="btn btn--primary" onClick={() => void load()}>
            Volver a intentar
          </button>
        }
      />
    );
  }

  const visibleForYou = forYou ? forYou.items.slice(0, recVisible) : [];

  const renderSection = (section: Section) => (
    <Row
      key={section.key}
      title={section.title}
      items={section.items}
      // Dentro de Anime el enlace apuntaría a la propia página: no se pinta.
      moreTo={scope === "anime" ? undefined : (moreFor(section.items) ?? undefined)}
    />
  );

  return (
    <div className="rails">
      <Hero items={heroItems} />

      {dismissed ? (
        <div className="dismiss-note" role="status">
          <span>
            Ocultaste <strong>{dismissed.name}</strong> de tus recomendaciones.
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={undoDismiss}>
            Deshacer
          </button>
        </div>
      ) : null}

      {continueRow.length > 0 ? (
        <Row title="Continuar viendo" items={continueRow} moreTo="/watchlist" />
      ) : null}

      {forYou ? (
        <Row
          title={forYou.title}
          items={visibleForYou}
          hasMore={recVisible < forYou.items.length}
          onLoadMore={() => setRecVisible((current) => current + RECOMMEND_PAGE)}
          onNotInterested={dismiss}
        />
      ) : null}

      {composition.sections.map(renderSection)}

      {becauseRows.map((row) => (
        <Row
          key={row.key}
          title={row.title}
          items={row.items}
          onNotInterested={dismiss}
        />
      ))}

      {gems.length > 0 ? (
        <Row title="Joyas ocultas" items={gems} onNotInterested={dismiss} />
      ) : null}

      {watchRow.length > 0 ? (
        <Row title="Mi lista" items={watchRow} moreTo="/watchlist" />
      ) : null}

      {composition.leftovers.map(renderSection)}
    </div>
  );
}
