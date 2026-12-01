import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, errorText } from "../lib/api";
import { navigate } from "../lib/router";
import type { Meta, Progress, Video } from "../lib/types";
import { ErrorState, Loading } from "../components/States";
import { ratingText, yearOf } from "../lib/format";

type Season = { season: number; videos: Video[] };

type IconName = "play" | "plus" | "check" | "download" | "star" | "close";

/** Debajo de este punto no merece la pena reanudar: son los primeros créditos. */
const RESUME_MIN_SECONDS = 25;
/** Por encima de este porcentaje el título está visto: se ofrece desde el principio. */
const RESUME_MAX_RATIO = 0.93;

const ICONS: Record<IconName, ReactNode> = {
  play: <path d="M8.2 5.6v12.8L19 12 8.2 5.6Z" fill="currentColor" stroke="none" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.6 4.4 4.4L19 7.4" />,
  download: <path d="M12 4v10.5m0 0 4.3-4.3M12 14.5 7.7 10.2M5 20h14" />,
  star: (
    <path
      d="m12 3.7 2.55 5.17 5.7.83-4.13 4.02.98 5.68L12 16.72 6.9 19.4l.98-5.68L3.75 9.7l5.7-.83L12 3.7Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  close: <path d="m6.4 6.4 11.2 11.2M17.6 6.4 6.4 17.6" />,
};

function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}

function groupBySeason(videos: Video[]): Season[] {
  const map = new Map<number, Video[]>();
  for (const video of videos) {
    const key = video.season ?? 0;
    const bucket = map.get(key);
    if (bucket) bucket.push(video);
    else map.set(key, [video]);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([season, list]) => ({
      season,
      videos: [...list].sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0)),
    }));
}

function seasonLabel(season: number): string {
  return season === 0 ? "Especiales" : `Temporada ${season}`;
}

function watchPath(mediaType: string, id: string, season?: number, episode?: number): string {
  const base = `/watch/${encodeURIComponent(mediaType)}/${encodeURIComponent(id)}`;
  if (season === undefined || episode === undefined) return base;
  return `${base}/${season}/${episode}`;
}

/** 754 -> "12:34"; con hora larga, "1:02:05". */
function stamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "00:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${String(m).padStart(2, "0")}:${ss}`;
}

/** Porcentaje visto si merece reanudarse; null si no hay nada que reanudar. */
function resumeRatio(p: Progress | null | undefined): number | null {
  if (!p) return null;
  if (!Number.isFinite(p.position) || !Number.isFinite(p.duration)) return null;
  if (p.duration <= 0) return null;
  if (p.position <= RESUME_MIN_SECONDS) return null;
  if (p.position / p.duration >= RESUME_MAX_RATIO) return null;
  return Math.min(100, Math.max(0, (p.position / p.duration) * 100));
}

/** Porcentaje real, también para episodios terminados. */
function seenRatio(p: Progress | null | undefined): number | null {
  if (!p) return null;
  if (!Number.isFinite(p.position) || !Number.isFinite(p.duration)) return null;
  if (p.duration <= 0) return null;
  return Math.min(100, Math.max(0, (p.position / p.duration) * 100));
}

function castInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase() || "?";
  return parts
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

const MONTHS_ES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;

function episodeDate(released?: string): string | null {
  if (!released) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(released);
  if (!match) return null;
  const month = MONTHS_ES[Number(match[2]) - 1];
  if (!month) return null;
  return `${Number(match[3])} ${month} ${match[1]}`;
}

