import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { api, errorText } from "../lib/api";
import type { PlayCandidateArgs, PlayerAction, TrackKind } from "../lib/api";
import { navigate } from "../lib/router";
import { isAndroid, setImmersive } from "../lib/platform";
import type { Candidate, Meta, PlayContext, PlayerStatus, Track } from "../lib/types";

const STATUS_POLL_MS = 700;
/** mpv tarda en exponer las pistas: el segundo intento las recoge. */
const TRACKS_RETRY_MS = 2000;
const SKIP_SHORT = 10;
const SKIP_LONG = 30;
const AUTO_NEXT_SECONDS = 8;

// mpv conserva volumen y mute entre archivos; la UI los recuerda igual para
// que el siguiente episodio no pinte un estado distinto del que suena.
let sessionVolume = 80;
let sessionMuted = false;

// Cuántos reproductores hay montados ahora mismo. Solo al llegar a cero se
// para mpv: en desarrollo React monta dos veces y no debe matar el vídeo.
let mounted = 0;

type PlayerProps = {
  mediaType: string;
  id: string;
  season: number | null;
  episode: number | null;
};

/** 3725 -> "1:02:05"; 95 -> "01:35". */
function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function rank(resolution: string): number {
  const value = Number.parseInt(resolution, 10);
  return Number.isFinite(value) ? value : 0;
}

/** Resoluciones que se pueden cambiar sin salir del reproductor. */
function qualityOptionsFor(list: Candidate[]): [string, number][] {
  const map = new Map<string, number>();
  for (const candidate of list) {
    if (!candidate.resolution) continue;
    // Un candidato sirve si se puede abrir: torrent con hash o enlace directo.
    if (candidate.kind === "torrent" && !candidate.infoHash) continue;
    if (candidate.kind === "http" && !candidate.url) continue;
    map.set(candidate.resolution, (map.get(candidate.resolution) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => rank(b[0]) - rank(a[0]));
}

/** Candidato que se puede abrir: torrent con hash o enlace directo con url. */
function isPlayable(candidate: Candidate): boolean {
  return candidate.kind === "torrent" ? Boolean(candidate.infoHash) : Boolean(candidate.url);
}

/**
 * Orden de intentos: primero los enlaces directos, después los torrents.
 *
 * Un enlace directo arranca en el acto; un torrent cuesta un enjambre y, si el
 * enjambre está muerto, veinte segundos de espera. Si el directo falla, el
 * torrent sigue en la lista. Dentro de cada grupo manda la nota que ya puso
 * Rust.
 */
function playbackOrder(list: Candidate[]): Candidate[] {
  return [
    ...list.filter((candidate) => candidate.kind === "http" && candidate.url),
    ...list.filter((candidate) => candidate.kind === "torrent" && candidate.infoHash),
  ];
}

/**
 * Argumentos de IPC para un candidato. Un enlace directo no lleva hash: mpv lo
 * abre sin motor de torrents, que es lo que usan los addons de debrid y de
 * hosters.
 */
function playbackArgs(
  candidate: Candidate,
  args: {
    season: number | null;
    episode: number | null;
    startAt: number;
    context: PlayContext | null;
  },
): PlayCandidateArgs {
  const direct = candidate.kind === "http";
  return {
    hash: direct ? "" : (candidate.infoHash ?? ""),
    fileIdx: candidate.fileIdx ?? null,
    fileName: candidate.label,
    season: args.season,
    episode: args.episode,
    startAt: args.startAt,
    context: args.context,
    url: direct ? (candidate.url ?? null) : null,
    headers: direct ? (candidate.headers ?? null) : null,
  };
}

/** "ES" o "Pista 3" cuando el contenedor no declara idioma. */
function langLabel(track: Track): string {
  return track.lang ? track.lang.toUpperCase() : `Pista ${track.id}`;
}

function audioLabel(track: Track): string {
  const parts = [langLabel(track)];
  if (track.title) parts.push(track.title);
  if (track.codec) parts.push(track.codec);
  return parts.join(" · ");
}

function subLabel(track: Track): string {
  const parts = [langLabel(track)];
  if (track.title) parts.push(track.title);
  return parts.join(" · ");
}

function BackIcon() {
  return (
    <svg className="pl-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M20 12H5m6-7-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function PlayPauseIcon({ paused }: { paused: boolean }) {
  return (
    <svg className="pl-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {paused ? (
        <path
          d="M8.4 5.05a1 1 0 0 1 1.53-.85l8.8 6.95a1 1 0 0 1 0 1.7l-8.8 6.95a1 1 0 0 1-1.53-.85V5.05Z"
          fill="currentColor"
        />
      ) : (
        <>
          <rect x="6.4" y="4.6" width="3.9" height="14.8" rx="1.5" fill="currentColor" />
          <rect x="13.7" y="4.6" width="3.9" height="14.8" rx="1.5" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

function SkipIcon({ seconds, direction }: { seconds: number; direction: "back" | "forward" }) {
  const back = direction === "back";
  return (
    <svg className="pl-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d={back ? "M12 4.2A8.1 8.1 0 1 1 4.6 8" : "M12 4.2A8.1 8.1 0 1 0 19.4 8"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d={back ? "M11.9 1.7 8.6 4.4l3.1 3.1" : "M12.1 1.7 15.4 4.4l-3.1 3.1"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="12"
        y="15.6"
        textAnchor="middle"
        fontSize="7.6"
        fontWeight="700"
        fill="currentColor"
      >
        {seconds}
      </text>
    </svg>
  );
}

function NextIcon() {
  return (
    <svg
      className="pl-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 5.5v13L15 12z" fill="currentColor" stroke="none" />
      <path d="M18.5 5v14" />
    </svg>
  );
}

function VolumeIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      className="pl-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 9.5h3L12 5v14L7 14.5H4z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="m16 9.5 5 5M21 9.5l-5 5" />
      ) : (
        <>
          <path d="M15.5 9a4.4 4.4 0 0 1 0 6" />
          <path d="M18 6.5a8 8 0 0 1 0 11" />
        </>
      )}
    </svg>
  );
}

function OptionsIcon() {
  return (
    <svg
      className="pl-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    >
      <path d="M4 7.5h6M15 7.5h5M4 16.5h3.2M12.2 16.5H20" />
      <circle cx="12.6" cy="7.5" r="2.3" />
      <circle cx="9.7" cy="16.5" r="2.3" />
    </svg>
  );
}

function FullscreenIcon({ active }: { active: boolean }) {
  return (
    <svg
      className="pl-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {active ? (
        <path d="M9.4 4.2v4.4a.8.8 0 0 1-.8.8H4.2M14.6 4.2v4.4a.8.8 0 0 0 .8.8h4.4M9.4 19.8v-4.4a.8.8 0 0 0-.8-.8H4.2M14.6 19.8v-4.4a.8.8 0 0 1 .8-.8h4.4" />
      ) : (
        <path d="M4.2 9.4V5.2a1 1 0 0 1 1-1h4.2M14.6 4.2h4.2a1 1 0 0 1 1 1v4.2M19.8 14.6v4.2a1 1 0 0 1-1 1h-4.2M9.4 19.8H5.2a1 1 0 0 1-1-1v-4.2" />
      )}
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      className="pl-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="m6.6 6.6 10.8 10.8M17.4 6.6 6.6 17.4" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      className="pl-chevron"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </svg>
  );
}

