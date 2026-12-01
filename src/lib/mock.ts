/**
 * Puente falso para trabajar la interfaz en el navegador sin el motor Rust.
 * Solo se carga en desarrollo cuando la URL lleva `?mock` (ver main.tsx);
 * en el build de producción Vite elimina esta rama.
 */

const poster = (id: string) => `https://images.metahub.space/poster/medium/${id}/img`;
const backdrop = (id: string) => `https://images.metahub.space/background/large/${id}/img`;

type Seed = [id: string, name: string, year: string, type?: string];

const MOVIES: Seed[] = [
  ["tt15239678", "Dune: Parte Dos", "2024"],
  ["tt10366206", "John Wick: Capítulo 4", "2023"],
  ["tt1877830", "The Batman", "2022"],
  ["tt4154796", "Avengers: Endgame", "2019"],
  ["tt0816692", "Interstellar", "2014"],
  ["tt1375666", "Inception", "2010"],
  ["tt6263850", "Deadpool & Wolverine", "2024"],
  ["tt10872600", "Spider-Man: No Way Home", "2021"],
  ["tt15398776", "Oppenheimer", "2023"],
  ["tt0133093", "The Matrix", "1999"],
  ["tt1160419", "Dune", "2021"],
  ["tt1745960", "Top Gun: Maverick", "2022"],
  ["tt0111161", "Cadena perpetua", "1994"],
  ["tt0068646", "El padrino", "1972"],
  ["tt0468569", "El caballero oscuro", "2008"],
  ["tt0109830", "Forrest Gump", "1994"],
  ["tt0137523", "El club de la lucha", "1999"],
  ["tt0110912", "Pulp Fiction", "1994"],
  ["tt0120737", "El señor de los anillos: La comunidad", "2001"],
  ["tt0167260", "El señor de los anillos: El retorno del rey", "2003"],
  ["tt0172495", "Gladiator", "2000"],
  ["tt0407887", "Infiltrados", "2006"],
  ["tt0482571", "El truco final", "2006"],
  ["tt1345836", "El caballero oscuro: La leyenda renace", "2012"],
  ["tt0361748", "Malditos bastardos", "2009"],
  ["tt0993846", "El lobo de Wall Street", "2013"],
  ["tt2582802", "Whiplash", "2014"],
  ["tt7286456", "Joker", "2019"],
  ["tt6751668", "Parásitos", "2019"],
  ["tt0110413", "León, el profesional", "1994"],
];

const SERIES: Seed[] = [
  ["tt0903747", "Breaking Bad", "2008", "series"],
  ["tt4574334", "Stranger Things", "2016", "series"],
  ["tt13443470", "Wednesday", "2022", "series"],
  ["tt3581920", "The Last of Us", "2023", "series"],
  ["tt10919420", "El Juego del Calamar", "2021", "series"],
  ["tt5180504", "The Witcher", "2019", "series"],
  ["tt11126994", "Arcane", "2021", "series"],
  ["tt2442560", "Peaky Blinders", "2013", "series"],
  ["tt0944947", "Juego de tronos", "2011", "series"],
  ["tt1475582", "Sherlock", "2010", "series"],
  ["tt0306414", "The Wire", "2002", "series"],
  ["tt0141842", "Los Soprano", "1999", "series"],
  ["tt0386676", "The Office", "2005", "series"],
  ["tt0773262", "Dexter", "2006", "series"],
  ["tt0475784", "Westworld", "2016", "series"],
  ["tt2085059", "Black Mirror", "2011", "series"],
  ["tt2356777", "True Detective", "2014", "series"],
  ["tt1190634", "The Boys", "2019", "series"],
  ["tt6468322", "La casa de papel", "2017", "series"],
  ["tt5753856", "Dark", "2017", "series"],
  ["tt0384766", "Roma", "2005", "series"],
  ["tt3032476", "Better Call Saul", "2015", "series"],
  ["tt5071412", "Ozark", "2017", "series"],
  ["tt0411008", "Perdidos", "2004", "series"],
];

