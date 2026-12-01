import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { navigate, useRoute } from "../lib/router";
import type { RouteName } from "../lib/router";

type IconName =
  | "home"
  | "anime"
  | "bookmark"
  | "download"
  | "settings"
  | "search"
  | "bell"
  | "chevron"
  | "back"
  | "close";

const PATHS: Record<IconName, ReactNode> = {
  home: <path d="M4 10.6 12 4l8 6.6V19a1 1 0 0 1-1 1h-4.2v-5.6H9.2V20H5a1 1 0 0 1-1-1z" />,
  anime: <path d="m12 3 2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" />,
  bookmark: <path d="M7 4h10a1 1 0 0 1 1 1v16l-6-4.4L6 21V5a1 1 0 0 1 1-1z" />,
  download: <path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M12 3.4v2M12 18.6v2M20.6 12h-2M5.4 12h-2M18.1 5.9l-1.4 1.4M7.3 16.7l-1.4 1.4M18.1 18.1l-1.4-1.4M7.3 7.3 5.9 5.9" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.8" />
      <path d="m20 20-3.7-3.7" />
    </>
  ),
  bell: (
    <>
      <path d="M6 10.3a6 6 0 0 1 12 0c0 4.3 1.4 5.5 2 6.1H4c.6-.6 2-1.8 2-6.1Z" />
      <path d="M9.8 19.8a2.6 2.6 0 0 0 4.4 0" />
    </>
  ),
  chevron: <path d="m6 9 6 6 6-6" />,
  back: <path d="M15 4.5 7.5 12l7.5 7.5" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

type NavEntry = {
  path: string;
  label: string;
  icon: IconName;
  route?: RouteName;
  watchlist?: boolean;
};

const MAIN_NAV: NavEntry[] = [
  { path: "/", label: "Inicio", icon: "home", route: "home" },
  { path: "/anime", label: "Anime", icon: "anime", route: "anime" },
  { path: "/watchlist", label: "Mi lista", icon: "bookmark", watchlist: true },
];

const FOOT_NAV: NavEntry[] = [
  { path: "/downloads", label: "Descargas", icon: "download", route: "downloads" },
  { path: "/settings", label: "Ajustes", icon: "settings", route: "settings" },
];

const BOTTOM_NAV: NavEntry[] = [...MAIN_NAV, ...FOOT_NAV];

const CRUMBS: Record<RouteName, string> = {
  home: "Inicio",
  anime: "Anime",
  search: "Buscar",
  title: "Ficha",
  downloads: "Descargas",
  settings: "Ajustes",
};

const NOTIF_PANEL_ID = "shell-notificaciones";

/** `#/watchlist` vive fuera del router; se detecta en el hash para marcar el nav. */
function onWatchlistHash(): boolean {
  const raw = window.location.hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  return raw === "watchlist";
}