export function Player({ mediaType, id, season, episode }: PlayerProps) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [status, setStatus] = useState<PlayerStatus | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(true);
  const [resolution, setResolution] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [dragValue, setDragValue] = useState(0);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // En Android la pantalla completa la resuelve el sistema (barras + giro),
  // no la API del navegador.
  const [immersive, setImmersiveState] = useState(false);
  const android = isAndroid();
  const [volume, setVolume] = useState(sessionVolume);
  const [muted, setMuted] = useState(sessionMuted);
  const [ended, setEnded] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [nextIn, setNextIn] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const optionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const optionsPanelRef = useRef<HTMLDivElement | null>(null);
  const lastVolume = useRef(sessionVolume || 80);
  // Con un error en pantalla la superficie de mpv se encoge a cero: si no,
  // taparía el mensaje con un rectángulo negro.
  const fatal = useRef(false);
  // El contexto se arma con la ficha que ya llegó: la ref evita que un
  // `get_meta` tardío reinicie la reproducción por dependencia del efecto.
  const metaRef = useRef<Meta | null>(null);
  const tracksTimer = useRef<number | null>(null);
  const seekCommitted = useRef(false);
  const commitSeekRef = useRef<() => void>(() => {});
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const volumeTimer = useRef<number | null>(null);
  const volumeLatest = useRef(sessionVolume);
  const statusRef = useRef<PlayerStatus | null>(null);

  const pushLayout = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    if (fatal.current) {
      void api.videoLayout({ x: 0, y: 0, width: 0, height: 0 }).catch(() => {});
      return;
    }
    const rect = el.getBoundingClientRect();
    void api
      .videoLayout({
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const push = () => pushLayout();
    const frame = requestAnimationFrame(push);
    const observer = new ResizeObserver(push);
    observer.observe(el);
    window.addEventListener("resize", push);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", push);
    };
  }, [pushLayout]);

  const buildContext = useCallback((): PlayContext => {
    const m = metaRef.current;
    return {
      mediaId: id,
      mediaType,
      videoId: season != null && episode != null ? `${id}:${season}:${episode}` : null,
      name: m?.name ?? "",
      poster: m?.poster ?? null,
      backdrop: m?.background ?? null,
      season: season ?? null,
      episode: episode ?? null,
    };
  }, [id, mediaType, season, episode]);

  const loadTracks = useCallback(async () => {
    try {
      const list = await api.playerTracks();
      setTracks(list);
    } catch {
      // Sin archivo abierto todavía: la lista se queda como estaba.
    }
  }, []);

  const scheduleTracks = useCallback(() => {
    void loadTracks();
    if (tracksTimer.current !== null) window.clearTimeout(tracksTimer.current);
    tracksTimer.current = window.setTimeout(() => {
      tracksTimer.current = null;
      void loadTracks();
    }, TRACKS_RETRY_MS);
  }, [loadTracks]);

  useEffect(() => {
    return () => {
      if (tracksTimer.current !== null) window.clearTimeout(tracksTimer.current);
      tracksTimer.current = null;
      if (volumeTimer.current !== null) window.clearTimeout(volumeTimer.current);
      volumeTimer.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fatal.current = false;
    metaRef.current = null;
    setMeta(null);
    setStarting(true);
    setError("");
    setNotice("");
    setCandidates([]);
    setResolution("");
    setTracks([]);
    setEnded(false);
    setAutoNext(true);
    setNextIn(null);
    seekCommitted.current = false;

    // La carátula es decorativa: si el addon no responde, el vídeo sigue.
    api
      .getMeta({ mediaType, id })
      .then((data) => {
        if (cancelled) return;
        metaRef.current = data;
        setMeta(data);
      })
      .catch(() => {});

    const start = async () => {
      try {
        const list = await api.resolveStreams({ mediaType, id, season, episode });
        if (cancelled) return;
        setCandidates(list);

        const order = playbackOrder(list);
        if (order.length === 0) {
          throw new Error(
            list.length === 0
              ? "Ninguna fuente devolvió streams para este título."
              : "Las fuentes no ofrecen un stream que se pueda abrir.",
          );
        }

        // Se prueban los primeros por orden: si el enlace directo falla, entra
        // el torrent; si el torrent falla, el siguiente. Tres intentos como
        // mucho para no encadenar esperas.
        let lastError: unknown = null;
        for (const candidate of order.slice(0, 3)) {
          if (cancelled) return;
          try {
            // startAt 0: con contexto guardado Rust reanuda solo.
            await api.playCandidate(
              playbackArgs(candidate, { season, episode, startAt: 0, context: buildContext() }),
            );
            if (cancelled) return;
            setResolution(candidate.resolution ?? qualityOptionsFor(list)[0]?.[0] ?? "");
            setStarting(false);
            pushLayout();
            scheduleTracks();
            return;
          } catch (e) {
            lastError = e;
          }
        }

        throw lastError ?? new Error("Ninguna fuente pudo abrir el título.");
      } catch (e) {
        if (cancelled) return;
        fatal.current = true;
        setError(errorText(e));
        setStarting(false);
        pushLayout();
      }
    };

    void start();
    return () => {
      cancelled = true;
    };
  }, [mediaType, id, season, episode, attempt, pushLayout, buildContext, scheduleTracks]);

  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      try {
        const next = await api.playerStatus();
        if (!cancelled) {
          statusRef.current = next;
          setStatus(next);
        }
      } catch {
        // mpv tarda en contestar al arrancar: el siguiente tick lo recoge.
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, STATUS_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    // Contador de montajes en vez de mirar el DOM: React monta dos veces en
    // desarrollo y, al navegar, el nodo del reproductor puede seguir presente
    // un instante. Mirar `.player` hacía que mpv nunca se parara y el vídeo
    // siguiera reproduciéndose encima de otra pantalla.
    mounted += 1;
    return () => {
      mounted -= 1;
      if (mounted > 0) return;
      window.setTimeout(() => {
        if (mounted > 0) return;
        void api.stopPlayback().catch(() => {});
      }, 60);
    };
  }, []);

  useEffect(() => {
    if (android) return;
    const sync = () => setIsFullscreen(document.fullscreenElement !== null);
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [android]);

  // Al salir del reproductor se devuelve el teléfono a vertical y se muestran
  // otra vez las barras del sistema.
  useEffect(() => {
    if (!android) return;
    return () => {
      void setImmersive(false);
    };
  }, [android]);

  useEffect(() => {
    sessionVolume = volume;
  }, [volume]);

  useEffect(() => {
    sessionMuted = muted;
  }, [muted]);

  // El panel vive dentro del muelle, nunca encima del stage: la superficie de
  // mpv se pinta sobre el webview y taparía cualquier capa flotante.
  useEffect(() => {
    if (!optionsOpen) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (optionsPanelRef.current?.contains(target)) return;
      if (optionsButtonRef.current?.contains(target)) return;
      setOptionsOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOptionsOpen(false);
      optionsButtonRef.current?.focus();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [optionsOpen]);

  // Al abrir, el foco entra en el diálogo: Tab llega al selector de calidad sin
  // tener que recorrer todo el muelle.
  useEffect(() => {
    if (!optionsOpen) return;
    const frame = requestAnimationFrame(() => optionsPanelRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [optionsOpen]);

  const goBack = () => navigate(`/title/${encodeURIComponent(mediaType)}/${encodeURIComponent(id)}`);

  const control = (action: PlayerAction, value: number | null = null) => {
    setNotice("");
    void api.playerControl({ action, value }).catch((e: unknown) => setNotice(errorText(e)));
  };

  // Datos móviles: el motor de torrents seguiría bajando aunque el vídeo esté
  // pausado. Se pausa y se dice por qué; al volver el WiFi, el usuario decide
  // si sigue.
  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      try {
        const net = await api.netState();
        if (cancelled) return;
        if (!net.metered || net.allowMetered) return;
        const live = statusRef.current;
        if (!live?.active || live.paused) return;
        control("pause");
        setNotice(
          "Estás con datos móviles. La reproducción se pausó; actívalo en Ajustes para continuar.",
        );
      } catch {
        // Sin vigilancia de red no se puede afirmar que haya corte.
      }
    };

    void check();
    const timer = window.setInterval(() => {
      void check();
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const qualityOptions = useMemo(() => qualityOptionsFor(candidates), [candidates]);
  const audioTracks = useMemo(() => tracks.filter((t) => t.kind === "audio"), [tracks]);
  const subTracks = useMemo(() => tracks.filter((t) => t.kind === "sub"), [tracks]);
  const audioLang = status?.audioTrack?.toLowerCase() ?? "";
  const subLang = status?.subTrack?.toLowerCase() ?? "";
  const selectedAudio =
    audioTracks.find((t) => t.selected)?.id ??
    audioTracks.find((t) => t.lang?.toLowerCase() === audioLang)?.id ??
    audioTracks[0]?.id ??
    0;
  const selectedSub =
    subTracks.find((t) => t.selected)?.id ??
    subTracks.find((t) => t.lang?.toLowerCase() === subLang)?.id ??
    0;

  // El botón de "siguiente" solo aparece si la ficha trae otro episodio después.
  const nextEpisode = useMemo(() => {
    if (!meta || season == null || episode == null) return null;
    const following = meta.videos
      .filter((video) => video.season != null && video.episode != null)
      .filter(
        (video) =>
          (video.season ?? 0) > season ||
          ((video.season ?? 0) === season && (video.episode ?? 0) > episode),
      )
      .sort(
        (a, b) =>
          (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0),
      )[0];
    if (!following || following.episode == null) return null;
    return { season: following.season ?? season, episode: following.episode };
  }, [meta, season, episode]);

  const metaLine = [
    season != null && episode != null ? `T${season} · E${episode}` : null,
    meta?.releaseInfo ?? meta?.year ?? null,
    meta?.genres?.[0] ?? null,
    meta?.imdbRating ?? null,
  ]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" · ");

  const duration = status?.duration ?? 0;
  const livePosition = status?.position ?? 0;
  const position = isSeeking ? dragValue : livePosition;
  const paused = status?.paused ?? false;
  const buffering = status !== null && status.bufferSeconds < 2;
  const showInfo = starting || !status?.active;
  const showStageInfo = showInfo && !ended;
  const art = meta?.background ?? meta?.poster ?? "";
  const canSeek = Boolean(status?.active) && duration > 0;
  const subsOn = selectedSub !== 0;

  const progress = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;

  // El final se detecta con el estado real de mpv: al llegar al último segundo
  // se queda latched aunque mpv cierre el archivo.
  useEffect(() => {
    if (starting || error) return;
    if (duration <= 0) return;

    // Se comprueba antes de `active`: algunos reproductores cierran el archivo
    // al llegar al final y el último estado útil sigue siendo position=duration.
    if (livePosition >= duration - 0.75) {
      setEnded(true);
      return;
    }
    if (!status?.active) return;
    if (livePosition < duration - 3) {
      setEnded(false);
      setNextIn(null);
      // Si había cancelado el siguiente, al rebobinar se vuelve a ofrecer.
      setAutoNext(true);
    }
  }, [status, starting, error, duration, livePosition]);

  const commitSeek = () => {
    if (!isSeeking || seekCommitted.current) return;
    seekCommitted.current = true;
    setIsSeeking(false);
    const ceiling = duration > 0 ? duration : dragValue;
    control("seek", Math.max(0, Math.min(ceiling, dragValue)));
  };
  commitSeekRef.current = commitSeek;

  // Si el puntero se suelta fuera del slider, el commit del input no llega:
  // se escucha en ventana mientras dura el arrastre.
  useEffect(() => {
    if (!isSeeking) return;
    const onUp = () => commitSeekRef.current();
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [isSeeking]);

  const seekBy = (delta: number) => {
    if (!status?.active) return;
    const ceiling = duration > 0 ? duration : livePosition + Math.abs(delta);
    control("seek", Math.max(0, Math.min(ceiling, livePosition + delta)));
  };

  const sendVolume = (value: number) => {
    volumeLatest.current = value;
    if (volumeTimer.current !== null) return;
    volumeTimer.current = window.setTimeout(() => {
      volumeTimer.current = null;
      control("volume", volumeLatest.current);
    }, 50);
  };

  const applyVolume = (value: number) => {
    const next = Math.max(0, Math.min(100, Math.round(value)));
    setVolume(next);
    if (next > 0) lastVolume.current = next;
    if (next > 0 && muted) {
      setMuted(false);
      control("mute", 0);
    }
    if (next === 0) setMuted(true);
    sendVolume(next);
  };

  const toggleMute = () => {
    if (!status?.active) return;
    const next = !muted;
    setMuted(next);
    if (next) {
      control("mute", 1);
      return;
    }
    if (volume === 0) {
      const restored = lastVolume.current || 80;
      setVolume(restored);
      control("volume", restored);
    }
    control("mute", 0);
  };

  const playNext = () => {
    if (!nextEpisode) return;
    navigate(
      `/watch/${encodeURIComponent(mediaType)}/${encodeURIComponent(id)}/${nextEpisode.season}/${nextEpisode.episode}`,
    );
  };

  const switchTrack = async (kind: TrackKind, trackId: number) => {
    setNotice("");
    try {
      await api.setPlayerTrack({ kind, id: trackId });
      await loadTracks();
    } catch (e) {
      setNotice(errorText(e));
    }
  };

  const toggleSubs = () => {
    if (subTracks.length === 0) return;
    if (subsOn) {
      void switchTrack("sub", 0);
      return;
    }
    const first = subTracks[0];
    if (first) void switchTrack("sub", first.id);
  };

  const switchResolution = async (next: string) => {
    if (!next || next === resolution) return;
    const target = candidates.find((c) => isPlayable(c) && c.resolution === next);
    if (!target) return;

    const previous = resolution;
    setResolution(next);
    setError("");
    fatal.current = false;
    setStarting(true);

    try {
      await api.playCandidate(
        playbackArgs(target, {
          season,
          episode,
          startAt: livePosition,
          context: buildContext(),
        }),
      );
      pushLayout();
      scheduleTracks();
    } catch (e) {
      fatal.current = true;
      setResolution(previous);
      setError(errorText(e));
      pushLayout();
    } finally {
      setStarting(false);
    }
  };

  const toggleFullscreen = () => {
    if (android) {
      const next = !immersive;
      setImmersiveState(next);
      void setImmersive(next);
      return;
    }
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  };

  const replay = () => {
    setEnded(false);
    setAutoNext(false);
    setNextIn(null);
    seekCommitted.current = false;
    control("seek", 0);
    control("resume");
  };

  // Maratón: cuenta atrás visible y cancelable. El siguiente episodio no
  // arranca a espaldas del usuario.
  useEffect(() => {
    if (!ended || !nextEpisode || !autoNext || error || starting) {
      setNextIn(null);
      return;
    }

    setNextIn(AUTO_NEXT_SECONDS);
    const tick = window.setInterval(() => {
      setNextIn((current) => (current === null ? null : Math.max(0, current - 1)));
    }, 1000);
    const go = window.setTimeout(() => {
      playNext();
    }, AUTO_NEXT_SECONDS * 1000);

    return () => {
      window.clearInterval(tick);
      window.clearTimeout(go);
    };
    // `playNext` se rearma con el mismo render que `nextEpisode`; incluir la
    // función reiniciaría la cuenta atrás en cada tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, nextEpisode, autoNext, error, starting]);

  keyHandlerRef.current = (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!status?.active) return;

    switch (event.key) {
      case " ":
      case "k":
        if (event.key === " " && target?.closest("button")) return;
        event.preventDefault();
        control(paused ? "resume" : "pause");
        break;
      case "ArrowLeft":
        event.preventDefault();
        seekBy(event.shiftKey ? -SKIP_LONG : -SKIP_SHORT);
        break;
      case "ArrowRight":
        event.preventDefault();
        seekBy(event.shiftKey ? SKIP_LONG : SKIP_SHORT);
        break;
      case "j":
        seekBy(-SKIP_SHORT);
        break;
      case "l":
        seekBy(SKIP_SHORT);
        break;
      case "m":
        toggleMute();
        break;
      case "f":
        toggleFullscreen();
        break;
      case "c":
        toggleSubs();
        break;
      default:
        return;
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keyHandlerRef.current(event);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="player lg-player">
      <div
        className="lg-ambient"
        style={art ? { backgroundImage: `url("${art}")` } : undefined}
        aria-hidden="true"
      />

      <header className="lg-top">
        <button
          type="button"
          className="lg-back"
          onClick={goBack}
          aria-label="Volver a la ficha"
        >
          <BackIcon />
        </button>

        <div className="lg-now">
          <p className="lg-now__title">
            {meta?.name || (status?.active ? "Reproduciendo" : "Cargando…")}
          </p>
          <p className="lg-now__meta">{metaLine || "Reproducción"}</p>
        </div>

        <div className="lg-top__right">
          {buffering && status?.active && !starting ? (
            <span className="lg-buffering" role="status">
              <span className="lg-buffering__spinner" aria-hidden="true" />
              <span>Cargando…</span>
            </span>
          ) : null}

          {!showInfo && !error && !ended ? (
            <button
              type="button"
              ref={optionsButtonRef}
              className="lg-options"
              onClick={() => setOptionsOpen((open) => !open)}
              aria-expanded={optionsOpen}
              aria-controls={optionsOpen ? "lg-options" : undefined}
              aria-haspopup="dialog"
              aria-label="Opciones de reproducción"
            >
              <OptionsIcon />
              <span>Opciones</span>
            </button>
          ) : null}
        </div>
      </header>

      <div className="lg-stage" ref={stageRef}>
        {art ? <img className="lg-stage__art" src={art} alt="" aria-hidden="true" /> : null}

        {error ? (
          <div className="lg-stage__state">
            <p className="lg-stage__title">No se pudo reproducir</p>
            <p className="lg-stage__status">{error}</p>
            <div className="lg-stage__actions">
              <button
                type="button"
                className="lg-stage__btn lg-stage__btn--primary"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Reintentar
              </button>
              <button type="button" className="lg-stage__btn" onClick={goBack}>
                Volver
              </button>
            </div>
          </div>
        ) : showStageInfo ? (
          <div className="lg-stage__state">
            {meta?.logo ? (
              <img className="lg-stage__logo" src={meta.logo} alt={meta.name} />
            ) : (
              <p className="lg-stage__title">{meta?.name ?? "Cargando…"}</p>
            )}
            <p className="lg-stage__status">
              {starting
                ? "Buscando fuentes y arrancando el torrent…"
                : "Preparando la imagen…"}
            </p>
          </div>
        ) : null}
      </div>

      {!error && (!showInfo || ended) ? (
      <div className="lg-deck">
        {ended && !error ? (
          <div className="lg-ended" role="dialog" aria-label="Fin de la reproducción">
            <div className="lg-ended__text">
              <p className="lg-ended__title">
                {nextEpisode ? "Siguiente episodio" : "Fin de la reproducción"}
              </p>
              <p className="lg-ended__sub">
                {nextEpisode
                  ? `T${nextEpisode.season} · E${nextEpisode.episode}`
                  : meta?.name || "Cinevia"}
              </p>
            </div>
            <div className="lg-ended__actions">
              {nextEpisode ? (
                <button
                  type="button"
                  className="lg-stage__btn lg-stage__btn--primary"
                  onClick={playNext}
                >
                  Reproducir siguiente
                </button>
              ) : (
                <button
                  type="button"
                  className="lg-stage__btn lg-stage__btn--primary"
                  onClick={replay}
                >
                  Repetir
                </button>
              )}
              {nextEpisode && autoNext && nextIn !== null ? (
                <span className="lg-ended__count" role="status">
                  En {nextIn} s
                </span>
              ) : null}
              {nextEpisode && autoNext ? (
                <button
                  type="button"
                  className="lg-stage__btn"
                  onClick={() => setAutoNext(false)}
                >
                  Cancelar
                </button>
              ) : null}
              <button type="button" className="lg-stage__btn" onClick={goBack}>
                Volver a la ficha
              </button>
            </div>
          </div>
        ) : null}

        {optionsOpen && !ended ? (
          <div
            className="lg-sheet"
            id="lg-options"
            ref={optionsPanelRef}
            role="dialog"
            aria-labelledby="lg-options-title"
            tabIndex={-1}
          >
            <div className="lg-sheet__head">
              <div>
                <p className="lg-sheet__title" id="lg-options-title">
                  Ajustes de reproducción
                </p>
                <p className="lg-sheet__sub">Calidad, audio, subtítulos y sonido</p>
              </div>
              <button
                type="button"
                className="lg-sheet__close"
                onClick={() => {
                  setOptionsOpen(false);
                  optionsButtonRef.current?.focus();
                }}
                aria-label="Cerrar opciones"
              >
                <CloseIcon />
              </button>
            </div>

            <div className="lg-sheet__grid">
              <label className="lg-field">
                <span className="lg-field__label">Calidad</span>
                <span className="lg-select">
                  <select
                    value={resolution}
                    disabled={qualityOptions.length === 0}
                    aria-label="Calidad del torrent"
                    onChange={(e) => {
                      void switchResolution(e.target.value);
                    }}
                  >
                    {qualityOptions.length === 0 ? <option value="">Auto</option> : null}
                    {qualityOptions.map(([res, count]) => (
                      <option key={res} value={res}>
                        {`${res} · ${count} ${count === 1 ? "fuente" : "fuentes"}`}
                      </option>
                    ))}
                  </select>
                  <ChevronIcon />
                </span>
              </label>

              <label className="lg-field">
                <span className="lg-field__label">Audio</span>
                <span className="lg-select">
                  <select
                    value={selectedAudio}
                    disabled={audioTracks.length === 0}
                    aria-label="Pista de audio"
                    onChange={(e) => {
                      void switchTrack("audio", Number(e.target.value));
                    }}
                  >
                    {audioTracks.length === 0 ? <option value={0}>Auto</option> : null}
                    {audioTracks.map((track) => (
                      <option key={track.id} value={track.id}>
                        {audioLabel(track)}
                      </option>
                    ))}
                  </select>
                  <ChevronIcon />
                </span>
              </label>

              <label className="lg-field">
                <span className="lg-field__label">Subtítulos</span>
                <span className="lg-select">
                  <select
                    value={selectedSub}
                    disabled={subTracks.length === 0}
                    aria-label="Subtítulos"
                    onChange={(e) => {
                      void switchTrack("sub", Number(e.target.value));
                    }}
                  >
                    <option value={0}>Sin subtítulos</option>
                    {subTracks.map((track) => (
                      <option key={track.id} value={track.id}>
                        {subLabel(track)}
                      </option>
                    ))}
                  </select>
                  <ChevronIcon />
                </span>
              </label>
            </div>

            <div className="lg-sheet__row">
              <button
                type="button"
                className={subsOn ? "lg-cc is-on" : "lg-cc"}
                onClick={toggleSubs}
                disabled={subTracks.length === 0}
                aria-pressed={subsOn}
                aria-label={subsOn ? "Desactivar subtítulos" : "Activar subtítulos"}
              >
                CC
              </button>

              <div className="lg-volume-slider">
                <VolumeIcon muted={muted} />
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={volume}
                  disabled={!status?.active}
                  aria-label="Volumen"
                  aria-valuetext={`${volume}%`}
                  onChange={(e) => applyVolume(Number(e.target.value))}
                />
              </div>

              <div className="lg-skip">
                <button
                  type="button"
                  onClick={() => seekBy(-SKIP_LONG)}
                  disabled={!canSeek}
                  aria-label="Retroceder 30 segundos"
                  title="Retroceder 30 segundos"
                >
                  <SkipIcon seconds={SKIP_LONG} direction="back" />
                </button>
                <button
                  type="button"
                  onClick={() => seekBy(-SKIP_SHORT)}
                  disabled={!canSeek}
                  aria-label="Retroceder 10 segundos"
                  title="Retroceder 10 segundos"
                >
                  <SkipIcon seconds={SKIP_SHORT} direction="back" />
                </button>
                <button
                  type="button"
                  onClick={() => seekBy(SKIP_SHORT)}
                  disabled={!canSeek}
                  aria-label="Avanzar 10 segundos"
                  title="Avanzar 10 segundos"
                >
                  <SkipIcon seconds={SKIP_SHORT} direction="forward" />
                </button>
              </div>

              {nextEpisode ? (
                <button type="button" className="lg-next" onClick={playNext}>
                  <NextIcon />
                  <span>Siguiente</span>
                </button>
              ) : null}
            </div>

            <p className="lg-sheet__hint">
              Atajos: Espacio pausa · ←/→ 10 s · M silencio · F pantalla completa
            </p>
          </div>
        ) : null}

        {notice ? (
          <p className="lg-notice" role="alert">
            {notice}
          </p>
        ) : null}

        <div className="lg-dock">
          <button
            type="button"
            className="lg-icon lg-skipbtn"
            onClick={() => seekBy(-SKIP_SHORT)}
            disabled={!canSeek}
            aria-label="Retroceder 10 segundos"
            title="Retroceder 10 segundos"
          >
            <SkipIcon seconds={SKIP_SHORT} direction="back" />
          </button>

          <button
            type="button"
            className="lg-play"
            onClick={() => control(paused ? "resume" : "pause")}
            disabled={!status?.active}
            aria-label={paused ? "Reproducir" : "Pausar"}
          >
            <PlayPauseIcon paused={paused} />
          </button>

          <button
            type="button"
            className="lg-icon lg-skipbtn"
            onClick={() => seekBy(SKIP_SHORT)}
            disabled={!canSeek}
            aria-label="Avanzar 10 segundos"
            title="Avanzar 10 segundos"
          >
            <SkipIcon seconds={SKIP_SHORT} direction="forward" />
          </button>

          <span className="lg-time">{clock(position)}</span>

          <div className="lg-seek-wrap">
            <input
              className="lg-seek"
              type="range"
              min={0}
              max={duration > 0 ? duration : 0}
              step={0.5}
              value={duration > 0 ? Math.min(position, duration) : 0}
              disabled={!canSeek}
              aria-label="Progreso de la reproducción"
              aria-valuetext={`${clock(position)} de ${clock(duration)}`}
              style={{ "--lg-fill": `${progress}%` } as CSSProperties}
              onChange={(e) => {
                const next = Number(e.target.value);
                seekCommitted.current = false;
                setIsSeeking(true);
                setDragValue(next);
              }}
              onPointerUp={commitSeek}
              onPointerCancel={commitSeek}
              onKeyUp={commitSeek}
              onBlur={commitSeek}
            />
          </div>

          <span className="lg-time lg-time--total">{clock(duration)}</span>

          <span className="lg-dock__rule" aria-hidden="true" />

          <div className="lg-volume">
            <button
              type="button"
              className="lg-icon"
              onClick={toggleMute}
              disabled={!status?.active}
              aria-label={muted ? "Activar sonido" : "Silenciar"}
              aria-pressed={muted}
            >
              <VolumeIcon muted={muted} />
            </button>
            <input
              className="lg-vol"
              type="range"
              min={0}
              max={100}
              step={1}
              value={volume}
              disabled={!status?.active}
              aria-label="Volumen"
              aria-valuetext={`${volume}%`}
              onChange={(e) => applyVolume(Number(e.target.value))}
            />
          </div>

          <button
            type="button"
            className="lg-icon"
            onClick={toggleFullscreen}
            aria-label={
              (android ? immersive : isFullscreen)
                ? "Salir de pantalla completa"
                : "Pantalla completa"
            }
          >
            <FullscreenIcon active={android ? immersive : isFullscreen} />
          </button>

          {nextEpisode ? (
            <button
              type="button"
              className="lg-icon lg-next-dock"
              onClick={playNext}
              aria-label="Siguiente episodio"
              title="Siguiente episodio"
            >
              <NextIcon />
            </button>
          ) : null}
        </div>
      </div>
      ) : null}
    </div>
  );
}