const ANIME: Seed[] = [
  ["kitsu:7442", "Attack on Titan", "2013"],
  ["kitsu:11469", "Boku no Hero Academia", "2016"],
  ["kitsu:10740", "One Punch Man", "2015"],
  ["kitsu:1376", "Death Note", "2006"],
  ["kitsu:3936", "Fullmetal Alchemist: Brotherhood", "2009"],
  ["kitsu:11614", "Kimi no Na wa.", "2016"],
  ["kitsu:6448", "Hunter x Hunter (2011)", "2011"],
  ["kitsu:41370", "Kimetsu no Yaiba", "2019"],
  ["kitsu:12268", "Boku no Hero Academia 2", "2017"],
  ["kitsu:13881", "Boku no Hero Academia 3", "2018"],
];

/** Los catálogos reales filtran por `genre` en el servidor; el mock también. */
const GENRE_POOL = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Drama",
  "Fantasy",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
];

function hashOf(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash;
}

function genresFor(id: string): string[] {
  // El sufijo numérico del id reparte mejor que el hash de la cadena: con doce
  // títulos de prueba, todos los chips tienen algo.
  const numeric = Number.parseInt(id.replace(/\D/g, ""), 10);
  const seed = Number.isFinite(numeric) ? numeric : hashOf(id);
  return [GENRE_POOL[seed % GENRE_POOL.length], GENRE_POOL[(seed + 4) % GENRE_POOL.length]];
}

function animePreview([id, name, year]: Seed) {
  const numeric = id.split(":")[1] ?? "0";
  return {
    id,
    type: "anime",
    name,
    poster: `https://media.kitsu.app/anime/poster_images/${numeric}/medium.jpg`,
    background: `https://media.kitsu.app/anime/cover_images/${numeric}/original.jpg`,
    releaseInfo: year,
    imdbRating: "",
    genres: genresFor(id),
  };
}

function preview([id, name, year, type]: Seed) {
  const detail = DETAILS[id];
  // Nota estable por título y repartida: 5,6 a 9,4. Antes dependía de un solo
  // carácter del id y casi todos los títulos acababan con la misma.
  const rating = 5.6 + (hashOf(id) % 39) / 10;
  return {
    id,
    type: type ?? "movie",
    name,
    poster: poster(id),
    background: backdrop(id),
    releaseInfo: year,
    imdbRating: rating.toFixed(1),
    description:
      detail?.description ??
      "Una historia que empieza donde termina el mapa: una decisión imposible, dos vidas que no vuelven atrás y un viaje que nadie había hecho antes.",
    genres: genresFor(id),
  };
}

const row = (key: string, title: string, seeds: Seed[]) => ({
  key,
  title,
  items: seeds.map(preview),
});

type Detail = {
  description: string;
  runtime: string;
  genres: string[];
  cast: string[];
  director: string[];
};

