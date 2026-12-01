import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  RATING_STEPS,
  SORT_LABELS,
  ratingLabel,
  type FilterState,
  type SortKey,
} from "../lib/filters";

type FilterPanelProps = {
  open: boolean;
  onClose: () => void;
  filters: FilterState;
  onApply: (next: FilterState) => void;
  onClear: () => void;
  /** Cuántos títulos quedarían con el borrador actual. */
  previewCount: (draft: FilterState) => number;
  /** Opciones de género que acepta el proveedor (vacío = no ofrece filtro). */
  genreOptions: string[];
  genreLabel: (raw: string) => string;
  /** Años presentes en lo cargado, de reciente a antiguo. */
  years: number[];
};

const SORTS: SortKey[] = ["relevance", "rating", "year", "title"];

/**
 * Panel de filtros. Liquid Glass sobre una capa con fondo atenuado: se abre
 * desde la cabecera de la sección, se aplica de golpe y se cierra con Escape o
 * tocando fuera. El borrador vive aquí: nada se aplica hasta pulsar Aplicar.
 */
export function FilterPanel({
  open,
  onClose,
  filters,
  onApply,
  onClear,
  previewCount,
  genreOptions,
  genreLabel,
  years,
}: FilterPanelProps) {
  const [draft, setDraft] = useState<FilterState>(filters);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Cada apertura parte del estado aplicado, no de un borrador abandonado.
  useEffect(() => {
    if (open) setDraft(filters);
  }, [open, filters]);

  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);

    // El foco entra en el panel: sin esto el teclado se queda en la página.
    // El efecto corre con el panel ya montado, así que no hace falta esperar
    // al siguiente frame (que además no llega con la ventana oculta).
    panelRef.current?.querySelector<HTMLElement>("select, button")?.focus();

    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const count = useMemo(() => previewCount(draft), [previewCount, draft]);

  if (!open) return null;

  const patch = (next: Partial<FilterState>) => setDraft((current) => ({ ...current, ...next }));

  const yearOptions = years.filter((year) => year > 1900);

  return (
    <div className="filters-layer">
      <button
        type="button"
        className="filters-layer__scrim"
        aria-label="Cerrar filtros"
        onClick={onClose}
      />

      <div
        className="filters"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="filters__head">
          <h2 className="filters__title" id={titleId}>
            Filtros
          </h2>
          <button type="button" className="filters__close" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>

        <div className="filters__body">
          {genreOptions.length > 0 ? (
            <section className="filters__group">
              <h3 className="filters__label">Género</h3>
              <select
                className="filters__select"
                value={draft.genre ?? ""}
                onChange={(event) => patch({ genre: event.target.value || null })}
              >
                <option value="">Todos</option>
                {genreOptions.map((option) => (
                  <option key={option} value={option}>
                    {genreLabel(option)}
                  </option>
                ))}
              </select>
              <p className="filters__hint">Lo resuelve la fuente, con paginación real.</p>
            </section>
          ) : null}

          <section className="filters__group">
            <h3 className="filters__label">Año</h3>
            <div className="filters__row">
              <select
                className="filters__select"
                aria-label="Año desde"
                value={draft.from ?? ""}
                onChange={(event) =>
                  patch({ from: event.target.value ? Number(event.target.value) : null })
                }
              >
                <option value="">Desde</option>
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
              <select
                className="filters__select"
                aria-label="Año hasta"
                value={draft.to ?? ""}
                onChange={(event) =>
                  patch({ to: event.target.value ? Number(event.target.value) : null })
                }
              >
                <option value="">Hasta</option>
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
          </section>

          <section className="filters__group">
            <h3 className="filters__label">Nota mínima</h3>
            <div className="filters__segments" role="group" aria-label="Nota mínima">
              {RATING_STEPS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={draft.minRating === value ? "seg is-active" : "seg"}
                  aria-pressed={draft.minRating === value}
                  onClick={() => patch({ minRating: value })}
                >
                  {ratingLabel(value)}
                </button>
              ))}
            </div>
          </section>

          <section className="filters__group">
            <h3 className="filters__label">Orden</h3>
            <div className="filters__segments" role="group" aria-label="Orden">
              {SORTS.map((sort) => (
                <button
                  key={sort}
                  type="button"
                  className={draft.sort === sort ? "seg is-active" : "seg"}
                  aria-pressed={draft.sort === sort}
                  onClick={() => patch({ sort })}
                >
                  {SORT_LABELS[sort]}
                </button>
              ))}
            </div>
          </section>

          <p className="filters__hint">
            Año, nota y orden se aplican sobre los títulos ya cargados; el catálogo sigue
            cargando por detrás.
          </p>
        </div>

        <footer className="filters__foot">
          <button type="button" className="btn btn--ghost" onClick={onClear}>
            Limpiar
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            Aplicar{count > 0 ? ` · ${count}` : ""}
          </button>
        </footer>
      </div>
    </div>
  );
}
