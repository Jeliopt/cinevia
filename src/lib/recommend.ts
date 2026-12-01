import type { ContinueItem, Preview, Row, WatchItem } from "./types";

/**
 * Motor de recomendaciones de la app. Se queda donde estaba: cálculo en
 * cliente sobre las filas que ya están en pantalla, sin pedir red y sin estado.
 *
 * Lo que cambia aquí no es el motor sino su alcance: ahora devuelve una fila
 * agregada («Para ti») y hasta dos filas «Porque viste…» ancladas a títulos
 * concretos, todas con el mismo pozo de candidatos, el mismo descarte y los
 * mismos presupuestos de diversidad. Un título no puede salir dos veces.
 */

export type Recommendation = {
  key: string;
  title: string;
  items: Preview[];
  /** Título que justifica la fila; null si no hay una señal clara. */
  reason: string | null;
};

export type RecommendationSet = {
  forYou: Recommendation | null;
  because: Recommendation[];
};

const MIN_ITEMS = 4;
/** Pozo de la fila «Para ti»: la tarjeta enseña doce y el resto llega al final. */
const MAX_ITEMS = 18;
const MAX_BECAUSE_ITEMS = 10;
const MAX_BECAUSE_ROWS = 2;

/** Sin señal real no es una recomendación: es relleno. */
const MIN_SCORE = 0.5;

const keyOf = (type: string, id: string) => `${type}:${id}`;

/** "Breaking Bad — T1E3" -> "Breaking Bad". */
function cleanName(name: string): string {
  return name.split(" — ")[0].trim();
}

function ratingOf(item: Preview): number {
  const value = Number.parseFloat(item.imdbRating ?? "");
  return Number.isFinite(value) ? value : 0;
}

function yearOf(item: Preview): number {
  const match = /\d{4}/.exec(item.releaseInfo ?? "");
  return match ? Number(match[0]) : 0;
}

/** Primera palabra del título, sin subtítulo: la saga, a efectos de variedad. */
function franchiseOf(item: Preview): string {
  return item.name.split(/[:·—–-]/)[0].trim().toLowerCase();
}

type Source = {
  id: string;
  name: string;
  type: string;
  genres: string[];
  weight: number;
  fromContinue: boolean;
};

/**
 * Construye el perfil de gustos con lo que ya hay en pantalla. Las filas
 * aportan géneros sin pedir red; para lo que no aparezca en ellas se usa el
 * `metaGenres` que Home resuelve aparte.
 */
function buildSources(
  rows: Row[],
  continues: ContinueItem[],
  watch: WatchItem[],
  metaGenres: Record<string, string[]>,
): Source[] {
  const previews = new Map<string, Preview>();
  for (const row of rows) {
    for (const item of row.items) previews.set(keyOf(item.type, item.id), item);
  }

  const sources = new Map<string, Source>();
  const add = (id: string, name: string, type: string, weight: number, fromContinue: boolean) => {
    const preview = previews.get(keyOf(type, id));
    const genres =
      preview?.genres && preview.genres.length > 0 ? preview.genres : (metaGenres[id] ?? []);
    if (genres.length === 0) return;

    const current = sources.get(id);
    if (current) {
      current.weight += weight;
      current.fromContinue = current.fromContinue || fromContinue;
      return;
    }
    sources.set(id, { id, name, type, genres, weight, fromContinue });
  };

  // Lo que se está viendo pesa más que lo guardado: es la señal más reciente.
  for (const item of continues) add(item.mediaId, item.name, item.mediaType, 3, true);
  for (const item of watch) add(item.mediaId, item.name, item.mediaType, 1, false);
  return [...sources.values()];
}

type Score = { item: Preview; score: number; genreScore: number; typeScore: number };

