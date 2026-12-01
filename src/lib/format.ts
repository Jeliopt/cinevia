// Utilidades de presentación. Sin estado, sin dependencias: se prueban solas.

/** Dos letras para el fallback de póster: iniciales de dos palabras o dos letras. */
export function initialOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
}

const COMPACT = new Intl.NumberFormat("es", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** 12500 -> "12,5 mil". Los tamaños de archivo se leen de un vistazo. */
export function compactNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return COMPACT.format(n);
}

/** Nota de IMDb lista para pintar, o cadena vacía si el addon no la manda. */
export function ratingText(n?: string): string {
  if (!n) return "";
  const value = Number.parseFloat(n.replace(",", "."));
  if (!Number.isFinite(value)) return "";
  return `★ ${value.toFixed(1)}`;
}

/** "2019–2023" -> "2019"; "2021" -> "2021". */
export function yearOf(releaseInfo?: string): string {
  if (!releaseInfo) return "";
  const match = releaseInfo.match(/(19|20)\d{2}/);
  return match ? match[0] : "";
}
