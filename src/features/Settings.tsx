import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, errorText } from "../lib/api";
import type { AddonInfo, NetState, Settings as SettingsData } from "../lib/types";
import { ErrorState, Loading } from "../components/States";
import { UpdateCard } from "../components/UpdateCard";
import { isAndroid } from "../lib/platform";

type Option = { value: string; label: string; disabled?: boolean };

const LOCALES: Option[] = [
  { value: "es", label: "Español" },
  { value: "en", label: "English · próximamente", disabled: true },
  { value: "pt-BR", label: "Português · próximamente", disabled: true },
];

const AUDIO: Option[] = [
  { value: "latino", label: "Español Latino" },
  { value: "es", label: "Español" },
  { value: "en", label: "Inglés" },
  { value: "original", label: "Original" },
];

const SUBS: Option[] = [
  { value: "es", label: "Español" },
  { value: "en", label: "Inglés" },
  { value: "none", label: "Ninguno" },
];

const RESOLUTIONS: Option[] = [
  { value: "2160p", label: "Preferir 4K" },
  { value: "1440p", label: "Preferir 1440p" },
  { value: "1080p", label: "Preferir 1080p" },
  { value: "720p", label: "Preferir 720p" },
  { value: "480p", label: "Preferir 480p" },
];

const NET_POLL_MS = 5000;

/** Tarjeta de ajustes: título contenido + cuerpo separado por hairline. */
function Card({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="set-card">
      <div className="set-card__head">
        <h2 className="set-card__title">{title}</h2>
        {hint ? <span className="set-card__hint">{hint}</span> : null}
      </div>
      <div className="set-card__body">{children}</div>
    </section>
  );
}

/** Fila label/descripción a la izquierda, control a la derecha. */
function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="set-row">
      <div className="set-row__text">
        <div className="set-row__label">{label}</div>
        {hint ? <p className="set-row__hint">{hint}</p> : null}
      </div>
      {children ? <div className="set-row__ctrl">{children}</div> : null}
    </div>
  );
}

/** Switch redondo: mismo estado y persistencia, otra piel. */
function Switch({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={checked ? "toggle toggle--on" : "toggle"}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
    />
  );
}

