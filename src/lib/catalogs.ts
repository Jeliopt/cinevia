import type { Preview, Row as RowData } from "./types";

/**
 * Taxonomía de catálogos.
 *
 * El motor Rust ya dice de qué tipo es cada fila en la propia clave
 * (`"{addonId}-{mediaType}-{catalogId}"`, ver `home_rows` en commands.rs) y el
 * manifiesto dice qué catálogo es. Este módulo traduce eso a secciones de la
 * portada sin mirar títulos: nada de adivinar por el nombre del contenido.
 *
 * Todo es puro: se puede probar sin IPC y sin React.
 */

export type Kind = "movies" | "series" | "anime";

/** Papel del catálogo dentro del manifiesto. `other` = no reconocido. */
export type CatalogRole = "popular" | "top" | "new" | "airing" | "trending" | "other";

const KIND_BY_TYPE: Record<string, Kind> = {
  movie: "movies",
  series: "series",
  anime: "anime",
};

export function kindOfType(type: string): Kind | null {
  return KIND_BY_TYPE[type] ?? null;
}

export type RowInfo = {
  row: RowData;
  addonId: string;
  mediaType: string;
  catalogId: string;
  role: CatalogRole;
  kind: Kind | null;
};

/**
 * Clave del motor: `"{addonId}-{mediaType}-{catalogId}"`. El id del catálogo
 * puede llevar guiones (`kitsu-anime-trending`), así que solo se cortan los dos
 * primeros segmentos.
 */
export function parseRowKey(
  key: string,
): { addonId: string; mediaType: string; catalogId: string } | null {
  const match = /^(\d+)-([^-]+)-(.+)$/.exec(key);
  if (!match) return null;
  return { addonId: match[1], mediaType: match[2], catalogId: match[3] };
}

/**
 * Orden de las reglas importa: `top` a secas es el catálogo de populares de
 * Cinemeta, no el de mejor valoradas (ese es `imdbRating`).
 */
export function catalogRole(catalogId: string, catalogName: string): CatalogRole {
  const haystack = `${catalogId} ${catalogName}`.toLowerCase();
  if (/airing|emiti|en emisi/.test(haystack)) return "airing";
  if (/imdb|rating|valorad|featured|best|critic|premiad/.test(haystack)) return "top";
  if (/year|latest|nuev|estreno|recent|new|premier/.test(haystack)) return "new";
  if (/trend|tendenc|hot|semana/.test(haystack)) return "trending";
  if (/popular|popul|top|visto|mas vist/.test(haystack)) return "popular";
  return "other";
}

export function describeRows(rows: RowData[]): RowInfo[] {
  const out: RowInfo[] = [];
  for (const row of rows) {
    const parsed = parseRowKey(row.key);
    if (!parsed) continue;
    out.push({
      row,
      addonId: parsed.addonId,
      mediaType: parsed.mediaType,
      catalogId: parsed.catalogId,
      role: catalogRole(parsed.catalogId, row.title),
      kind: kindOfType(parsed.mediaType),
    });
  }
  return out;
}

export const itemKey = (item: Preview): string => `${item.type}:${item.id}`;

