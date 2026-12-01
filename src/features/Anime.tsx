import { api } from "../lib/api";
import type { CatalogRef, Row as RowData } from "../lib/types";
import { animeCatalogs } from "../lib/anime";
import { AddSourceForm } from "../components/AddSourceForm";
import { Rails, type RailsSource } from "./Rails";

/** Fuente de anime del protocolo de Stremio: catálogos de kitsu. */
const KITSU_URL = "https://anime-kitsu.strem.fun/manifest.json";

/** Cada catálogo es una petición: la portada de anime no pide más de ocho. */
const MAX_CATALOGS = 8;

/**
 * Pide los catálogos de anime y los convierte en filas con la misma clave que
 * usa el motor (`"{addonId}-{mediaType}-{catalogId}"`), para que las secciones
 * y los roles se calculen igual que en Inicio.
 */
async function fetchAnimeRows(catalogs: CatalogRef[]): Promise<RowData[]> {
  const settled = await Promise.allSettled(
    catalogs.map(async (catalog) => {
      const items = await api.getCatalog({
        addonId: catalog.addonId,
        mediaType: catalog.type,
        catalogId: catalog.id,
        extra: null,
      });
      return {
        key: `${catalog.addonId}-${catalog.type}-${catalog.id}`,
        title: catalog.name,
        items,
      };
    }),
  );

  const rows: RowData[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled" && result.value.items.length > 0) rows.push(result.value);
  }

  // Si no sobrevivió ninguna fila, el error de la fuente dice más que un
  // «sin filas»: se propaga para que la vista ofrezca reintentar.
  if (rows.length === 0) {
    const failure = settled.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failure) throw failure.reason;
  }

  return rows;
}

async function loadAnime(): Promise<RailsSource> {
  const addons = await api.listAddons();
  if (addons.length === 0) return { rows: [], hasSource: false };

  const catalogs = animeCatalogs(await api.listCatalogs());
  if (catalogs.length === 0) return { rows: [], hasSource: false };

  return {
    rows: await fetchAnimeRows(catalogs.slice(0, MAX_CATALOGS)),
    hasSource: true,
  };
}

export function Anime() {
  return (
    <Rails
      scope="anime"
      loadRows={loadAnime}
      noRows={{
        title: "Sin filas de anime",
        message:
          "La fuente de anime está añadida pero sus catálogos no devolvieron títulos. Revisa la fuente o añade otra.",
      }}
      setup={(reload) => (
        <div className="state">
          <h2 className="state__title">Añade una fuente de anime</h2>
          <p className="state__text">
            Cinevia no trae catálogo propio: esta sección se pinta con los catálogos de anime que
            anuncian tus fuentes. Añade una y sus filas aparecen aquí.
          </p>
          <AddSourceForm
            suggestion={{ url: KITSU_URL, label: "Añadir Anime Kitsu (recomendado)" }}
            onAdded={reload}
          />
        </div>
      )}
    />
  );
}