export function Settings() {
  const [data, setData] = useState<SettingsData | null>(null);
  const android = isAndroid();
  const [addons, setAddons] = useState<AddonInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [manifest, setManifest] = useState("");
  const [busy, setBusy] = useState(false);
  const [net, setNet] = useState<NetState | null>(null);
  const [netError, setNetError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError("");
      try {
        const [settings, sources] = await Promise.all([
          api.getSettings(),
          api.listAddons(),
        ]);
        if (!cancelled) {
          setData(settings);
          setAddons(sources);
        }
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    let cancelled = false;

    const poll = async () => {
      try {
        const state = await api.netState();
        if (!cancelled) {
          setNet(state);
          setNetError("");
        }
      } catch (e) {
        if (!cancelled) {
          setNet(null);
          setNetError(errorText(e));
        }
      }
    };

    void poll();
    const id = window.setInterval(() => {
      void poll();
    }, NET_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const patch = (next: Partial<SettingsData>) => {
    setData((prev) => (prev ? { ...prev, ...next } : prev));
  };

  const persist = async (key: string, value: string) => {
    try {
      await api.setSetting({ key, value });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const addSource = async () => {
    const url = manifest.trim();
    if (!url) return;
    setBusy(true);
    setError("");
    try {
      await api.addAddon(url);
      setManifest("");
      setAddons(await api.listAddons());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const removeSource = async (id: number) => {
    setBusy(true);
    setError("");
    try {
      await api.removeAddon(id);
      setAddons(await api.listAddons());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading label="Cargando ajustes…" />;

  if (!data) {
    return (
      <ErrorState
        title="No se pudieron cargar los ajustes"
        message={error || "El motor no devolvió configuración."}
        action={
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Reintentar
          </button>
        }
      />
    );
  }

  const netTone = net ? (net.online ? "ok" : "off") : "idle";
  const netLabel = net ? (net.online ? "En línea" : "Sin conexión") : "Comprobando…";
  const netDetail = net
    ? net.metered
      ? "Red medida · datos móviles o anclaje"
      : "Red no medida"
    : netError || "Esperando al vigilante de red.";

  return (
    <section className="settings set-page">
      <header className="pg-head">
        <div className="pg-head__text">
          <span className="pg-eyebrow">Preferencias</span>
          <h1 className="pg-title">Ajustes</h1>
          <p className="pg-sub">
            Cómo se comporta Cinevia en este equipo: idioma, calidad de reproducción,
            consumo de datos y fuentes.
          </p>
        </div>
        <div className={`set-status set-status--${netTone}`}>
          <span className="set-status__pill">
            <span className="set-status__dot" aria-hidden="true" />
            {netLabel}
          </span>
          <span className="set-status__sub">{netDetail}</span>
        </div>
      </header>

      {error ? (
        <div className="banner banner--warn pg-banner pg-banner--error" role="alert">
          <span>{error}</span>
          <div className="banner__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setError("")}>
              Cerrar
            </button>
          </div>
        </div>
      ) : null}

      <div className="set-stack">
        <Card title="Idioma">
          <Row
            label="Idioma de la interfaz"
            hint="La interfaz está en español; English y Português llegan con la traducción completa."
          >
            <select
              className="select"
              aria-label="Idioma de la interfaz"
              value={LOCALES.some((o) => o.value === data.locale && !o.disabled) ? data.locale : "es"}
              onChange={(e) => {
                const value = e.target.value;
                patch({ locale: value });
                void persist("locale", value);
              }}
            >
              {LOCALES.map((o) => (
                <option key={o.value} value={o.value} disabled={o.disabled}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>

          <Row
            label="Idioma de audio preferido"
            hint="El ranking sube los releases que traen esta pista."
          >
            <select
              className="select"
              aria-label="Idioma de audio preferido"
              value={data.audioLang}
              onChange={(e) => {
                const value = e.target.value;
                patch({ audioLang: value });
                void persist("audio_lang", value);
              }}
            >
              {AUDIO.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>

          <Row
            label="Idioma de subtítulos"
            hint="Se activan solos cuando no hay audio doblado."
          >
            <select
              className="select"
              aria-label="Idioma de subtítulos"
              value={data.subLang}
              onChange={(e) => {
                const value = e.target.value;
                patch({ subLang: value });
                void persist("sub_lang", value);
              }}
            >
              {SUBS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>
        </Card>

        <Card title="Reproducción">
          <Row
            label="Resolución preferida"
            hint="El ranking de fuentes sube los releases que llegan a esta calidad. Si no existe, se usa la más cercana por debajo."
          >
            <select
              className="select"
              aria-label="Resolución preferida"
              value={data.resolution}
              onChange={(e) => {
                const value = e.target.value;
                patch({ resolution: value });
                void persist("resolution", value);
              }}
            >
              {RESOLUTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>
        </Card>

        <Card title="Datos">
          <Row
            label="Permitir datos móviles"
            hint="Si está apagado, la app pausa la reproducción y las descargas en cuanto detecta una red medida, y no reanuda hasta volver a WiFi."
          >
            <Switch
              checked={data.allowMetered}
              label="Permitir datos móviles"
              onToggle={() => {
                const next = !data.allowMetered;
                patch({ allowMetered: next });
                void persist("allow_metered", next ? "1" : "0");
              }}
            />
          </Row>

          <Row
            label="Abrir puerto para recibir peers"
            hint={
              android
                ? "Más velocidad en torrents con pocos seeds. Abre un puerto de la red local; requiere reiniciar la app."
                : "Más velocidad en torrents con pocos seeds. Windows pedirá permiso de firewall la primera vez; requiere reiniciar la app para aplicarse."
            }
          >
            <Switch
              checked={data.listenIncoming}
              label="Abrir puerto para recibir peers"
              onToggle={() => {
                const next = !data.listenIncoming;
                patch({ listenIncoming: next });
                void persist("listen_incoming", next ? "1" : "0");
              }}
            />
          </Row>

          <Row
            label="Carpeta de descargas"
            hint="Donde el motor guarda los archivos que descargas."
          >
            <code className="set-path" title={data.downloadDir}>
              {data.downloadDir}
            </code>
          </Row>
        </Card>

        <Card
          title="Fuentes"
          hint={addons.length === 1 ? "1 addon" : `${addons.length} addons`}
        >
          <div className="addon-list">
            {addons.length === 0 ? (
              <p className="addon-empty">
                Todavía no hay fuentes añadidas. Pega el manifest de un addon para
                empezar.
              </p>
            ) : (
              addons.map((addon) => (
                <article className="addon-row" key={addon.id}>
                  <div className="addon-row__main">
                    <div className="addon-row__head">
                      <span className="addon-row__name">{addon.name}</span>
                      {addon.version ? (
                        <span className="addon-row__ver">v{addon.version}</span>
                      ) : null}
                    </div>
                    <span className="addon-row__url" title={addon.url}>
                      {addon.url}
                    </span>
                    <div className="addon-row__tags">
                      {addon.mediaTypes.map((type) => (
                        <span className="addon-tag" key={type}>
                          {type}
                        </span>
                      ))}
                      {addon.catalogCount > 0 ? (
                        <span className="addon-tag addon-tag--muted">
                          {addon.catalogCount}{" "}
                          {addon.catalogCount === 1 ? "catálogo" : "catálogos"}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn--ghost addon-row__remove"
                    disabled={busy}
                    aria-label={`Eliminar la fuente ${addon.name}`}
                    onClick={() => void removeSource(addon.id)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <path
                        d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6M14 11v6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    Eliminar
                  </button>
                </article>
              ))
            )}
          </div>

          <form
            className="set-add"
            onSubmit={(e) => {
              e.preventDefault();
              void addSource();
            }}
          >
            <input
              className="input"
              type="text"
              inputMode="url"
              value={manifest}
              placeholder="https://…/manifest.json"
              aria-label="URL del manifest del addon"
              onChange={(e) => setManifest(e.target.value)}
              disabled={busy}
            />
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? "Añadiendo…" : "Añadir"}
            </button>
          </form>
        </Card>

        <Card title="Cuenta y perfil">
          <div className="set-profile">
            <div className="set-profile__avatar" aria-hidden="true">
              C
            </div>
            <div className="set-profile__meta">
              <div className="set-profile__name">Cinevia</div>
              <div className="set-profile__role">Perfil local</div>
            </div>
            <span className="set-profile__badge">Local</span>
          </div>
          <Row
            label="Datos en este equipo"
            hint="Los ajustes, el historial y las descargas viven en tu equipo; no hay sincronización en la nube."
          />
        </Card>

        {android ? null : (
          <Card title="Actualizaciones">
            <UpdateCard />
            <Row
              label="Cómo funciona"
              hint="La app compara su versión con la última release del repositorio y descarga la nueva firmada. En el arranque solo comprueba una vez."
            />
          </Card>
        )}
      </div>
    </section>
  );
}