const DETAILS: Record<string, Detail> = {
  tt10366206: {
    description:
      "Baba Yaga regresa con una misión que lo llevará al límite. Esta vez no hay salida: la Mesa quiere su cabeza y cada bala tiene un nombre.",
    runtime: "2 h 49 min",
    genres: ["Acción", "Thriller"],
    cast: ["Keanu Reeves", "Donnie Yen", "Bill Skarsgård", "Ian McShane"],
    director: ["Chad Stahelski"],
  },
  tt15239678: {
    description:
      "Paul Atreides se une a Chani y a los Fremen en su lucha contra los Harkonnen para evitar un futuro devastador que solo él puede prever.",
    runtime: "2 h 46 min",
    genres: ["Ciencia ficción", "Aventura"],
    cast: ["Timothée Chalamet", "Zendaya", "Rebecca Ferguson", "Javier Bardem"],
    director: ["Denis Villeneuve"],
  },
  tt1877830: {
    description:
      "Dos años patrullando Gotham han convertido a Bruce Wayne en el vigilante que la ciudad teme. Un asesino en serie le obliga a mirar bajo su propia máscara.",
    runtime: "2 h 56 min",
    genres: ["Acción", "Crimen", "Drama"],
    cast: ["Robert Pattinson", "Zoë Kravitz", "Paul Dano", "Colin Farrell"],
    director: ["Matt Reeves"],
  },
  tt4154796: {
    description:
      "Los Vengadores restantes se reúnen para revertir el chasquido y restaurar el orden en el universo, cueste lo que cueste.",
    runtime: "3 h 1 min",
    genres: ["Acción", "Ciencia ficción", "Aventura"],
    cast: ["Robert Downey Jr.", "Chris Evans", "Mark Ruffalo", "Scarlett Johansson"],
    director: ["Anthony Russo", "Joe Russo"],
  },
  tt0816692: {
    description:
      "Un equipo de exploradores atraviesa un agujero de gusano para encontrar un futuro habitable para la humanidad. El precio es el tiempo que dejan atrás.",
    runtime: "2 h 49 min",
    genres: ["Ciencia ficción", "Drama"],
    cast: ["Matthew McConaughey", "Anne Hathaway", "Jessica Chastain", "Michael Caine"],
    director: ["Christopher Nolan"],
  },
  tt1375666: {
    description:
      "Un ladrón especializado en extraer secretos del subconsciente recibe una tarea imposible: plantar una idea sin que la víctima lo note.",
    runtime: "2 h 28 min",
    genres: ["Ciencia ficción", "Acción", "Thriller"],
    cast: ["Leonardo DiCaprio", "Joseph Gordon-Levitt", "Elliot Page", "Tom Hardy"],
    director: ["Christopher Nolan"],
  },
  tt0903747: {
    description:
      "Un profesor de química con un diagnóstico terminal se asocia con un antiguo alumno para fabricar y vender metanfetamina, y asegurar el futuro de su familia.",
    runtime: "49 min",
    genres: ["Crimen", "Drama", "Suspense"],
    cast: ["Bryan Cranston", "Aaron Paul", "Anna Gunn"],
    director: ["Vince Gilligan"],
  },
  tt4574334: {
    description:
      "Cuando un niño desaparece, un pequeño pueblo descubre un misterio que cambiará sus vidas para siempre.",
    runtime: "51 min",
    genres: ["Ciencia ficción", "Terror", "Drama"],
    cast: ["Millie Bobby Brown", "Finn Wolfhard", "Winona Ryder", "David Harbour"],
    director: ["Los hermanos Duffer"],
  },
  tt13443470: {
    description:
      "Los años de Wednesday Addams en la Academia Nunca Más: un don sobrenatural, un pueblo lleno de secretos y una familia que no deja de mirar.",
    runtime: "48 min",
    genres: ["Misterio", "Comedia", "Fantasía"],
    cast: ["Jenna Ortega", "Emma Myers", "Catherine Zeta-Jones"],
    director: ["Tim Burton"],
  },
  tt3581920: {
    description:
      "Veinte años después del fin del mundo, un contrabandista acepta escoltar a una niña que podría ser la clave para la cura.",
    runtime: "56 min",
    genres: ["Drama", "Acción", "Aventura"],
    cast: ["Pedro Pascal", "Bella Ramsey", "Anna Torv"],
    director: ["Craig Mazin"],
  },
  tt10919420: {
    description:
      "Cuatrocientos cincuenta concursantes arruinados aceptan una invitación: juegos infantiles, un premio imposible y ninguna regla de vuelta atrás.",
    runtime: "55 min",
    genres: ["Thriller", "Drama", "Misterio"],
    cast: ["Lee Jung-jae", "Park Hae-soo", "Jung Ho-yeon"],
    director: ["Hwang Dong-hyuk"],
  },
  tt5180504: {
    description:
      "Geralt de Rivia, cazador de monstruos, busca su lugar en un mundo donde las bestias no siempre tienen colmillos.",
    runtime: "60 min",
    genres: ["Fantasía", "Aventura", "Acción"],
    cast: ["Henry Cavill", "Anya Chalotra", "Freya Allan"],
    director: ["Lauren Schmidt Hissrich"],
  },
  tt11126994: {
    description:
      "Dos ciudades, dos hermanas y una guerra que se cocina en los suburbios de Piltover. La magia aquí se paga en sangre y en hextech.",
    runtime: "44 min",
    genres: ["Animación", "Ciencia ficción", "Drama"],
    cast: ["Hailee Steinfeld", "Ella Purnell", "Kevin Alejandro"],
    director: ["Christian Linke", "Alex Yee"],
  },
};