export function Title({ mediaType, id }: { mediaType: string; id: string }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeSeason, setActiveSeason] = useState<number | null>(null);
  const [epBusy, setEpBusy] = useState<string | null>(null);
  const [epNotice, setEpNotice] = useState<Record<string, string>>({});
  const [seasonBusy, setSeasonBusy] = useState(false);
  const [seasonNotice, setSeasonNotice] = useState("");
  const [inList, setInList] = useState<boolean | null>(null);
  const [listBusy, setListBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [episodeProgress, setEpisodeProgress] = useState<Record<string, Progress>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    // Ficha nueva sin remontar: los datos de la anterior no deben quedarse.
    setProgress(null);
    setEpisodeProgress({});

    api
      .getMeta({ mediaType, id })
      .then((data) => {
        if (cancelled) return;
        setMeta(data);
        const groups = groupBySeason(data.videos);
        // La temporada 0 son especiales: no puede ser la que se abra por
        // defecto, o el botón Reproducir lanzaría un extra en vez del piloto.
        const firstReal = groups.find((g) => g.season >= 1) ?? groups[0];
        setActiveSeason(firstReal ? firstReal.season : null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(errorText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mediaType, id, attempt]);

  // Estado del botón de la lista: se pregunta una vez por ficha.
  useEffect(() => {
    let cancelled = false;
    setInList(null);

    api
      .watchlistHas({ mediaId: id })
      .then((value) => {
        if (!cancelled) setInList(value);
      })
      .catch(() => {
        if (!cancelled) setInList(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  // Progreso: una consulta por película; una por episodio en series, porque el
  // motor guarda el punto por `videoId` y no hay listado por título.
  useEffect(() => {
    if (!meta) return;
    let cancelled = false;

    const videos = meta.videos ?? [];
    if (videos.length === 0) {
      api
        .getProgress({ mediaId: id, videoId: null })
        .then((value) => {
          if (!cancelled) setProgress(value);
        })
        .catch(() => {
          if (!cancelled) setProgress(null);
        });

      return () => {
        cancelled = true;
      };
    }

    void Promise.all(
      videos.map((video) => api.getProgress({ mediaId: id, videoId: video.id }).catch(() => null)),
    ).then((list) => {
      if (cancelled) return;
      const map: Record<string, Progress> = {};
      for (const item of list) {
        if (item && item.videoId) map[item.videoId] = item;
      }
      setEpisodeProgress(map);
    });

    return () => {
      cancelled = true;
    };
  }, [meta, id]);

  const seasons = useMemo(() => groupBySeason(meta?.videos ?? []), [meta]);

  /** El episodio que se está viendo: el más avanzado de todos los que se pueden reanudar. */
  const seriesResume = useMemo(() => {
    let best: { season: number; video: Video; progress: Progress; ratio: number } | null = null;
    for (const group of seasons) {
      for (const video of group.videos) {
        const item = episodeProgress[video.id];
        const ratio = resumeRatio(item);
        if (ratio === null || !item) continue;
        if (!best || item.position > best.progress.position) {
          best = { season: group.season, video, progress: item, ratio };
        }
      }
    }
    return best;
  }, [seasons, episodeProgress]);

  if (loading) {
    return (
      <div className="title-page title-page--state">
        <Loading label="Cargando ficha…" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="title-page title-page--state">
        <ErrorState
          title="No se pudo cargar la ficha"
          message={error}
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
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="title-page title-page--state">
        <ErrorState
          title="Ficha vacía"
          message="El addon no devolvió metadatos para este título."
        />
      </div>
    );
  }

  const art = meta.background ?? meta.poster;
  const usesPoster = !meta.background && Boolean(meta.poster);
  const rating = ratingText(meta.imdbRating);
  /** `ratingText` ya trae su propio símbolo: aquí se pinta la estrella del icono. */
  const ratingValue = rating.replace(/^[^\d]+/, "").trim();
  const year = meta.year ?? yearOf(meta.releaseInfo);
  const typeLabel =
    mediaType === "series" ? "Serie" : mediaType === "anime" ? "Anime" : "Película";
  const current = seasons.find((s) => s.season === activeSeason) ?? seasons[0] ?? null;
  const first = current?.videos[0];
  const movieRatio = resumeRatio(progress);
  const genres = meta.genres ?? [];
  const episodic = mediaType === "series" || mediaType === "anime";
  const featuredLabel =
    mediaType === "anime" ? "Anime destacado" : `${typeLabel} destacada`;
  const stills = current
    ? current.videos.filter((video) => Boolean(video.thumbnail)).slice(0, 4)
    : [];
  const seasonCount = seasons.filter((s) => s.season > 0).length;
  const episodeCount = seasons.reduce((total, s) => total + s.videos.length, 0);

  const resumeTarget = seriesResume
    ? watchPath(mediaType, id, seriesResume.season, seriesResume.video.episode ?? 1)
    : null;
  const playTarget = resumeTarget ?? (first
    ? watchPath(mediaType, id, current?.season ?? 0, first.episode ?? 1)
    : watchPath(mediaType, id));
  const playLabel = seriesResume
    ? `Continuar T${seriesResume.season} E${seriesResume.video.episode ?? 1}`
    : movieRatio !== null && progress
      ? "Continuar"
      : "Reproducir";
  const playTime = seriesResume
    ? stamp(seriesResume.progress.position)
    : movieRatio !== null && progress
      ? stamp(progress.position)
      : null;
  const posterRatio = seriesResume?.ratio ?? movieRatio;
  const resumeProgress = seriesResume?.progress ?? (movieRatio !== null ? progress : null);
  const resumeLeft = resumeProgress && Number.isFinite(resumeProgress.duration)
    ? Math.max(0, resumeProgress.duration - resumeProgress.position)
    : null;
  const resumeCaption = posterRatio === null
    ? ""
    : `${Math.round(posterRatio)} % visto${resumeLeft !== null && resumeLeft > 0 ? ` · quedan ${stamp(resumeLeft)}` : ""}`;

  const toggleList = async () => {
    if (inList === null || listBusy) return;
    setListBusy(true);
    setNotice(null);
    try {
      const next = await api.watchlistToggle({
        mediaId: id,
        mediaType,
        name: meta.name,
        poster: meta.poster ?? null,
        backdrop: meta.background ?? null,
        releaseInfo: meta.releaseInfo ?? null,
      });
      setInList(next);
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setListBusy(false);
    }
  };

  const playEpisode = (video: Video, seasonNumber: number, episodeNumber: number) => {
    navigate(watchPath(mediaType, id, seasonNumber, video.episode ?? episodeNumber));
  };

  const downloadEpisode = async (
    video: Video,
    seasonNumber: number,
    episodeNumber: number,
  ) => {
    setEpBusy(video.id);
    setEpNotice((prev) => ({ ...prev, [video.id]: "" }));
    try {
      const list = await api.resolveStreams({
        mediaType,
        id,
        season: seasonNumber,
        episode: episodeNumber,
      });
      const best = list.find((c) => c.kind === "torrent" && c.infoHash);
      if (!best) throw new Error("Sin torrent para este episodio.");
      // Rust manda `null` cuando el addon no indica el archivo: sin índice el
      // motor no sabe qué descargar, así que se avisa en vez de adivinar.
      if (best.fileIdx == null) {
        throw new Error("La fuente no dice qué archivo del torrent es este episodio.");
      }

      await api.queueDownload({
        mediaId: id,
        videoId: video.id,
        title: `${meta.name} — T${seasonNumber}E${episodeNumber}`,
        season: seasonNumber,
        episode: episodeNumber,
        hash: best.infoHash ?? "",
        fileIdx: best.fileIdx,
        sizeBytes: best.sizeBytes ?? 0,
      });

      setEpNotice((prev) => ({ ...prev, [video.id]: "Encolado ✓" }));
      window.setTimeout(() => {
        setEpNotice((prev) => {
          const next = { ...prev };
          delete next[video.id];
          return next;
        });
      }, 3000);
    } catch (e) {
      setEpNotice((prev) => ({ ...prev, [video.id]: errorText(e) }));
    } finally {
      setEpBusy(null);
    }
  };

  const downloadSeason = async (target: Season) => {
    setSeasonBusy(true);
    setSeasonNotice("");
    try {
      const episodes = target.videos.map((video, index) => ({
        videoId: video.id,
        episode: video.episode ?? index + 1,
      }));
      const queued = await api.queueSeason({
        mediaId: id,
        mediaType,
        title: meta.name,
        season: target.season,
        episodes,
      });
      setSeasonNotice(
        queued === 1 ? "1 episodio en cola ✓" : `${queued} episodios en cola ✓`,
      );
    } catch (e) {
      setSeasonNotice(errorText(e));
    } finally {
      setSeasonBusy(false);
    }
  };

  return (
    <article className="title-page">
      <header className="title-page__hero">
        {art ? (
          <img
            className={usesPoster ? "title-page__bg title-page__bg--poster" : "title-page__bg"}
            src={art}
            alt=""
            aria-hidden="true"
            decoding="async"
          />
        ) : (
          <div className="title-page__bg title-page__bg--empty" aria-hidden="true" />
        )}
        <div className="title-page__scrim" aria-hidden="true" />

        <div className="title-page__head">
          <p className="title-page__badge">
            <span className="title-page__badge-mark" aria-hidden="true">
              C
            </span>
            <span className="title-page__badge-dot" aria-hidden="true" />
            <span>{featuredLabel}</span>
          </p>

          <h1
            className={
              meta.logo
                ? "title-page__title title-page__title--logo"
                : "title-page__title"
            }
          >
            {meta.logo ? (
              <img className="title-page__logo" src={meta.logo} alt={meta.name} />
            ) : (
              meta.name
            )}
          </h1>

          <ul className="title-page__meta">
            {year ? <li className="title-page__meta-item">{year}</li> : null}
            {meta.runtime ? (
              <li className="title-page__meta-item">{meta.runtime}</li>
            ) : null}
            {ratingValue ? (
              <li className="title-page__meta-item title-page__rating">
                <Icon name="star" />
                <span>{ratingValue}</span>
              </li>
            ) : null}
            {episodic && seasonCount > 0 ? (
              <li className="title-page__meta-item">
                {seasonCount} {seasonCount === 1 ? "temporada" : "temporadas"}
              </li>
            ) : null}
            {episodic && episodeCount > 0 ? (
              <li className="title-page__meta-item">
                {episodeCount} {episodeCount === 1 ? "episodio" : "episodios"}
              </li>
            ) : null}
          </ul>

          {genres.length > 0 ? (
            <ul className="title-page__genres" aria-label="Géneros">
              {genres.map((genre) => (
                <li key={genre} className="title-page__genre">
                  {genre}
                </li>
              ))}
            </ul>
          ) : null}

          {meta.description ? (
            <p className="title-page__overview">{meta.description}</p>
          ) : null}

          <div className="title-page__actions">
            <button
              type="button"
              className="btn btn--primary title-page__play"
              onClick={() => navigate(playTarget)}
            >
              <Icon name="play" className="title-page__play-icon" />
              <span>{playLabel}</span>
              {playTime ? <span className="title-page__play-time">{playTime}</span> : null}
            </button>
            <button
              type="button"
              className={inList ? "btn btn--ghost is-on" : "btn btn--ghost"}
              disabled={inList === null || listBusy}
              aria-pressed={inList === true}
              aria-busy={inList === null || listBusy}
              onClick={() => void toggleList()}
            >
              <Icon name={inList ? "check" : "plus"} />
              <span>{inList ? "En Mi lista" : "Mi lista"}</span>
            </button>
          </div>

          {posterRatio !== null ? (
            <div className="title-page__resume">
              <div
                className="title-page__meter"
                role="progressbar"
                aria-label={`Progreso de lo visto: ${resumeCaption}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(posterRatio)}
              >
                <span style={{ width: `${posterRatio}%` }} />
              </div>
              <p className="title-page__resume-text">{resumeCaption}</p>
            </div>
          ) : null}
        </div>
      </header>

      {notice ? (
        <div className="banner title-page__notice" role="alert">
          <span>{notice}</span>
          <button
            type="button"
            className="title-page__notice-close"
            onClick={() => setNotice(null)}
            aria-label="Cerrar aviso"
          >
            <Icon name="close" />
          </button>
        </div>
      ) : null}

      <div className="title-page__content">
        {meta.director && meta.director.length > 0 ? (
          <p className="title-page__credit">
            <span>Dirección</span>
            {meta.director.join(", ")}
          </p>
        ) : null}

        {seasons.length > 0 ? (
          <section
            className="title-page__episodes-section"
            aria-labelledby="title-episodes-heading"
          >
            <div className="season-bar">
              <div className="seasons" role="group" aria-label="Temporadas">
                {seasons.map((s) => {
                  const active = current ? s.season === current.season : false;
                  return (
                    <button
                      key={s.season}
                      type="button"
                      className={active ? "season-tab season-tab--active" : "season-tab"}
                      aria-pressed={active}
                      onClick={() => {
                        setActiveSeason(s.season);
                        setSeasonNotice("");
                      }}
                    >
                      {seasonLabel(s.season)}
                    </button>
                  );
                })}
              </div>

              {current ? (
                <div className="season-bar__tools">
                  <button
                    type="button"
                    className="btn btn--ghost season-download"
                    disabled={seasonBusy || current.videos.length === 0}
                    aria-busy={seasonBusy}
                    aria-label="Descargar temporada completa"
                    onClick={() => void downloadSeason(current)}
                  >
                    <Icon name="download" />
                    <span>
                      {seasonBusy ? (
                        "Preparando…"
                      ) : (
                        <>
                          Descargar
                          <span className="season-download__extra"> temporada</span>
                        </>
                      )}
                    </span>
                  </button>
                </div>
              ) : null}
            </div>

            {seasonNotice ? (
              <p
                className={`season-bar__notice ${
                  seasonNotice.includes("✓") ? "is-ok" : "is-error"
                }`}
                role="status"
              >
                {seasonNotice}
              </p>
            ) : null}

            {current && stills.length > 0 ? (
              <div
                className="title-page__stills"
                data-count={Math.min(stills.length, 4)}
                aria-hidden="true"
              >
                {stills.map((video, index) => {
                  const epNum = video.episode ?? index + 1;
                  return (
                    <figure className="still" key={video.id}>
                      {video.thumbnail ? (
                        <img
                          className="still__img"
                          src={video.thumbnail}
                          alt=""
                          loading="lazy"
                          decoding="async"
                        />
                      ) : null}
                      <span className="still__label">
                        {current.season === 0 ? "Especial" : `T${current.season}`} · E{epNum}
                      </span>
                      <figcaption className="still__cap">
                        {video.name ?? `Episodio ${epNum}`}
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            ) : null}

            {current ? (
              <>
                <div className="episode-panel__head">
                  <h2 className="episode-panel__title" id="title-episodes-heading">
                    Episodios
                  </h2>
                  <span className="episode-panel__count">
                    {current.videos.length}{" "}
                    {current.videos.length === 1 ? "episodio" : "episodios"}
                  </span>
                </div>

                <ol className="episodes">
                  {current.videos.map((video, i) => {
                    const epNum = video.episode ?? i + 1;
                    const busy = epBusy === video.id;
                    const feedback = epNotice[video.id] ?? "";
                    const resumable = resumeRatio(episodeProgress[video.id]) !== null;
                    const seen = seenRatio(episodeProgress[video.id]);
                    const finished = seen !== null && seen >= RESUME_MAX_RATIO * 100;
                    const date = episodeDate(video.released);
                    return (
                      <li
                        className={resumable ? "episode episode--resume" : "episode"}
                        key={video.id}
                      >
                        <span className="episode__num" aria-hidden="true">
                          {String(epNum).padStart(2, "0")}
                        </span>

                        <div className="episode__thumb-wrap">
                          {video.thumbnail ? (
                            <img
                              className="episode__thumb"
                              src={video.thumbnail}
                              alt=""
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div
                              className="episode__thumb episode__thumb--empty"
                              aria-hidden="true"
                            />
                          )}
                          <span className="episode__thumb-shade" aria-hidden="true" />
                          <span className="episode__thumb-play" aria-hidden="true">
                            <Icon name="play" />
                          </span>
                          {seen !== null && seen > 0 ? (
                            <span
                              className="episode__watchline"
                              role="progressbar"
                              aria-label={`Progreso del episodio ${epNum}`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={Math.round(seen)}
                            >
                              <span style={{ width: `${Math.min(100, seen)}%` }} />
                            </span>
                          ) : null}
                        </div>

                        <div className="episode__body">
                          <div className="episode__title-row">
                            <h3 className="episode__name">{video.name ?? `Episodio ${epNum}`}</h3>
                            {date || (seen !== null && seen > 0) ? (
                              <span className="episode__meta">
                                {date ? <span className="episode__date">{date}</span> : null}
                                {seen !== null && seen > 0 && !finished ? (
                                  <span className="episode__pct">{Math.round(seen)} %</span>
                                ) : null}
                                {finished ? <span className="episode__seen">Visto</span> : null}
                              </span>
                            ) : null}
                          </div>
                          {video.overview ? (
                            <p className="episode__desc">{video.overview}</p>
                          ) : null}
                          {feedback ? (
                            <p
                              className={`episode__feedback ${
                                feedback.includes("✓") ? "is-ok" : "is-error"
                              }`}
                              role="status"
                            >
                              {feedback}
                            </p>
                          ) : null}
                        </div>

                        <div className="episode__actions">
                          <button
                            type="button"
                            className="btn btn--icon episode__play"
                            aria-label={`Reproducir episodio ${epNum}`}
                            title="Reproducir"
                            onClick={() => playEpisode(video, current.season, epNum)}
                          >
                            <Icon name="play" />
                          </button>
                          <button
                            type="button"
                            className="btn btn--icon episode__download"
                            disabled={busy}
                            aria-busy={busy}
                            aria-label={
                              busy
                                ? `Preparando descarga del episodio ${epNum}`
                                : `Descargar episodio ${epNum}`
                            }
                            title="Descargar"
                            onClick={() => void downloadEpisode(video, current.season, epNum)}
                          >
                            {busy ? (
                              <span className="episode__spinner" aria-hidden="true" />
                            ) : (
                              <Icon name="download" />
                            )}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </>
            ) : null}
          </section>
        ) : null}

        {meta.cast && meta.cast.length > 0 ? (
          <section className="cast" aria-labelledby="title-cast-heading">
            <h2 className="cast__title" id="title-cast-heading">
              Reparto
            </h2>
            <ul className="cast__list">
              {meta.cast.map((person) => (
                <li key={person} className="cast__item">
                  <span className="cast__avatar" aria-hidden="true">
                    {castInitials(person)}
                  </span>
                  <span>{person}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </article>
  );
}
