import { invoke } from "@tauri-apps/api/core";
import type {
  AddonInfo,
  Candidate,
  CatalogRef,
  ContinueItem,
  DownloadRow,
  Meta,
  NetState,
  PlayContext,
  PlayResult,
  PlayerStatus,
  Preview,
  Progress,
  Row,
  Settings,
  Track,
  WatchItem,
} from "./types";

/** Error de IPC con mensaje legible: la UI nunca pinta un objeto de Rust crudo. */
export class ApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiError";
  }
}

const NO_TAURI = "Ejecuta `npm run tauri dev` para usar la app.";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Normaliza cualquier rechazo (string de Rust, Error, objeto) a texto. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (e && typeof e === "object") {
    const maybe = e as { message?: unknown };
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Error inesperado.";
}

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!isTauri()) throw new ApiError(NO_TAURI);
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new ApiError(errorText(e));
  }
}

export type GetCatalogArgs = {
  addonId: number;
  mediaType: string;
  catalogId: string;
  extra: string | null;
};

export type ResolveStreamsArgs = {
  mediaType: string;
  id: string;
  /** null en películas: el motor solo filtra episodios en series. */
  season: number | null;
  episode: number | null;
};

export type PlayCandidateArgs = {
  hash: string;
  fileIdx: number | null;
  fileName: string;
  season: number | null;
  episode: number | null;
  startAt: number;
  /** Con contexto, Rust guarda el punto de reanudación y alimenta "Continuar". */
  context: PlayContext | null;
  /** Enlace directo: mpv lo abre tal cual, sin motor de torrents. */
  url?: string | null;
  /** Cabeceras que exige el hoster (`proxyHeaders.request`). */
  headers?: [string, string][] | null;
};

export type PlayerAction = "pause" | "resume" | "seek" | "volume" | "mute";

export type VideoLayoutArgs = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type QueueDownloadArgs = {
  mediaId: string;
  videoId: string | null;
  title: string;
  season: number | null;
  episode: number | null;
  hash: string;
  /** El motor descarga un archivo concreto del torrent: sin índice no hay trabajo. */
  fileIdx: number;
  sizeBytes: number;
};

export type QueueSeasonArgs = {
  mediaId: string;
  mediaType: string;
  title: string;
  season: number;
  episodes: { videoId: string | null; episode: number }[];
};

export type WatchlistToggleArgs = {
  mediaId: string;
  mediaType: string;
  name: string;
  poster: string | null;
  backdrop: string | null;
  releaseInfo: string | null;
};

export type TrackKind = "audio" | "sub";

/** Barras del sistema en píxeles CSS (Android). En escritorio todo va a cero. */
export type Insets = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

// --- Implementaciones. Se declaran una vez y se exportan con los dos nombres,
// --- porque las vistas antiguas siguen llamando a las claves snake_case.

const listAddons = (): Promise<AddonInfo[]> => call<AddonInfo[]>("list_addons");

const addAddon = (url: string): Promise<AddonInfo> => call<AddonInfo>("add_addon", { url });

const removeAddon = (id: number): Promise<null> => call<null>("remove_addon", { id });

const listCatalogs = (): Promise<CatalogRef[]> => call<CatalogRef[]>("list_catalogs");

const homeRows = (): Promise<Row[]> => call<Row[]>("home_rows");

const getCatalog = (args: GetCatalogArgs): Promise<Preview[]> =>
  call<Preview[]>("get_catalog", {
    addonId: args.addonId,
    mediaType: args.mediaType,
    catalogId: args.catalogId,
    extra: args.extra,
  });

const getMeta = (args: { mediaType: string; id: string }): Promise<Meta> =>
  call<Meta>("get_meta", { mediaType: args.mediaType, id: args.id });

const searchTitles = (query: string): Promise<Preview[]> =>
  call<Preview[]>("search_titles", { query });

const resolveStreams = (args: ResolveStreamsArgs): Promise<Candidate[]> =>
  call<Candidate[]>("resolve_streams", {
    mediaType: args.mediaType,
    id: args.id,
    season: args.season,
    episode: args.episode,
  });

const playCandidate = (args: PlayCandidateArgs): Promise<PlayResult> =>
  call<PlayResult>("play_candidate", {
    hash: args.hash,
    fileIdx: args.fileIdx,
    fileName: args.fileName,
    season: args.season,
    episode: args.episode,
    startAt: args.startAt,
    context: args.context,
    url: args.url ?? null,
    headers: args.headers ?? null,
  });