const EPISODE_NAMES: Record<string, string[]> = {
  tt0903747: [
    "Pilot",
    "Cat's in the Bag...",
    "...And the Bag's in the River",
    "Cancer Man",
    "Gray Matter",
    "Crazy Handful of Nothin'",
    "A No-Rough-Stuff-Type Deal",
  ],
};

function episodesFor(seed: Seed, detail: Detail) {
  const names = EPISODE_NAMES[seed[0]];
  const thumbnail = seed[0].startsWith("kitsu:")
    ? animePreview(seed).background
    : backdrop(seed[0]);
  return Array.from({ length: 7 }, (_, i) => ({
    id: `${seed[0]}:1:${i + 1}`,
    name: names?.[i] ?? `Episodio ${i + 1}`,
    season: 1,
    episode: i + 1,
    overview: detail.description,
    thumbnail,
    released: `${seed[2]}-01-${(20 + i).toString().padStart(2, "0")}`,
  }));
}

const FALLBACK_DETAIL: Detail = {
  description:
    "Una historia que empieza donde termina el mapa: una decisión imposible, dos vidas que no vuelven atrás y un viaje que nadie había hecho antes.",
  runtime: "1 h 58 min",
  genres: ["Drama"],
  cast: [],
  director: [],
};

function metaFor(mediaType: string, id: string) {
  const isSeries = mediaType === "series" || mediaType === "anime";
  const pool = mediaType === "anime" ? ANIME : isSeries ? SERIES : MOVIES;
  const seed = pool.find((entry) => entry[0] === id) ?? pool[0];
  const base = mediaType === "anime" ? animePreview(seed) : preview(seed);
  const detail = DETAILS[seed[0]] ?? FALLBACK_DETAIL;

  return {
    ...base,
    ...detail,
    year: seed[2],
    videos: isSeries ? episodesFor(seed, detail) : [],
  };
}

const candidates = [
  { id: "a", kind: "torrent", infoHash: "08ada5a7a6183aae1e09d831df6748d566095a10", fileIdx: 5, label: "1080p BluRay · 42 seeds", source: "Torrentio", resolution: "1080p", quality: "BluRay", languages: ["Español", "Latino"], seeders: 42, sizeBytes: 2_200_000_000, cached: false, score: 12.4, reasons: ["idioma", "buena salud"] },
  { id: "b", kind: "torrent", infoHash: "dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c", fileIdx: 0, label: "2160p WEB-DL · 60 seeds", source: "Torrentio", resolution: "2160p", quality: "WEB-DL", languages: ["Latino"], seeders: 60, sizeBytes: 12_400_000_000, cached: false, score: 11.1, reasons: ["idioma"] },
  { id: "c", kind: "torrent", infoHash: "c9e15763f722f23e98a29decdfae341b98d53056", fileIdx: 0, label: "720p WEBRip · 9 seeds", source: "Torrentio", resolution: "720p", quality: "WEBRip", languages: [], seeders: 9, sizeBytes: 900_000_000, cached: false, score: 7.2, reasons: [] },
];

/**
 * Fuente de enlaces: solo directos, sin torrent. Se usa con el id `tt-directo`
 * para probar el camino de reproducción sin enjambre.
 */
const directCandidates = [
  {
    id: "d",
    kind: "http",
    url: "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8",
    label: "1080p · Debrid",
    source: "Debrid",
    resolution: "1080p",
    quality: "WEB-DL",
    languages: ["Español"],
    sizeBytes: 1_800_000_000,
    cached: true,
    headers: [["Referer", "https://example.com/"], ["User-Agent", "Cinevia/0.1"]],
    score: 14.2,
    reasons: ["idioma", "directo"],
  },
];

