import type { CatalogRef, Row } from "./types";

/**
 * Alcance anime.
 *
 * La fuente de verdad es el manifiesto: un catálogo declarado `type: "anime"`
 * es anime y lo que devuelve se pinta tal cual. Cinemeta y compañía mezclan
 * anime con animación occidental y no lo distinguen, así que aquí no se
 * adivina por género: se pregunta a las fuentes de anime.
 *
 * Todo es puro: se puede probar sin IPC y sin React.
 */

export const ANIME_TYPE = "anime";

/** Prefijos de id que solo usan las fuentes de anime. */
const ANIME_ID_PREFIXES = ["kitsu:", "mal:", "anilist:", "anidb:"];

/** Catálogos de anime que se pueden pedir sin argumentos obligatorios. */
export function animeCatalogs(catalogs: CatalogRef[]): CatalogRef[] {
  return catalogs.filter(
    (catalog) => catalog.type === ANIME_TYPE && catalog.required.length === 0,
  );
}

/** Claves `type:id` de todo lo que aparece en las filas de anime. */
export function animeKeys(rows: Row[]): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const item of row.items) keys.add(`${item.type}:${item.id}`);
  }
  return keys;
}

/**
 * ¿Este título que guardó el motor (continuar viendo, Mi lista) es anime?
 *
 * Tres señales, de la más fuerte a la más débil: el tipo que declaró la fuente,
 * un id de un catálogo de anime y, si el título está en pantalla, su presencia
 * en las filas de anime ya cargadas.
 */
export function isAnimeMedia(mediaType: string, mediaId: string, keys: Set<string>): boolean {
  if (mediaType === ANIME_TYPE) return true;
  const lower = mediaId.toLowerCase();
  if (ANIME_ID_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  return keys.has(`${mediaType}:${mediaId}`);
}

/** Descarta lo que no es anime de una lista de títulos guardados. */
export function onlyAnime<T extends { mediaType: string; mediaId: string }>(
  items: T[],
  keys: Set<string>,
): T[] {
  return items.filter((item) => isAnimeMedia(item.mediaType, item.mediaId, keys));
}