/** Coloca la superficie de mpv encima del webview, en píxeles CSS de la ventana. */
const videoLayout = (args: VideoLayoutArgs): Promise<null> =>
  call<null>("video_layout", {
    x: args.x,
    y: args.y,
    width: args.width,
    height: args.height,
  });

const playerStatus = (): Promise<PlayerStatus> => call<PlayerStatus>("player_status");

const playerControl = (args: {
  action: PlayerAction;
  value: number | null;
}): Promise<null> => call<null>("player_control", { action: args.action, value: args.value });

const stopPlayback = (): Promise<null> => call<null>("stop_playback");

const queueDownload = (args: QueueDownloadArgs): Promise<number> =>
  call<number>("queue_download", {
    mediaId: args.mediaId,
    videoId: args.videoId,
    title: args.title,
    season: args.season,
    episode: args.episode,
    hash: args.hash,
    fileIdx: args.fileIdx,
    sizeBytes: args.sizeBytes,
  });

const queueSeason = (args: QueueSeasonArgs): Promise<number> =>
  call<number>("queue_season", {
    mediaId: args.mediaId,
    mediaType: args.mediaType,
    title: args.title,
    season: args.season,
    episodes: args.episodes,
  });

const listDownloads = (): Promise<DownloadRow[]> => call<DownloadRow[]>("list_downloads");

const removeDownload = (id: number): Promise<null> => call<null>("remove_download", { id });

const getSettings = (): Promise<Settings> => call<Settings>("get_settings");

const setSetting = (args: { key: string; value: string }): Promise<null> =>
  call<null>("set_setting", { key: args.key, value: args.value });

const netState = (): Promise<NetState> => call<NetState>("net_state");

/** Barras del sistema: el webview de Android va a sangre. */
const appInsets = (): Promise<Insets> => call<Insets>("app_insets");

/** Pantalla completa nativa (barras ocultas + giro a horizontal). */
const appFullscreen = (active: boolean): Promise<null> =>
  call<null>("app_fullscreen", { active });

const getProgress = (args: {
  mediaId: string;
  videoId: string | null;
}): Promise<Progress | null> =>
  call<Progress | null>("get_progress", { mediaId: args.mediaId, videoId: args.videoId });

const listContinue = (): Promise<ContinueItem[]> => call<ContinueItem[]>("list_continue");

/** Devuelve el estado nuevo: `true` = el título está dentro de la lista. */
const watchlistToggle = async (args: WatchlistToggleArgs): Promise<boolean> => {
  const next = await call<boolean>("watchlist_toggle", {
    mediaId: args.mediaId,
    mediaType: args.mediaType,
    name: args.name,
    poster: args.poster,
    backdrop: args.backdrop,
    releaseInfo: args.releaseInfo,
  });
  // Las tarjetas viven en varias filas: un solo evento evita estados viejos.
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("cinevia:watchlist", {
        detail: { mediaId: args.mediaId, inList: next },
      }),
    );
  }
  return next;
};

const watchlistHas = (args: { mediaId: string }): Promise<boolean> =>
  call<boolean>("watchlist_has", { mediaId: args.mediaId });

const listWatchlist = (): Promise<WatchItem[]> => call<WatchItem[]>("list_watchlist");

/** Las pistas existen solo cuando mpv ha abierto el archivo: lista vacía antes. */
const playerTracks = (): Promise<Track[]> => call<Track[]>("player_tracks");

/** `id: 0` desactiva la pista (sin subtítulos, audio por defecto). */
const setPlayerTrack = (args: { kind: TrackKind; id: number }): Promise<null> =>
  call<null>("set_player_track", { kind: args.kind, id: args.id });

export const api = {
  listAddons,
  addAddon,
  removeAddon,
  listCatalogs,
  homeRows,
  getCatalog,
  getMeta,
  searchTitles,
  resolveStreams,
  playCandidate,
  videoLayout,
  playerStatus,
  playerControl,
  stopPlayback,
  queueDownload,
  queueSeason,
  listDownloads,
  removeDownload,
  getSettings,
  setSetting,
  netState,
  appInsets,
  appFullscreen,
  getProgress,
  listContinue,
  watchlistToggle,
  watchlistHas,
  listWatchlist,
  playerTracks,
  setPlayerTrack,

  // Alias heredados: Home y Browse ya están escritos contra estos nombres.
  list_addons: listAddons,
  add_addon: addAddon,
  remove_addon: removeAddon,
  list_catalogs: listCatalogs,
  home_rows: homeRows,
  get_catalog: getCatalog,
  get_meta: getMeta,
  search_titles: searchTitles,
  get_settings: getSettings,
  set_setting: setSetting,
  net_state: netState,
};
