import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/player.css";
import "./styles/bitflix-ui.css";
import "./styles/app-bridge.css";
import "./styles/polish/browse.css";
import "./styles/polish/watchlist.css";
import "./styles/polish/title.css";
import "./styles/polish/player.css";
import "./styles/player-liquid.css";
import "./styles/polish/settings.css";
import "./styles/liquid-glass.css";
import "./styles/bottom-nav.css";
import "./styles/refine.css";
import "./styles/mobile.css";
import { markPlatform } from "./lib/platform";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Falta el nodo #root en index.html");
}

// Antes de pintar: el CSS de Android necesita saber en qué plataforma está.
markPlatform();

async function boot() {
  // `?mock` solo existe en desarrollo: permite trabajar y fotografiar la
  // interfaz sin el motor Rust. En producción Vite elimina esta rama entera.
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("mock")) {
    const { installMock } = await import("./lib/mock");
    installMock();
  }

  createRoot(container as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();