export function Shell({
  children,
  banner,
}: {
  children: ReactNode;
  banner?: ReactNode;
}) {
  const route = useRoute();
  const [term, setTerm] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const bellRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // La barra superior y la ruta de búsqueda comparten término: al abrir un
  // resultado o cerrar el panel, el campo no se queda con texto viejo.
  const routeTerm = route.name === "search" ? (route.query.get("q") ?? "") : "";
  useEffect(() => {
    setTerm(routeTerm);
  }, [routeTerm]);

  useEffect(() => {
    const main = document.querySelector<HTMLElement>(".main");
    if (!main) return;
    const onScroll = () => setScrolled(main.scrollTop > 10);
    onScroll();
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => main.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!notifOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".bell-wrap")) return;
      setNotifOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setNotifOpen(false);
      bellRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [notifOpen]);

  // El panel pertenece a la cabecera: al cambiar de vista se cierra solo.
  useEffect(() => {
    setNotifOpen(false);
  }, [route.name]);

  // Atajo `/`: lleva el foco al buscador sin disparar la búsqueda del navegador.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
          return;
        }
      }
      event.preventDefault();
      setNotifOpen(false);
      if (searchRef.current && searchRef.current.offsetParent !== null) {
        searchRef.current.focus();
        searchRef.current.select();
        return;
      }
      // En el layout compacto el campo está oculto: el atajo abre la búsqueda.
      navigate("/search");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onWatchlist = onWatchlistHash();
  const crumb = onWatchlist ? "Mi lista" : CRUMBS[route.name];

  const submitSearch = () => {
    const q = term.trim();
    if (!q) return;
    setNotifOpen(false);
    navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  const closeNotifications = () => {
    setNotifOpen(false);
    bellRef.current?.focus();
  };

  const clearSearch = () => {
    setTerm("");
    searchRef.current?.focus();
  };

  const goBack = () => {
    if (window.history.length > 1) window.history.back();
    else navigate("/");
  };

  const renderNav = (entry: NavEntry) => {
    const active = entry.watchlist
      ? onWatchlist
      : !onWatchlist && entry.route === route.name;

    return (
      <a
        key={entry.path}
        href={`#${entry.path}`}
        className={active ? "docknav__item is-active" : "docknav__item"}
        aria-label={entry.label}
        aria-current={active ? "page" : undefined}
      >
        <Icon name={entry.icon} />
        <span className="docknav__label">{entry.label}</span>
      </a>
    );
  };

  return (
    <div className="app">
      <main className="main">
        <header className={scrolled ? "topbar is-scrolled" : "topbar"}>
          <div className="topbar__left">
            <a className="topbar__brand" href="#/" aria-label="Cinevia, inicio">
              <span className="topbar__mark" aria-hidden="true">
                C
              </span>
              <span className="topbar__word">Cinevia</span>
            </a>

            {route.name === "title" ? (
              <button
                type="button"
                className="topbar__back"
                onClick={goBack}
                aria-label="Volver"
              >
                <Icon name="back" />
              </button>
            ) : null}

            <span className="crumb">{crumb}</span>
          </div>

          <form
            className="search-pill"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              submitSearch();
            }}
          >
            <Icon name="search" />
            <input
              ref={searchRef}
              className="search-pill__input"
              type="search"
              value={term}
              placeholder="Buscar anime, películas, series…"
              aria-label="Buscar"
              aria-keyshortcuts="/"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => {
                // Escape sale del campo; el término se conserva para no
                // desincronizar el campo de los resultados ya cargados.
                if (e.key === "Escape") e.currentTarget.blur();
              }}
            />
            {term === "" ? (
              <kbd aria-hidden="true">/</kbd>
            ) : (
              <button
                type="button"
                className="search-clear"
                onClick={clearSearch}
                aria-label="Limpiar búsqueda"
              >
                <Icon name="close" />
              </button>
            )}
          </form>

          <div className="topbar__actions">
            <button
              type="button"
              className="icon-btn topbar__search"
              aria-label="Buscar"
              onClick={() => navigate("/search")}
            >
              <Icon name="search" />
            </button>
            <div className="bell-wrap">
              <button
                ref={bellRef}
                type="button"
                className="icon-btn"
                aria-label="Notificaciones"
                aria-expanded={notifOpen}
                aria-controls={NOTIF_PANEL_ID}
                onClick={() => setNotifOpen((open) => !open)}
              >
                <Icon name="bell" />
                <span className="dot-badge" aria-hidden="true" />
              </button>
              {notifOpen ? (
                <div
                  className="notif-panel"
                  id={NOTIF_PANEL_ID}
                  role="dialog"
                  aria-label="Notificaciones"
                >
                  <div className="notif-panel__head">
                    <strong>Novedades</strong>
                    <button
                      type="button"
                      className="notif-close"
                      onClick={closeNotifications}
                      aria-label="Cerrar notificaciones"
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                  <p>Sin novedades por ahora. Las descargas terminadas aparecerán aquí.</p>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              className="avatar-btn"
              onClick={() => navigate("/settings")}
              aria-label="Abrir ajustes del perfil"
            >
              C
            </button>
          </div>
        </header>

        {banner}

        {children}
      </main>

      <nav className="docknav" aria-label="Principal">
        {BOTTOM_NAV.map(renderNav)}
      </nav>
    </div>
  );
}
