import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import type { Preview } from "../lib/types";
import { Card } from "./Card";

/** Cuánto antes del final se pide la siguiente tanda de recomendaciones. */
const LOAD_MORE_MARGIN = 420;
/** Un arrastre por debajo de esto sigue siendo un clic. */
const DRAG_THRESHOLD = 8;

type RowProps = {
  title: string;
  items: Preview[];
  moreTo?: string;
  /** Acción de descarte por título (solo filas personales). */
  onNotInterested?: (item: Preview) => void;
  /** Carga progresiva: se llama al llegar al final del carril. */
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  /** Deshacer del último descarte, si lo hay. */
  undo?: { label: string; onUndo: () => void } | null;
};

/**
 * Carril horizontal de la cartelera.
 *
 * Se mueve con las flechas, con la rueda del ratón (solo cuando el carril
 * puede moverse en esa dirección: el scroll vertical de la página no se
 * secuestra), con el trackpad y arrastrando. El tacto lo resuelve el propio
 * contenedor con `overflow-x`.
 */
export function Row({
  title,
  items,
  moreTo,
  onNotInterested,
  onLoadMore,
  hasMore = false,
  loadingMore = false,
  undo,
}: RowProps) {
  const track = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const [dragging, setDragging] = useState(false);

  const drag = useRef({ active: false, startX: 0, startLeft: 0, moved: 0, pointer: -1 });
  const suppressClick = useRef(false);
  const askedMore = useRef(false);

  const sync = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    setAtStart(el.scrollLeft <= 2);
    setAtEnd(max <= 2 || el.scrollLeft >= max - 2);
  }, []);

  useEffect(() => {
    const el = track.current;
    if (!el) return;

    sync();
    el.addEventListener("scroll", sync, { passive: true });

    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(el);

    return () => {
      el.removeEventListener("scroll", sync);
      observer?.disconnect();
    };
  }, [items.length, sync]);

  // Rueda: el eje vertical mueve el carril solo si el carril puede seguir. Si
  // ya está en el tope, el evento sigue su camino y la página se desplaza.
  useEffect(() => {
    const el = track.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) return;

      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
      const delta = event.deltaY * unit;
      const next = el.scrollLeft + delta;
      const clamped = Math.max(0, Math.min(max, next));
      if (Math.abs(clamped - el.scrollLeft) < 1) return;

      event.preventDefault();
      el.scrollLeft = clamped;
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Arrastre con ratón. El tacto y el trackpad ya los trae el contenedor.
  useEffect(() => {
    const el = track.current;
    if (!el) return;

    const onMove = (event: PointerEvent) => {
      if (!drag.current.active || event.pointerId !== drag.current.pointer) return;
      const dx = event.clientX - drag.current.startX;
      drag.current.moved = Math.max(drag.current.moved, Math.abs(dx));
      el.scrollLeft = drag.current.startLeft - dx;
    };

    const finish = (event: PointerEvent) => {
      if (!drag.current.active || event.pointerId !== drag.current.pointer) return;
      drag.current.active = false;
      setDragging(false);
      if (drag.current.moved > DRAG_THRESHOLD) {
        // Un arrastre no es un clic: se corta el que dispara el navegador.
        suppressClick.current = true;
        window.setTimeout(() => {
          suppressClick.current = false;
        }, 0);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, []);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    const el = track.current;
    if (!el) return;
    if (el.scrollWidth - el.clientWidth <= 1) return;
    drag.current = {
      active: true,
      startX: event.clientX,
      startLeft: el.scrollLeft,
      moved: 0,
      pointer: event.pointerId,
    };
    setDragging(true);
  };

  const onClickCapture = (event: ReactMouseEvent) => {
    if (!suppressClick.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick.current = false;
  };

  const scrollByPage = useCallback((direction: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({
      left: direction * el.clientWidth * 0.85,
      behavior: reduced ? "auto" : "smooth",
    });
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      scrollByPage(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      scrollByPage(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      track.current?.scrollTo({ left: 0, behavior: "smooth" });
    } else if (event.key === "End") {
      event.preventDefault();
      const el = track.current;
      if (el) el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
    }
  };

  // Carga progresiva: al acercarse al final del carril se pide la siguiente
  // tanda. El padre decide si hay más; aquí solo se avisa una vez por tanda.
  const requestMore = useCallback(() => {
    if (!onLoadMore || !hasMore || loadingMore || askedMore.current) return;
    askedMore.current = true;
    onLoadMore();
  }, [onLoadMore, hasMore, loadingMore]);

  useEffect(() => {
    if (!loadingMore) askedMore.current = false;
  }, [loadingMore]);

  const onScroll = () => {
    sync();
    const el = track.current;
    if (!el) return;
    if (el.scrollLeft + el.clientWidth >= el.scrollWidth - LOAD_MORE_MARGIN) requestMore();
  };

  if (items.length === 0) return null;

  return (
    <section className="rail" aria-labelledby={titleId}>
      <div className="rail__head">
        <div className="rail__heading">
          <h2 className="rail__title" id={titleId}>
            {title}
          </h2>
        </div>
        <div className="rail__tools">
          {undo ? (
            <button type="button" className="rail__undo" onClick={undo.onUndo}>
              {undo.label}
            </button>
          ) : null}
          {moreTo ? (
            <a className="rail__more" href={`#${moreTo}`}>
              Ver todo <span aria-hidden="true">›</span>
            </a>
          ) : null}
        </div>
      </div>

      <div className="rail__viewport" onPointerDown={startDrag}>
        <button
          type="button"
          className="rail__arrow rail__arrow--prev"
          aria-label={`Desplazar ${title} a la izquierda`}
          tabIndex={atStart ? -1 : 0}
          disabled={atStart}
          onClick={() => scrollByPage(-1)}
        >
          ‹
        </button>

        <div
          className={dragging ? "rail__track is-dragging" : "rail__track"}
          ref={track}
          role="group"
          aria-label={`${title}: carrusel horizontal`}
          tabIndex={0}
          onScroll={onScroll}
          onClickCapture={onClickCapture}
          onKeyDown={onKeyDown}
        >
          {items.map((item) => (
            <Card
              key={`${item.type}-${item.id}`}
              item={item}
              onNotInterested={onNotInterested ? () => onNotInterested(item) : undefined}
            />
          ))}

          {loadingMore ? (
            <div className="rail__pending" aria-hidden="true">
              <div className="spinner" />
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="rail__arrow rail__arrow--next"
          aria-label={`Desplazar ${title} a la derecha`}
          tabIndex={atEnd ? -1 : 0}
          disabled={atEnd}
          onClick={() => scrollByPage(1)}
        >
          ›
        </button>
      </div>
    </section>
  );
}
