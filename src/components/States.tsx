import type { ReactNode } from "react";

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Cargando" />;
}

export function Loading({ label = "Cargando…" }: { label?: string }) {
  return (
    <div className="state">
      <Spinner />
      <p className="state__text">{label}</p>
    </div>
  );
}

export function ErrorState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="state">
      <h2 className="state__title">{title}</h2>
      <p className="state__text">{message}</p>
      {action}
    </div>
  );
}

export function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="state">
      <h2 className="state__title">{title}</h2>
      <p className="state__text">{message}</p>
      {action}
    </div>
  );
}

export function CardSkeleton() {
  return <div className="skeleton skeleton--card" aria-hidden="true" />;
}

export function RowSkeleton() {
  return <div className="skeleton skeleton--row" aria-hidden="true" />;
}
