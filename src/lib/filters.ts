import type { Preview } from "./types";

/**
 * Filtros del catálogo. Trabajan sobre `Preview`, que es lo que el addon manda
 * de verdad: nota, año, géneros y tipo. No hay campo de idioma en el contrato
 * (`Preview` en models.rs), así que no se ofrece un filtro que no se pueda
 * cumplir.
 *
 * `genre` y `year` los aplica el proveedor cuando su catálogo lo permite; el
 * resto se aplica aquí sobre lo ya cargado. La UI dice cuántos títulos hay.
 */

export type SortKey = "relevance" | "rating" | "year" | "title";

export type FilterState = {
  /** Género pedido al proveedor (`null` = todos). */
  genre: string | null;
  /** Rango local sobre `releaseInfo`. */
  from: number | null;
  to: number | null;
  minRating: number;
  sort: SortKey;
};

export const EMPTY_FILTERS: FilterState = {
  genre: null,
  from: null,
  to: null,
  minRating: 0,
  sort: "relevance",
};

export const SORT_LABELS: Record<SortKey, string> = {
  relevance: "Recomendado",
  rating: "Mejor valoradas",
  year: "Más recientes",
  title: "Título A–Z",
};

export function ratingOf(item: Preview): number {
  const value = Number.parseFloat(item.imdbRating ?? "");
  return Number.isFinite(value) ? value : 0;
}

export function yearOf(item: Preview): number {
  const match = /\d{4}/.exec(item.releaseInfo ?? "");
  return match ? Number(match[0]) : 0;
}

/** Cuántos filtros locales están puestos (el género del proveedor va aparte). */
export function localFilterCount(filters: FilterState): number {
  let count = 0;
  if (filters.from !== null || filters.to !== null) count += 1;
  if (filters.minRating > 0) count += 1;
  if (filters.sort !== "relevance") count += 1;
  return count;
}

export function isFilterActive(filters: FilterState): boolean {
  return filters.genre !== null || localFilterCount(filters) > 0;
}

/**
 * Aplica rango de año, nota mínima y orden. Un título sin año no se descarta
 * por rango (el addon no lo sabe), pero sí por nota si se pide una mínima.
 */
export function applyFilters(items: Preview[], filters: FilterState): Preview[] {
  const filtered = items.filter((item) => {
    if (filters.minRating > 0 && ratingOf(item) < filters.minRating) return false;
    if (filters.from !== null || filters.to !== null) {
      const year = yearOf(item);
      if (year > 0) {
        if (filters.from !== null && year < filters.from) return false;
        if (filters.to !== null && year > filters.to) return false;
      }
    }
    return true;
  });

  if (filters.sort === "relevance") return filtered;

  const sorted = [...filtered];
  if (filters.sort === "rating") {
    sorted.sort((a, b) => ratingOf(b) - ratingOf(a) || yearOf(b) - yearOf(a));
  } else if (filters.sort === "year") {
    sorted.sort((a, b) => yearOf(b) - yearOf(a) || ratingOf(b) - ratingOf(a));
  } else {
    sorted.sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
  }
  return sorted;
}

/** Años presentes en lo cargado, de reciente a antiguo. */
export function availableYears(items: Preview[]): number[] {
  const years = new Set<number>();
  for (const item of items) {
    const year = yearOf(item);
    if (year > 1900) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

/** Rango de notas que el usuario puede pedir sin quedarse sin resultados. */
export const RATING_STEPS = [0, 6, 7, 7.5, 8, 8.5] as const;

export function ratingLabel(value: number): string {
  return value === 0 ? "Cualquiera" : `${value.toFixed(1)}+`;
}