function scoreCandidates(
  candidates: Preview[],
  genreWeights: Map<string, number>,
  typeWeights: Map<string, number>,
): Score[] {
  const scored: Score[] = [];
  for (const item of candidates) {
    const genreScore = (item.genres ?? []).reduce(
      (sum, genre) => sum + (genreWeights.get(genre) ?? 0),
      0,
    );
    const typeScore = (typeWeights.get(item.type) ?? 0) * 0.9;
    if (genreScore === 0 && typeScore === 0) continue;

    // Nota y año empujan poco a propósito: ordenan dentro de la señal, no la
    // sustituyen. Sin esta ponderación, la fila sería el top de IMDb.
    const score =
      genreScore * 2 + typeScore + ratingOf(item) * 0.6 + Math.max(0, yearOf(item) - 2000) * 0.01;
    if (score < MIN_SCORE) continue;
    scored.push({ item, score, genreScore, typeScore });
  }
  scored.sort((a, b) => b.score - a.score || ratingOf(b.item) - ratingOf(a.item));
  return scored;
}

/**
 * Elige títulos. `used` se comparte entre filas (un título no sale dos veces);
 * los presupuestos de variedad son de la fila: dos de la misma saga y cuatro
 * del mismo género primario como mucho. Sin esto, un perfil de drama devuelve
 * doce dramas seguidos.
 */
function pick(scored: Score[], limit: number, used: Set<string>): Preview[] {
  const picked: Preview[] = [];
  const byFranchise = new Map<string, number>();
  const byGenre = new Map<string, number>();
  const byType = new Map<string, number>();

  for (const { item } of scored) {
    if (picked.length >= limit) break;

    const key = keyOf(item.type, item.id);
    if (used.has(key)) continue;

    const franchise = franchiseOf(item);
    if ((byFranchise.get(franchise) ?? 0) >= 2) continue;

    const genre = item.genres?.[0] ?? "";
    if (genre && (byGenre.get(genre) ?? 0) >= 4) continue;

    // Techo por tipo: una fila personal no puede ser toda películas si el
    // perfil también tiene series.
    if ((byType.get(item.type) ?? 0) >= Math.max(3, Math.ceil(limit * 0.55))) continue;

    picked.push(item);
    used.add(key);
    byFranchise.set(franchise, (byFranchise.get(franchise) ?? 0) + 1);
    if (genre) byGenre.set(genre, (byGenre.get(genre) ?? 0) + 1);
    byType.set(item.type, (byType.get(item.type) ?? 0) + 1);
  }
  return picked;
}

/**
 * Calcula la portada personalizada. Devuelve `forYou: null` cuando no hay señal
 * suficiente, en vez de fingir personalización.
 */
export function buildRecommendations(
  rows: Row[],
  continues: ContinueItem[],
  watch: WatchItem[],
  metaGenres: Record<string, string[]>,
  excluded: Set<string> = new Set(),
  dislikes: Set<string> = new Set(),
): RecommendationSet {
  const empty: RecommendationSet = { forYou: null, because: [] };
  if (rows.length === 0) return empty;

  const sources = buildSources(rows, continues, watch, metaGenres);
  if (sources.length === 0) return empty;

  const genreWeights = new Map<string, number>();
  const typeWeights = new Map<string, number>();
  for (const source of sources) {
    typeWeights.set(source.type, (typeWeights.get(source.type) ?? 0) + source.weight);
    for (const genre of source.genres) {
      genreWeights.set(genre, (genreWeights.get(genre) ?? 0) + source.weight);
    }
  }

  const skip = new Set(excluded);
  for (const key of dislikes) skip.add(key);
  for (const item of continues) skip.add(keyOf(item.mediaType, item.mediaId));
  for (const item of watch) skip.add(keyOf(item.mediaType, item.mediaId));

  const candidates = new Map<string, Preview>();
  for (const row of rows) {
    for (const item of row.items) {
      const key = keyOf(item.type, item.id);
      if (skip.has(key) || candidates.has(key)) continue;
      candidates.set(key, item);
    }
  }

  const scored = scoreCandidates([...candidates.values()], genreWeights, typeWeights);
  if (scored.length === 0) return empty;

  const used = new Set(skip);

  const forYouItems = pick(scored, MAX_ITEMS, used);
  const forYou: Recommendation | null =
    forYouItems.length >= MIN_ITEMS
      ? {
          key: "for-you",
          items: forYouItems,
          reason: null,
          title: "Recomendaciones para ti",
        }
      : null;

  // «Porque viste…»: una fila por título fuerte del perfil, sin repetir lo que
  // ya salió arriba. Solo se pinta si junta suficientes títulos propios.
  const because: Recommendation[] = [];
  const rankedSources = [...sources].sort((a, b) => b.weight - a.weight);
  for (const source of rankedSources) {
    if (because.length >= MAX_BECAUSE_ROWS) break;

    const genres = new Set(source.genres);
    const affinity = scored.filter(({ item }) => (item.genres ?? []).some((g) => genres.has(g)));
    if (affinity.length === 0) continue;

    const items = pick(affinity, MAX_BECAUSE_ITEMS, used);
    if (items.length < MIN_ITEMS) {
      // No sirve: devolver los títulos al pozo para la siguiente fila.
      for (const item of items) used.delete(keyOf(item.type, item.id));
      continue;
    }

    const reason = cleanName(source.name);
    because.push({
      key: `because-${source.id}`,
      items,
      reason,
      title: source.fromContinue ? `Porque viste «${reason}»` : `Porque está en Mi lista: «${reason}»`,
    });
  }

  return { forYou, because };
}

