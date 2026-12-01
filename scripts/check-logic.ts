/**
 * Comprobaciones de la lógica pura de Cinevia: taxonomía de catálogos,
 * filtros y motor de recomendaciones. No toca React, ni IPC, ni el DOM.
 *
 *   node scripts/check-logic.ts
 *
 * Sale con código 1 en el primer fallo. Sirve como red de seguridad de las
 * funciones que deciden qué se enseña y en qué orden.
 */

import { catalogRole, composeHome, dedupe, itemKey, parseRowKey } from "../src/lib/catalogs.ts";
import { applyFilters, EMPTY_FILTERS, availableYears, localFilterCount } from "../src/lib/filters.ts";
import { buildRecommendations } from "../src/lib/recommend.ts";
import type { Preview, Row } from "../src/lib/types.ts";

let failures = 0;

function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`  ok   ${name}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

function preview(id: string, type: string, name: string, extra: Partial<Preview> = {}): Preview {
  return { id, type, name, ...extra };
}

function row(key: string, title: string, items: Preview[]): Row {
  return { key, title, items };
}

// --------------------------------------------------------------- taxonomía

console.log("taxonomía");
{
  const parsed = parseRowKey("3-kitsu-anime-trending");
  check("clave con guiones en el id", parsed?.mediaType === "kitsu" && parsed?.catalogId === "anime-trending");
}
check("clave de Cinemeta", parseRowKey("1-movie-top")?.catalogId === "top");
check("clave inválida", parseRowKey("basura") === null);
check("top es popular", catalogRole("top", "Popular") === "popular");
check("imdbRating es top", catalogRole("imdbRating", "Featured") === "top");
check("year es nuevo", catalogRole("year", "New") === "new");
check("airing", catalogRole("kitsu-anime-airing", "Top Airing") === "airing");
check("trending", catalogRole("kitsu-anime-trending", "Trending") === "trending");
check("desconocido", catalogRole("misc", "Sin pistas") === "other");

// ------------------------------------------------------------------ dedupe

console.log("dedupe");
{
  const items = [
    preview("a", "movie", "A"),
    preview("a", "movie", "A"),
    preview("b", "series", "B"),
  ];
  check("quita repetidos y conserva orden", dedupe(items).length === 2);
  check("clave estable", itemKey(items[0]) === "movie:a");
}

// --------------------------------------------------------------- composición

console.log("composición de la portada");
{
  const movies = Array.from({ length: 20 }, (_, i) =>
    preview(`m${i}`, "movie", `Peli ${i}`, { imdbRating: "7.8", releaseInfo: "2020" }),
  );
  const series = Array.from({ length: 20 }, (_, i) =>
    preview(`s${i}`, "series", `Serie ${i}`, { imdbRating: "7.9", releaseInfo: "2021" }),
  );
  const rows = [
    row("1-movie-top", "Popular", movies.slice(0, 10)),
    row("1-movie-imdbRating", "Featured", movies.slice(10)),
    row("1-series-top", "Popular", series.slice(0, 10)),
    row("1-series-year", "New", series.slice(10)),
  ];
  const composed = composeHome(rows, new Set());

  check(
    "orden: películas, series, estrenos",
    composed.sections.map((s) => s.key).join(",") === "popular-movies,popular-series,new",
    composed.sections.map((s) => s.key).join(","),
  );

  const all = composed.sections.flatMap((s) => s.items).map(itemKey);
  check("ningún título repetido entre secciones", new Set(all).size === all.length);

  const used = composeHome(rows, new Set([itemKey(movies[0])]));
  check(
    "respeta la exclusión de arriba",
    !used.sections.some((s) => s.items.some((item) => item.id === movies[0].id)),
  );

  const thin = composeHome([row("1-movie-top", "Popular", movies.slice(0, 3))], new Set());
  check("sección corta no se pinta", thin.sections.length === 0);

  const leftover = composeHome([row("1-movie-misc", "Catálogo raro", movies)], new Set());
  check("fila desconocida va a leftovers", leftover.leftovers.length === 1);
}

// ------------------------------------------------------------------ filtros

console.log("filtros");
{
  const items = [
    preview("a", "movie", "Zeta", { imdbRating: "8.4", releaseInfo: "2021" }),
    preview("b", "movie", "Alfa", { imdbRating: "6.1", releaseInfo: "1999" }),
    preview("c", "movie", "Beta", { imdbRating: "7.5", releaseInfo: "2015" }),
  ];

  check("sin filtros devuelve todo", applyFilters(items, EMPTY_FILTERS).length === 3);
  check(
    "nota mínima",
    applyFilters(items, { ...EMPTY_FILTERS, minRating: 7.5 }).map((i) => i.id).join(",") === "a,c",
  );
  check(
    "rango de años",
    applyFilters(items, { ...EMPTY_FILTERS, from: 2000, to: 2022 }).map((i) => i.id).join(",") === "a,c",
  );
  check(
    "orden por nota",
    applyFilters(items, { ...EMPTY_FILTERS, sort: "rating" }).map((i) => i.id).join(",") === "a,c,b",
  );
  check(
    "orden alfabético",
    applyFilters(items, { ...EMPTY_FILTERS, sort: "title" }).map((i) => i.id).join(",") === "b,c,a",
  );
  check("años disponibles", availableYears(items).join(",") === "2021,2015,1999");
  check("contador de filtros", localFilterCount({ ...EMPTY_FILTERS, minRating: 7 }) === 1);
}

// ------------------------------------------------------------ recomendaciones

console.log("recomendaciones");
{
  const pool = Array.from({ length: 40 }, (_, i) =>
    preview(`x${i}`, i % 3 === 0 ? "series" : "movie", `Título ${i}`, {
      genres: [["Drama", "Acción", "Comedia", "Terror"][i % 4]],
      imdbRating: String(6 + (i % 4) * 0.7),
      releaseInfo: String(2000 + (i % 20)),
    }),
  );
  const rows = [row("1-movie-top", "Popular", pool)];
  const continues = [
    {
      mediaId: "x1",
      mediaType: "movie",
      name: "Título 1",
      position: 10,
      duration: 100,
    },
  ];
  const watch = [
    { mediaId: "x4", mediaType: "movie", name: "Título 4", addedAt: 1 },
  ];

  const recs = buildRecommendations(rows, continues, watch, {}, new Set(), new Set());
  check("hay fila para ti", recs.forYou !== null);
  check("la fila respeta el máximo", (recs.forYou?.items.length ?? 0) <= 18);

  const seen = new Set<string>();
  let repeated = false;
  for (const item of [...(recs.forYou?.items ?? []), ...recs.because.flatMap((r) => r.items)]) {
    const key = itemKey(item);
    if (seen.has(key)) repeated = true;
    seen.add(key);
  }
  check("sin repetidos entre filas personales", !repeated);

  const blocked = buildRecommendations(rows, continues, watch, {}, new Set(["movie:x1"]), new Set());
  check(
    "excluye lo que ya está arriba",
    !(blocked.forYou?.items ?? []).some((item) => item.id === "x1"),
  );

  const disliked = buildRecommendations(
    rows,
    continues,
    watch,
    {},
    new Set(),
    new Set(["movie:x7"]),
  );
  check(
    "excluye los descartes",
    !(disliked.forYou?.items ?? []).some((item) => item.id === "x7"),
  );

  const empty = buildRecommendations([], continues, watch, {}, new Set(), new Set());
  check("sin filas no inventa nada", empty.forYou === null && empty.because.length === 0);

  const signalFree = buildRecommendations(
    [row("1-movie-top", "Popular", [preview("z", "movie", "Sin género")])],
    [],
    [],
    {},
    new Set(),
    new Set(),
  );
  check("sin señal no hay fila", signalFree.forYou === null);
}

console.log("");
if (failures > 0) {
  console.log(`${failures} comprobación(es) fallida(s)`);
  process.exit(1);
}
console.log("todo correcto");