const downloads = [
  { id: 3, mediaId: "tt0903747", videoId: "tt0903747:1:3", title: "Breaking Bad — T1E3", season: 1, episode: 3, state: "downloading", bytesDone: 640_000_000, sizeBytes: 1_400_000_000 },
  { id: 2, mediaId: "tt15239678", videoId: null, title: "Dune: Parte Dos", season: null, episode: null, state: "queued", bytesDone: 0, sizeBytes: 2_200_000_000 },
  { id: 1, mediaId: "tt1877830", videoId: null, title: "The Batman", season: null, episode: null, state: "done", bytesDone: 3_100_000_000, sizeBytes: 3_100_000_000, path: "C:\\Videos\\Cinevia\\The Batman\\The.Batman.2022.1080p.mkv" },
];


const tracks = [
  { id: 1, kind: "audio", lang: "es", title: "Español Latino", codec: "ac3", selected: true },
  { id: 2, kind: "audio", lang: "en", title: "Original", codec: "eac3", selected: false },
  { id: 3, kind: "sub", lang: "es", title: "Español", codec: "subrip", selected: true },
  { id: 4, kind: "sub", lang: "en", title: "Inglés", codec: "subrip", selected: false },
];

type MockProgress = { position: number; duration: number };

/** Puntos de reanudación por título/episodio, como los guardaría el motor. */
const progressByKey = new Map<string, MockProgress>([
  ["tt0903747:1:3", { position: 1820, duration: 2940 }],
  ["tt15239678", { position: 2100, duration: 9960 }],
]);

type MockPlayer = {
  active: boolean;
  position: number;
  duration: number;
  paused: boolean;
  volume: number;
  muted: boolean;
  title: string;
};

const playerState: MockPlayer = {
  active: false,
  position: 0,
  duration: 9960,
  paused: false,
  volume: 80,
  muted: false,
  title: "",
};

type MockWatch = {
  mediaId: string;
  mediaType: string;
  name: string;
  poster?: string;
  backdrop?: string;
  releaseInfo?: string;
  addedAt: number;
};

const mockWatchlist = new Map<string, MockWatch>(
  MOVIES.slice(0, 6).map(([id, name, year]) => [
    id,
    {
      mediaId: id,
      mediaType: "movie",
      name,
      poster: poster(id),
      backdrop: backdrop(id),
      releaseInfo: year,
      addedAt: 1,
    },
  ]),
);

const mockDownloads: Array<Record<string, unknown>> = downloads.map((item) => ({ ...item }));

function selectedTrack(kind: "audio" | "sub"): string {
  const track = tracks.find((item) => item.kind === kind && item.selected);
  return track?.lang ?? "";
}

/** Estado del reproductor falso: avanza como mpv cuando no está pausado. */
function playerSnapshot() {
  if (playerState.active && !playerState.paused) {
    playerState.position = Math.min(
      playerState.duration,
      playerState.position + 0.7,
    );
  }
  return {
    active: playerState.active,
    position: playerState.position,
    duration: playerState.duration,
    paused: playerState.paused,
    title: playerState.title,
    audioTrack: selectedTrack("audio"),
    subTrack: selectedTrack("sub"),
    bufferSeconds: 14.2,
  };
}


const MOVIE_YEARS = [...new Set(MOVIES.map((seed) => seed[2]))].sort(
  (a, b) => Number(b) - Number(a),
);
const SERIES_YEARS = [...new Set(SERIES.map((seed) => seed[2]))].sort(
  (a, b) => Number(b) - Number(a),
);

