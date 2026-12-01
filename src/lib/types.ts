// Contrato de datos con el núcleo Rust. Los nombres siguen el `serde(rename_all
// = "camelCase")` de los modelos, así que lo que llega por IPC encaja tal cual.

export type Preview = {
  id: string;
  type: string;
  name: string;
  poster?: string;
  posterShape?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  genres?: string[];
  addonId?: number;
  /** UI: porcentaje visto en las filas de "Continuar viendo". */
  progress?: number;
};

export type Video = {
  id: string;
  name?: string;
  season?: number;
  episode?: number;
  thumbnail?: string;
  overview?: string;
  released?: string;
};

export type Meta = Preview & {
  runtime?: string;
  year?: string;
  cast?: string[];
  director?: string[];
  videos: Video[];
};

export type Row = {
  key: string;
  title: string;
  items: Preview[];
};

export type CatalogRef = {
  addonId: number;
  addonName: string;
  type: string;
  id: string;
  name: string;
  extra: string[];
  /** Extras que el catálogo exige; enviarlos con otro valor devuelve vacío. */
  required: string[];
  /** Valores admitidos por `genre`; en el catálogo `year` son años. */
  genreOptions: string[];
};

export type AddonInfo = {
  id: number;
  url: string;
  name: string;
  version?: string;
  logo?: string;
  mediaTypes: string[];
  catalogCount: number;
  hasStreams: boolean;
};

export type Settings = {
  locale: string;
  audioLang: string;
  subLang: string;
  allowMetered: boolean;
  downloadDir: string;
  /** "2160p" | "1440p" | "1080p" | "720p" | "480p". */
  resolution: string;
  listenIncoming: boolean;
};

export type NetState = {
  online: boolean;
  metered: boolean;
  allowMetered: boolean;
};

/** Un release ya puntuado por el motor: lo que la UI enseña y lo que mpv abre. */
export type Candidate = {
  id: string;
  kind: "torrent" | "http";
  infoHash?: string;
  fileIdx?: number;
  url?: string;
  label: string;
  source: string;
  resolution?: string;
  quality?: string;
  languages: string[];
  seeders?: number;
  sizeBytes?: number;
  cached: boolean;
  /** `behaviorHints.bingeGroup`: el mismo release entre episodios. */
  bingeGroup?: string;
  /** `behaviorHints.videoSize`. */
  videoSize?: number;
  /** `behaviorHints.proxyHeaders.request`: cabeceras que exige el hoster. */
  headers?: [string, string][];
  score: number;
  reasons: string[];
};

export type PlayResult = {
  url: string;
  file: string;
  size: number;
  key: string;
};

export type PlayerStatus = {
  active: boolean;
  position: number;
  duration: number;
  paused: boolean;
  title?: string;
  audioTrack?: string;
  subTrack?: string;
  bufferSeconds: number;
};

export type DownloadRow = {
  id: number;
  mediaId: string;
  videoId?: string;
  title: string;
  season?: number;
  episode?: number;
  state: string;
  bytesDone: number;
  sizeBytes: number;
  path?: string;
  error?: string;
};

/** Contexto que el motor guarda con la reproducción: de aquí salen las filas
 *  de "Continuar viendo". Rust manda `null` en los campos ausentes. */
export type PlayContext = {
  mediaId: string;
  mediaType: string;
  videoId?: string | null;
  name: string;
  poster?: string | null;
  backdrop?: string | null;
  season?: number | null;
  episode?: number | null;
};

export type Progress = {
  mediaId: string;
  videoId?: string | null;
  position: number;
  duration: number;
};

export type ContinueItem = {
  mediaId: string;
  mediaType: string;
  name: string;
  poster?: string;
  backdrop?: string;
  position: number;
  duration: number;
  season?: number;
  episode?: number;
  videoId?: string;
};

export type WatchItem = {
  mediaId: string;
  mediaType: string;
  name: string;
  poster?: string;
  backdrop?: string;
  releaseInfo?: string;
  addedAt: number;
};

/** Pista que mpv tiene abierta para el archivo en curso. */
export type Track = {
  id: number;
  kind: "audio" | "sub";
  lang?: string;
  title?: string;
  codec?: string;
  selected: boolean;
};