/**
 * Solo las filas «Porque viste…». Se calculan después de las secciones de
 * catálogo, con lo ya colocado como exclusión: así la fila personal no repite
 * nada de lo que el usuario acaba de ver arriba.
 */
export function buildBecause(
  rows: Row[],
  continues: ContinueItem[],
  watch: WatchItem[],
  metaGenres: Record<string, string[]>,
  excluded: Set<string>,
  dislikes: Set<string> = new Set(),
): Recommendation[] {
  return buildRecommendations(rows, continues, watch, metaGenres, excluded, dislikes).because;
}

/**
 * Fila de recomendaciones sin historial.
 *
 * Una instalación nueva no tiene «Continuar viendo» ni Mi lista, y sin eso el
 * motor de gustos no puede afirmar nada. En vez de dejar la portada sin
 * recomendaciones, se ordena por consenso de catálogos —un título que aparece
 * en varias filas de la misma fuente es el que esa fuente está empujando— y se
 * desempata por nota y año. Es una recomendación de catálogo, no personalizada,
 * y por eso la fila solo se pinta cuando la personalizada no existe.
 */
export function buildStarter(
  rows: Row[],
  excluded: Set<string> = new Set(),
  dislikes: Set<string> = new Set(),
): Recommendation | null {
  const seen = new Map<string, { item: Preview; count: number }>();
  for (const row of rows) {
    for (const item of row.items) {
      const key = keyOf(item.type, item.id);
      const current = seen.get(key);
      if (current) current.count += 1;
      else seen.set(key, { item, count: 1 });
    }
  }

  const candidates: Score[] = [];
  for (const [key, entry] of seen) {
    if (excluded.has(key) || dislikes.has(key)) continue;
    candidates.push({
      item: entry.item,
      score: entry.count * 1.5 + ratingOf(entry.item) * 0.6,
      genreScore: 0,
      typeScore: 0,
    });
  }
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      ratingOf(b.item) - ratingOf(a.item) ||
      yearOf(b.item) - yearOf(a.item),
  );

  const items = pick(candidates, MAX_ITEMS, new Set(excluded));
  if (items.length < MIN_ITEMS) return null;
  return { key: "starter", title: "Recomendaciones para ti", items, reason: null };
}

/**
 * Fila única agregada. Se conserva la firma anterior para no romper llamadas
 * existentes; el cálculo es el mismo que `buildRecommendations().forYou`.
 */
export function recommend(
  rows: Row[],
  continues: ContinueItem[],
  watch: WatchItem[],
  metaGenres: Record<string, string[]>,
  excluded: Set<string> = new Set(),
): Recommendation | null {
  return buildRecommendations(rows, continues, watch, metaGenres, excluded).forYou;
}
