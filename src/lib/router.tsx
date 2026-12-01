import { useEffect, useState } from "react";
import type { ReactNode } from "react";

export type RouteName =
  | "home"
  | "anime"
  | "search"
  | "title"
  | "downloads"
  | "settings";

export type Route = {
  name: RouteName;
  params: Record<string, string>;
  query: URLSearchParams;
};

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** `#/title/movie/tt123?x=1` -> { name: "title", params: {...}, query }. */
export function parseRoute(hash: string): Route {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const questionMark = raw.indexOf("?");
  const pathPart = questionMark === -1 ? raw : raw.slice(0, questionMark);
  const queryPart = questionMark === -1 ? "" : raw.slice(questionMark + 1);
  const query = new URLSearchParams(queryPart);

  const trimmed = pathPart.replace(/^\/+/, "").replace(/\/+$/, "");
  const segments = trimmed.length === 0 ? [] : trimmed.split("/");
  const head = segments[0] ?? "";

  switch (head) {
    // `/movies` y `/series` ya no existen: caen en `default` y vuelven al inicio,
    // que es lo que hace un enlace viejo guardado en el historial.
    case "":
      return { name: "home", params: {}, query };
    case "anime":
      return { name: "anime", params: {}, query };
    case "search":
      return { name: "search", params: {}, query };
    case "downloads":
      return { name: "downloads", params: {}, query };
    case "settings":
      return { name: "settings", params: {}, query };
    case "title":
      return {
        name: "title",
        params: {
          mediaType: safeDecode(segments[1] ?? ""),
          id: safeDecode(segments[2] ?? ""),
        },
        query,
      };
    default:
      return { name: "home", params: {}, query };
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(typeof window === "undefined" ? "" : window.location.hash),
  );

  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onChange);
    // Un hash vacío al arrancar no dispara el evento: se normaliza a mano.
    if (!window.location.hash) window.location.hash = "#/";
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return route;
}

export function navigate(path: string): void {
  window.location.hash = path.startsWith("/") ? path : `/${path}`;
}

export function Link({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href={`#${to}`} className={className}>
      {children}
    </a>
  );
}