/** Deduplica conservando el orden de llegada. */
export function dedupe(items: Preview[]): Preview[] {
  const seen = new Set<string>();
  const out: Preview[] = [];
  for (const item of items) {
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export type Section = {
  key: string;
  title: string;
  items: Preview[];
};

/** Una sección por debajo de esto es relleno: mejor no pintarla. */
const MIN_SECTION_ITEMS = 6;

type Recipe = {
  key: string;
  title: string;
  /** Filtro sobre las filas del motor. */
  accept: (info: RowInfo) => boolean;
  limit: number;
};

/**
 * Recetas en el orden de la portada. Cada una consume títulos del pozo común:
 * lo que ya salió arriba no vuelve a salir abajo.
 */
const RECIPES: Recipe[] = [
  {
    key: "popular-movies",
    title: "Películas populares",
    accept: (info) =>
      info.kind === "movies" && (info.role === "popular" || info.role === "top"),
    limit: 20,
  },
  {
    key: "popular-series",
    title: "Series populares",
    accept: (info) =>
      info.kind === "series" && (info.role === "popular" || info.role === "top"),
    limit: 20,
  },
  {
    key: "popular-anime",
    title: "Anime popular",
    accept: (info) =>
      info.kind === "anime" &&
      (info.role === "popular" || info.role === "trending" || info.role === "top"),
    limit: 20,
  },
  {
    key: "trending",
    title: "Tendencias",
    accept: (info) => info.role === "trending",
    limit: 20,
  },
  {
    key: "new",
    title: "Estrenos recientes",
    accept: (info) => info.role === "new",
    limit: 20,
  },
  {
    key: "airing",
    title: "En emisión",
    accept: (info) => info.role === "airing",
    limit: 20,
  },
];

/** Nota mínima para llamar "joya" a algo: por debajo es una lista más. */
const GEM_RATING = 7.3;
const GEM_LIMIT = 18;
const GEM_MIN = 6;

function ratingOf(item: Preview): number {
  const value = Number.parseFloat(item.imdbRating ?? "");
  return Number.isFinite(value) ? value : 0;
}

function yearOf(item: Preview): number {
  const match = /\d{4}/.exec(item.releaseInfo ?? "");
  return match ? Number(match[0]) : 0;
}

export type HomeComposition = {
  sections: Section[];
  /** Filas del manifiesto que ninguna receta reconoció: se pintan tal cual. */
  leftovers: Section[];
  /** Títulos que ya están colocados en alguna sección. */
  used: Set<string>;
};

/**
 * Compone las secciones de catálogo. `exclude` llega con lo que ya se pinta
 * arriba (hero, continuar viendo, recomendaciones) para que ninguna sección lo
 * repita.
 */
export function composeHome(rows: RowData[], exclude: Set<string>): HomeComposition {
  const described = describeRows(rows);
  const used = new Set(exclude);
  const sections: Section[] = [];

  // Pozo común por receta: se recorren todas las filas que encajan y se
  // deduplica, así dos addons con el mismo catálogo no duplican la fila.
  for (const recipe of RECIPES) {
    const pool: Preview[] = [];
    for (const info of described) {
      if (!recipe.accept(info)) continue;
      pool.push(...info.row.items);
    }
    const items: Preview[] = [];
    for (const item of dedupe(pool)) {
      const key = itemKey(item);
      if (used.has(key)) continue;
      used.add(key);
      items.push(item);
      if (items.length >= recipe.limit) break;
    }
    if (items.length >= MIN_SECTION_ITEMS) {
      sections.push({ key: recipe.key, title: recipe.title, items });
    } else {
      // No se pinta: devolver los títulos al pozo evita que un catálogo corto
      // se coma contenido que sí puede aparecer en otra sección.
      for (const item of items) used.delete(itemKey(item));
    }
  }

  // Lo que ninguna receta entendió se enseña con el nombre que le dio el addon.
  const leftovers: Section[] = described
    .filter((info) => info.role === "other" && info.row.items.length > 0)
    .map((info) => ({
      key: `raw-${info.row.key}`,
      title: info.row.title,
      items: info.row.items,
    }));

  return { sections, leftovers, used };
}

/**
 * Joyas ocultas: bien valoradas fuera de las listas populares.
 *
 * Primero las que no han salido en ninguna fila. Si el catálogo es corto y no
 * llegan al mínimo, se completa con las mejor valoradas que ya salieron: una
 * fila de tres títulos no es una sección, es un hueco.
 */
export function composeGems(rows: RowData[], exclude: Set<string>): Preview[] {
  const pool = dedupe(rows.flatMap((row) => row.items)).filter(
    (item) => ratingOf(item) >= GEM_RATING,
  );
  const byRating = (a: Preview, b: Preview) =>
    ratingOf(b) - ratingOf(a) || yearOf(b) - yearOf(a);

  const fresh = pool.filter((item) => !exclude.has(itemKey(item))).sort(byRating);
  if (fresh.length >= GEM_MIN) return fresh.slice(0, GEM_LIMIT);

  const extra = pool
    .filter((item) => exclude.has(itemKey(item)))
    .sort(byRating)
    .slice(0, GEM_MIN - fresh.length);

  const items = [...fresh, ...extra];
  return items.length >= GEM_MIN ? items.slice(0, GEM_LIMIT) : [];
}

/**
 * Sección a la que apunta "Ver todo" según el tipo dominante de la fila.
 *
 * Solo Anime tiene página propia: películas y series viven en Inicio, así que
 * sus filas no llevan enlace en vez de mandar a una sección que ya no existe.
 */
export function moreFor(items: Preview[]): string | null {
  const kind = items[0] ? kindOfType(items[0].type) : null;
  return kind === "anime" ? "/anime" : null;
}