const MOCK_CATALOGS = [
  { addonId: 1, addonName: "Cinemeta", type: "movie", id: "top", name: "Popular", extra: ["genre", "search", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
  { addonId: 1, addonName: "Cinemeta", type: "movie", id: "year", name: "New", extra: ["genre", "skip"], required: ["genre"], genreOptions: MOVIE_YEARS },
  { addonId: 1, addonName: "Cinemeta", type: "movie", id: "imdbRating", name: "Featured", extra: ["genre", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
  { addonId: 1, addonName: "Cinemeta", type: "series", id: "top", name: "Popular", extra: ["genre", "search", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
  { addonId: 1, addonName: "Cinemeta", type: "series", id: "year", name: "New", extra: ["genre", "skip"], required: ["genre"], genreOptions: SERIES_YEARS },
  { addonId: 1, addonName: "Cinemeta", type: "series", id: "imdbRating", name: "Featured", extra: ["genre", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
  { addonId: 3, addonName: "Anime Kitsu", type: "anime", id: "kitsu-anime-trending", name: "Kitsu Trending", extra: [] as string[], required: [] as string[], genreOptions: [] as string[] },
  { addonId: 3, addonName: "Anime Kitsu", type: "anime", id: "kitsu-anime-airing", name: "Kitsu Top Airing", extra: ["genre", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
  { addonId: 3, addonName: "Anime Kitsu", type: "anime", id: "kitsu-anime-popular", name: "Kitsu Most Popular", extra: ["genre", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
  { addonId: 3, addonName: "Anime Kitsu", type: "anime", id: "kitsu-anime-rating", name: "Kitsu Highest Rated", extra: ["genre", "skip"], required: [] as string[], genreOptions: GENRE_POOL },
];

/** Seis vueltas del pool: ids únicos para que el scroll tenga por dónde seguir. */
function catalogPage(args?: Record<string, unknown>) {
  const mediaType = String(args?.mediaType ?? "movie");
  const extra = new URLSearchParams(String(args?.extra ?? ""));
  const genre = extra.get("genre");
  const rawSkip = Number.parseInt(extra.get("skip") ?? "0", 10);
  const skip = Number.isFinite(rawSkip) && rawSkip > 0 ? rawSkip : 0;

  const pool = mediaType === "series" ? SERIES : mediaType === "anime" ? ANIME : MOVIES;
  const make = mediaType === "anime" ? animePreview : preview;

  const all = Array.from({ length: pool.length * 6 }, (_, index) => {
    const seed = pool[index % pool.length];
    const round = Math.floor(index / pool.length);
    const base = make(seed);
    return round === 0
      ? base
      : { ...base, id: `${base.id}~${round}`, name: `${base.name} · ${round + 1}` };
  });

  let list = all;
  if (genre && /^\d{4}$/.test(genre)) {
    list = all.filter((item) => (item.releaseInfo ?? "").includes(genre));
  } else if (genre) {
    list = all.filter((item) => (item.genres ?? []).includes(genre));
  }

  return list.slice(skip, skip + 24);
}

function foldText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function mockSearch(query: string) {
  const needle = foldText(query.trim());
  if (!needle) return [];
  return [...MOVIES.map(preview), ...SERIES.map(preview), ...ANIME.map(animePreview)]
    .filter((item) => foldText(item.name).includes(needle))
    .slice(0, 40);
}

type MockAddon = {
  id: number;
  url: string;
  name: string;
  version: string;
  mediaTypes: string[];
  catalogCount: number;
  hasStreams: boolean;
};

const mockAddons: MockAddon[] = [
  { id: 1, url: "https://v3-cinemeta.strem.io/manifest.json", name: "Cinemeta", version: "3.0.14", mediaTypes: ["movie", "series"], catalogCount: 6, hasStreams: false },
  { id: 2, url: "https://torrentio.strem.fun/manifest.json", name: "Torrentio", version: "1.0.0", mediaTypes: ["movie", "series"], catalogCount: 0, hasStreams: true },
  { id: 3, url: "https://anime-kitsu.strem.fun/manifest.json", name: "Anime Kitsu", version: "5.1.4", mediaTypes: ["anime", "series"], catalogCount: 6, hasStreams: false },
];

const handlers: Record<string, unknown> = {
  list_catalogs: MOCK_CATALOGS,
  home_rows: [
    // Cada catálogo devuelve una página distinta del mismo fondo, como hacen
    // Cinemeta y compañía: si todos devolvieran lo mismo, la portada no podría
    // demostrar que deduplica.
    row("1-movie-top", "Popular en Cinevia", MOVIES.slice(0, 12)),
    row("1-movie-imdbRating", "Mejor valoradas", MOVIES.slice(12, 24)),
    row(
      "1-movie-year",
      "Estrenos de cine",
      [...MOVIES].sort((a, b) => Number(b[2]) - Number(a[2])).slice(0, 12),
    ),
    { key: "3-anime-kitsu-anime-popular", title: "Anime popular", items: ANIME.map(animePreview) },
    row("1-series-top", "Series que enganchan", SERIES.slice(0, 12)),
    row("1-series-year", "Series recientes", SERIES.slice(12, 24)),
  ],
  list_continue: [
    { mediaId: "tt0903747", mediaType: "series", name: "Breaking Bad — T1E3", poster: poster("tt0903747"), backdrop: backdrop("tt0903747"), position: 1820, duration: 2940, season: 1, episode: 3, videoId: "tt0903747:1:3" },
    { mediaId: "tt15239678", mediaType: "movie", name: "Dune: Parte Dos", poster: poster("tt15239678"), backdrop: backdrop("tt15239678"), position: 2100, duration: 9960, season: null, episode: null, videoId: null },
  ],
  list_watchlist: [] as unknown[],
  list_downloads: mockDownloads,
  resolve_streams: candidates,
  player_tracks: tracks,
  play_candidate: { url: "http://127.0.0.1:1/s/mock", file: "mock.mkv", size: 0, key: "mock" },
  get_settings: { locale: "es", audioLang: "es", subLang: "es", allowMetered: false, downloadDir: "C:\\Videos\\Cinevia", resolution: "1080p", listenIncoming: false },
  net_state: { online: true, metered: false, allowMetered: false },
};

function resolve(cmd: string, args?: Record<string, unknown>): unknown {
  if (cmd === "list_addons") {
    return mockAddons;
  }

  if (cmd === "list_catalogs") {
    return MOCK_CATALOGS.filter((catalog) =>
      mockAddons.some((addon) => addon.id === catalog.addonId),
    );
  }

  if (cmd === "add_addon") {
    const url = String(args?.url ?? "").trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error("El manifest debe ser una URL http(s) válida.");
    }
    if (mockAddons.some((addon) => addon.url === url)) {
      throw new Error("Esa fuente ya está añadida.");
    }
    const host = new URL(url).hostname.replace(/^www\./, "");
    const addon: MockAddon = {
      id: mockAddons.reduce((max, item) => Math.max(max, item.id), 0) + 1,
      url,
      name: host,
      version: "dev",
      mediaTypes: ["movie", "series"],
      catalogCount: 0,
      hasStreams: false,
    };
    mockAddons.push(addon);
    return addon;
  }

  if (cmd === "remove_addon") {
    const id = Number(args?.id ?? -1);
    const index = mockAddons.findIndex((addon) => addon.id === id);
    if (index >= 0) mockAddons.splice(index, 1);
    return null;
  }

  if (cmd === "get_meta") {
    return metaFor(
      String(args?.mediaType ?? "movie"),
      String(args?.id ?? ""),
    );
  }
  if (cmd === "resolve_streams") {
    // `tt-directo` simula un addon de debrid: solo enlaces http, sin torrent.
    // `tt-mixto` mezcla ambos, como Torrentio con debrid configurado.
    const id = String(args?.id ?? "");
    if (id === "tt-directo") return directCandidates;
    if (id === "tt-mixto") return [...candidates, ...directCandidates];
    return candidates;
  }
  if (cmd === "get_catalog") {
    return catalogPage(args);
  }
  if (cmd === "search_titles") {
    return mockSearch(String(args?.query ?? ""));
  }

  if (cmd === "player_status") {
    return playerSnapshot();
  }

  if (cmd === "player_control") {
    const action = String(args?.action ?? "");
    const value = Number(args?.value ?? 0);
    if (action === "pause") playerState.paused = true;
    else if (action === "resume") playerState.paused = false;
    else if (action === "seek" && Number.isFinite(value)) {
      playerState.position = Math.max(0, Math.min(playerState.duration, value));
      playerState.paused = false;
    } else if (action === "volume" && Number.isFinite(value)) {
      playerState.volume = Math.max(0, Math.min(100, value));
      if (playerState.volume > 0) playerState.muted = false;
    } else if (action === "mute") {
      playerState.muted = value === 1;
    }
    return null;
  }

  if (cmd === "play_candidate") {
    const context = (args?.context ?? null) as {
      mediaId?: string;
      videoId?: string | null;
      episode?: number | null;
    } | null;
    const startAt = Number(args?.startAt ?? 0);
    const key = context?.videoId ?? context?.mediaId ?? "";
    const saved = progressByKey.get(key);

    playerState.active = true;
    playerState.paused = false;
    playerState.duration = context?.episode != null ? 2940 : 9960;
    playerState.position = startAt > 0 ? startAt : saved ? saved.position : 0;
    playerState.title = String(args?.fileName ?? "mock.mkv");
    return handlers.play_candidate;
  }

  if (cmd === "stop_playback") {
    playerState.active = false;
    playerState.paused = false;
    playerState.position = 0;
    playerState.title = "";
    return null;
  }

  if (cmd === "player_tracks") {
    return tracks.map((track) => ({ ...track }));
  }

  if (cmd === "set_player_track") {
    const kind = String(args?.kind ?? "");
    const id = Number(args?.id ?? 0);
    for (const track of tracks) {
      if (track.kind === kind) track.selected = track.id === id;
    }
    return null;
  }

  if (cmd === "get_progress") {
    const key = String(args?.videoId ?? args?.mediaId ?? "");
    const saved = progressByKey.get(key);
    if (!saved) return null;
    return {
      mediaId: String(args?.mediaId ?? key),
      videoId: (args?.videoId as string | null) ?? null,
      position: saved.position,
      duration: saved.duration,
    };
  }

  if (cmd === "watchlist_has") {
    return mockWatchlist.has(String(args?.mediaId ?? ""));
  }

  if (cmd === "watchlist_toggle") {
    const id = String(args?.mediaId ?? "");
    if (!id) return false;
    if (mockWatchlist.has(id)) {
      mockWatchlist.delete(id);
      return false;
    }
    mockWatchlist.set(id, {
      mediaId: id,
      mediaType: String(args?.mediaType ?? "movie"),
      name: String(args?.name ?? id),
      poster: (args?.poster as string | null) ?? undefined,
      backdrop: (args?.backdrop as string | null) ?? undefined,
      releaseInfo: (args?.releaseInfo as string | null) ?? undefined,
      addedAt: Date.now(),
    });
    return true;
  }

  if (cmd === "list_watchlist") {
    return [...mockWatchlist.values()];
  }

  if (cmd === "list_downloads") {
    return mockDownloads;
  }

  if (cmd === "remove_download") {
    const id = Number(args?.id ?? -1);
    const index = mockDownloads.findIndex((item) => Number(item.id) === id);
    if (index >= 0) mockDownloads.splice(index, 1);
    return null;
  }

  if (cmd === "queue_download") {
    const id =
      mockDownloads.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
    mockDownloads.push({
      id,
      mediaId: String(args?.mediaId ?? ""),
      videoId: (args?.videoId as string | null) ?? null,
      title: String(args?.title ?? "Descarga"),
      season: (args?.season as number | null) ?? null,
      episode: (args?.episode as number | null) ?? null,
      state: "downloading",
      bytesDone: 0,
      sizeBytes: Number(args?.sizeBytes ?? 0),
    });
    return id;
  }

  if (cmd === "queue_season") {
    const episodes = Array.isArray(args?.episodes)
      ? (args.episodes as Array<Record<string, unknown>>)
      : [];
    let first = 0;
    for (const episode of episodes) {
      const id =
        mockDownloads.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
      if (!first) first = id;
      mockDownloads.push({
        id,
        mediaId: String(args?.mediaId ?? ""),
        videoId: (episode.videoId as string | null) ?? null,
        title: String(args?.title ?? "Temporada"),
        season: Number(args?.season ?? 0),
        episode: Number(episode.episode ?? 0),
        state: "queued",
        bytesDone: 0,
        sizeBytes: 1_400_000_000,
      });
    }
    return first;
  }

  return handlers[cmd] ?? null;
}

export function installMock(): void {
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: (cmd: string, args?: Record<string, unknown>) =>
      Promise.resolve(resolve(cmd, args)),
  };
}
