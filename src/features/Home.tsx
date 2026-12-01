import { api } from "../lib/api";
import { AddSourceForm } from "../components/AddSourceForm";
import { Rails, type RailsSource } from "./Rails";

/** Cinemeta es la fuente con la que arranca la app: películas y series. */
const CINEMETA_URL = "https://v3-cinemeta.strem.io/manifest.json";

async function loadHome(): Promise<RailsSource> {
  const addons = await api.listAddons();
  if (addons.length === 0) return { rows: [], hasSource: false };
  return { rows: await api.homeRows(), hasSource: true };
}

export function Home() {
  return (
    <Rails
      scope="all"
      loadRows={loadHome}
      noRows={{
        title: "Sin filas todavía",
        message: "Las fuentes están añadidas pero no devolvieron catálogos con contenido.",
      }}
      setup={(reload) => (
        <div className="state">
          <h2 className="state__title">Añade tu primera fuente</h2>
          <p className="state__text">
            Cinevia no trae catálogo propio: lee addons del protocolo de Stremio. Pega la URL del
            manifest de una fuente y la app empieza a pintar sus filas.
          </p>
          <AddSourceForm
            suggestion={{ url: CINEMETA_URL, label: "Añadir Cinemeta (recomendado)" }}
            onAdded={reload}
          />
        </div>
      )}
    />
  );
}
