import { useEffect, useState } from "react";
import { Shell } from "./components/Shell";
import { Home } from "./features/Home";
import { Anime } from "./features/Anime";
import { Search } from "./features/Search";
import { Title } from "./features/Title";
import { Downloads } from "./features/Downloads";
import { Settings } from "./features/Settings";
import { Player } from "./features/Player";
import { Watchlist } from "./features/Watchlist";
import { api, isTauri } from "./lib/api";
import { checkForUpdates, installUpdate, useUpdater } from "./lib/updater";
import { applyPlatform } from "./lib/platform";
import { navigate, useRoute } from "./lib/router";
import type { Route } from "./lib/router";

const NET_POLL_MS = 20000;

type WatchRoute = {
  mediaType: string;
  id: string;
  season: number | null;
  episode: number | null;
};

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** `#/watch/series/tt1/2/5` -> ruta del reproductor; null en cualquier otra. */
function parseWatch(hash: string): WatchRoute | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const questionMark = raw.indexOf("?");
  const path = questionMark === -1 ? raw : raw.slice(0, questionMark);
  const segments = path.replace(/^\/+/, "").replace(/\/+$/, "").split("/");

  if (segments[0] !== "watch") return null;

  const mediaType = safeDecode(segments[1] ?? "");
  const id = safeDecode(segments[2] ?? "");
  if (!mediaType || !id) return null;

  const season = Number.parseInt(segments[3] ?? "", 10);
  const episode = Number.parseInt(segments[4] ?? "", 10);

  return {
    mediaType,
    id,
    season: Number.isFinite(season) ? season : null,
    episode: Number.isFinite(episode) ? episode : null,
  };
}

/** El router de la app no conoce `watch`: la ruta se resuelve aquí, del hash. */
function useWatchRoute(): WatchRoute | null {
  const [watch, setWatch] = useState<WatchRoute | null>(() =>
    parseWatch(typeof window === "undefined" ? "" : window.location.hash),
  );

  useEffect(() => {
    const onChange = () => setWatch(parseWatch(window.location.hash));
    onChange();
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return watch;
}

/** `#/watchlist` tampoco está en el router: se resuelve igual, del hash. */
function isWatchlistHash(hash: string): boolean {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const questionMark = raw.indexOf("?");
  const path = questionMark === -1 ? raw : raw.slice(0, questionMark);
  return path.replace(/^\/+/, "").replace(/\/+$/, "") === "watchlist";
}

function useWatchlistRoute(): boolean {
  const [active, setActive] = useState(() =>
    isWatchlistHash(typeof window === "undefined" ? "" : window.location.hash),
  );

  useEffect(() => {
    const onChange = () => setActive(isWatchlistHash(window.location.hash));
    onChange();
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return active;
}

function viewFor(route: Route) {
  switch (route.name) {
    case "home":
      return <Home />;
    case "anime":
      return <Anime />;
    case "search":
      return <Search query={route.query.get("q") ?? ""} />;
    case "title":
      return <Title mediaType={route.params.mediaType} id={route.params.id} />;
    case "downloads":
      return <Downloads />;
    case "settings":
      return <Settings />;
  }
}

export default function App() {
  const route = useRoute();
  const watch = useWatchRoute();
  const watchlist = useWatchlistRoute();
  const [offline, setOffline] = useState(false);
  const update = useUpdater();
  const tauri = isTauri();

  // Android necesita saber cuánto ocupan las barras del sistema y marcar el
  // documento para el CSS. En escritorio no hace nada.
  useEffect(() => {
    void applyPlatform();
  }, []);

  // Una comprobación al arrancar. Si hay versión nueva se avisa con el banner;
  // si no hay red, el fallo se calla y queda la comprobación manual en Ajustes.
  useEffect(() => {
    if (!isTauri()) return;
    void checkForUpdates();
  }, []);

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;
    const check = async () => {
      try {
        const state = await api.netState();
        if (!cancelled) setOffline(!state.online);
      } catch {
        // Sin motor de red no se puede afirmar que haya corte: no se pinta banner.
        if (!cancelled) setOffline(false);
      }
    };

    void check();
    const id = window.setInterval(() => {
      void check();
    }, NET_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  if (!tauri) {
    return (
      <div className="state" style={{ minHeight: "100vh" }}>
        <h1 className="state__title">Modo navegador</h1>
        <p className="state__text">
          Abre Cinevia con <code>npm run tauri dev</code> para que el motor Rust arranque.
        </p>
      </div>
    );
  }

  // El reproductor ocupa la ventana entera: sin barra lateral ni cabecera.
  if (watch) {
    return (
      <Player
        key={`${watch.mediaType}/${watch.id}/${watch.season ?? "-"}/${watch.episode ?? "-"}`}
        mediaType={watch.mediaType}
        id={watch.id}
        season={watch.season}
        episode={watch.episode}
      />
    );
  }

  const banner = offline ? (
    <div className="banner banner--warn">
      <span>Sin conexión. Solo está disponible lo descargado.</span>
      <div className="banner__actions">
        <button type="button" className="btn btn--ghost" onClick={() => navigate("/downloads")}>
          Ir a Descargas
        </button>
      </div>
    </div>
  ) : update.phase === "available" && update.next ? (
    <div className="banner banner--update">
      <span>
        Hay una versión nueva de Cinevia: <strong>{update.next}</strong>
      </span>
      <div className="banner__actions">
        <button type="button" className="btn btn--primary" onClick={() => void installUpdate()}>
          Actualizar
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => navigate("/settings")}>
          Ver detalles
        </button>
      </div>
    </div>
  ) : undefined;

  // `#/watchlist` se pinta dentro del armazón, con la misma cabecera y barra.
  if (watchlist) {
    return (
      <Shell banner={banner}>
        <Watchlist />
      </Shell>
    );
  }

  return <Shell banner={banner}>{viewFor(route)}</Shell>;
}
