import { useState } from "react";
import { api, errorText } from "../lib/api";

type Props = {
  /** Fuente concreta que se puede añadir sin escribir la URL. */
  suggestion: { url: string; label: string };
  /** Se llama cuando la fuente queda guardada: el padre recarga sus filas. */
  onAdded: () => void;
};

/** Alta de un addon por URL. El manifest lo valida el motor, aquí solo se pide. */
export function AddSourceForm({ suggestion, onAdded }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError("Pega la URL del manifest.json de un addon.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.addAddon(trimmed);
      setUrl("");
      onAdded();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <form
        className="onboard"
        onSubmit={(e) => {
          e.preventDefault();
          void add(url);
        }}
      >
        <input
          className="input"
          type="text"
          inputMode="url"
          value={url}
          placeholder="https://…/manifest.json"
          aria-label="URL del manifest"
          onChange={(e) => setUrl(e.target.value)}
          disabled={busy}
        />
        <div className="onboard__actions">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? "Añadiendo…" : "Añadir fuente"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={busy}
            onClick={() => void add(suggestion.url)}
          >
            {suggestion.label}
          </button>
        </div>
      </form>
      {error ? <p className="state__text">{error}</p> : null}
    </>
  );
}
