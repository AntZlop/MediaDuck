import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bookmark,
  Check,
  Clock,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  Play,
  RotateCcw,
  Sparkles,
  Star,
  User,
} from 'lucide-react';
import type { EpisodeItem, MovieItem, TvShowItem, WatchlistItem } from '../types/media';
import {
  formatFileSize,
  formatRuntime,
  formatTimeRemaining,
  getNextEpisode,
  getProgressPercent,
  getShowWatchedStats,
  mediaDuckApi,
} from '../services/api';
import { DuckPlayButton } from '../components/DuckPlayButton';
import { FallbackArtwork } from '../components/FallbackArtwork';
import { FixMatchModal } from '../components/FixMatchModal';
import { QualityBadges } from '../components/QualityBadges';

interface DetailViewProps {
  item: MovieItem | TvShowItem;
  hasApiKey: boolean;
  isInWatchlist: boolean;
  onToggleWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  onPlayMovie: (movie: MovieItem, startSeconds?: number) => void;
  onPlayEpisode: (show: TvShowItem, episode: EpisodeItem, startSeconds?: number) => void;
  onToggleWatched: (params: {
    mediaType: 'movie' | 'episode' | 'show';
    itemId: string;
    showId?: string;
    watched: boolean;
  }) => Promise<void>;
  onGoToSettings: () => void;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
}

export function DetailView({
  item,
  hasApiKey,
  isInWatchlist,
  onToggleWatchlist,
  onPlayMovie,
  onPlayEpisode,
  onToggleWatched,
  onGoToSettings,
  onNotify,
}: DetailViewProps) {
  const isMovie = item.type === 'movie';
  const movie = isMovie ? item : undefined;
  const show = !isMovie ? item : undefined;

  const seasons = useMemo(() => {
    if (!show) return [];
    const nums = Array.from(new Set(show.episodes.map((e) => e.seasonNumber))).sort((a, b) => {
      if (a === 0) return 1;
      if (b === 0) return -1;
      return a - b;
    });
    return nums;
  }, [show]);

  const regularSeasonCount = useMemo(
    () => seasons.filter((s) => s > 0).length,
    [seasons]
  );
  const hasSpecials = useMemo(() => seasons.includes(0), [seasons]);

  const nextEpisode = useMemo(() => (show ? getNextEpisode(show) : undefined), [show]);
  const [selectedSeason, setSelectedSeason] = useState<number>(
    nextEpisode?.seasonNumber ?? seasons[0] ?? 1
  );
  const [fixMatchOpen, setFixMatchOpen] = useState(false);

  useEffect(() => {
    if (show && seasons.length > 0 && !seasons.includes(selectedSeason)) {
      setSelectedSeason(nextEpisode?.seasonNumber ?? seasons[0] ?? 1);
    }
  }, [show, seasons, selectedSeason, nextEpisode]);

  const seasonEpisodes = useMemo(() => {
    if (!show) return [];
    return show.episodes.filter((e) => e.seasonNumber === selectedSeason);
  }, [show, selectedSeason]);

  const showStats = show ? getShowWatchedStats(show) : null;
  const isWatched = movie ? movie.progress.watched : showStats?.allWatched ?? false;

  const hasResume = movie
    ? !movie.progress.watched && movie.progress.positionSeconds > 5
    : Boolean(nextEpisode && !nextEpisode.progress.watched && nextEpisode.progress.positionSeconds > 5);

  const movieProgressPct = movie
    ? getProgressPercent(
        movie.progress.positionSeconds,
        movie.progress.durationSeconds || movie.technical?.durationSeconds || 0
      )
    : 0;

  const technical = movie
    ? movie.technical
    : nextEpisode?.technical ?? show?.episodes[0]?.technical;

  const runtime = movie
    ? formatRuntime(movie.runtimeMinutes, movie.technical?.durationSeconds)
    : show
    ? regularSeasonCount > 0
      ? `${regularSeasonCount} Season${regularSeasonCount !== 1 ? 's' : ''}${
          hasSpecials ? ' + Specials' : ''
        } · ${show.episodes.length} Episodes`
      : hasSpecials
      ? `Specials · ${show.episodes.length} Episodes`
      : `${show.episodes.length} Episodes`
    : null;

  const fileSize = movie ? formatFileSize(movie.technical?.fileSizeBytes) : null;

  const primaryButtonLabel = movie
    ? hasResume
      ? 'Resume Movie'
      : 'Play Movie'
    : nextEpisode
    ? hasResume
      ? `Resume S${String(nextEpisode.seasonNumber).padStart(2, '0')}E${String(
          nextEpisode.episodeNumber
        ).padStart(2, '0')}`
      : `Play Next · S${String(nextEpisode.seasonNumber).padStart(2, '0')}E${String(
          nextEpisode.episodeNumber
        ).padStart(2, '0')}`
    : 'Play';

  const primarySublabel = movie
    ? hasResume
      ? formatTimeRemaining(
          movie.progress.positionSeconds,
          movie.progress.durationSeconds || movie.technical?.durationSeconds || 0
        )
      : undefined
    : nextEpisode?.title;

  return (
    <motion.div
      key={item.id}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className="pb-14 space-y-8"
    >
      {/* Hero Backdrop Card */}
      <div className="md-dark-media-overlay relative rounded-3xl overflow-hidden border border-white/10 bg-[#0d0e12] shadow-2xl">
        {/* Backdrop image */}
        <div className="relative h-[280px] sm:h-[340px] lg:h-[380px] w-full">
          {item.backdropPath || item.posterPath ? (
            <img
              src={item.backdropPath || item.posterPath}
              alt={item.title}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <FallbackArtwork title={item.title} year={item.year} variant="backdrop" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0d0e12] via-[#0d0e12]/65 to-[#09090b]/25" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0d0e12]/90 via-transparent to-transparent" />
        </div>

        {/* Detail Content overlapping backdrop */}
        <div className="relative z-10 -mt-36 sm:-mt-44 px-6 sm:px-8 lg:px-10 pb-8 flex flex-col md:flex-row gap-7 items-start">
          {/* Poster */}
          <div className="w-36 sm:w-44 lg:w-52 shrink-0 aspect-[2/3] rounded-2xl overflow-hidden border border-white/15 shadow-[0_24px_55px_-14px_rgba(0,0,0,0.95)] bg-zinc-900">
            {item.posterPath ? (
              <img
                src={item.posterPath}
                alt={item.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <FallbackArtwork title={item.title} year={item.year} variant="poster" />
            )}
          </div>

          {/* Info & Actions */}
          <div className="flex-1 min-w-0 pt-2 md:pt-12">
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-zinc-300">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30 uppercase tracking-wider text-[10px] font-bold">
                {isMovie ? 'Movie' : 'TV Series'}
              </span>
              {item.year && <span>{item.year}</span>}
              {runtime && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-zinc-500" />
                    {runtime}
                  </span>
                </>
              )}
              {item.rating ? (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                    {item.rating.toFixed(1)}
                  </span>
                </>
              ) : null}
              {fileSize && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="inline-flex items-center gap-1 text-zinc-400">
                    <HardDrive className="w-3.5 h-3.5 text-zinc-500" />
                    {fileSize}
                  </span>
                </>
              )}
            </div>

            <h1 className="mt-2.5 text-3xl sm:text-4xl font-bold tracking-tight text-white">
              {item.title}
            </h1>

            {item.tagline && (
              <p className="mt-1.5 text-sm italic text-amber-300/80">“{item.tagline}”</p>
            )}

            {/* Genres & Technical Quality Badges */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {item.genres.map((g) => (
                <span
                  key={g}
                  className="px-2.5 py-1 rounded-lg text-xs text-zinc-300 bg-white/[0.06] border border-white/10"
                >
                  {g}
                </span>
              ))}
              <QualityBadges technical={technical} />
            </div>

            {/* Movie Progress Bar */}
            {movie && hasResume && movieProgressPct > 1 && (
              <div className="mt-4 max-w-md">
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 to-orange-500 rounded-full"
                    style={{ width: `${movieProgressPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Primary & Secondary Action Bar */}
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <DuckPlayButton
                label={primaryButtonLabel}
                sublabel={primarySublabel}
                size="lg"
                onClick={() => {
                  if (movie) onPlayMovie(movie);
                  else if (show && nextEpisode) onPlayEpisode(show, nextEpisode);
                }}
              />

              {movie && hasResume && (
                <button
                  type="button"
                  onClick={() => onPlayMovie(movie, 0)}
                  className="inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold text-zinc-200 hover:text-amber-300 hover:border-amber-400/40 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Start Over
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onToggleWatchlist({
                    tmdbId: item.tmdbId,
                    localItemId: item.id,
                    mediaType: isMovie ? 'movie' : 'tv',
                    title: item.title,
                    posterPath: item.posterUrl || item.posterPath,
                    year: item.year,
                    rating: item.rating,
                  })
                }
                className={`inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold transition-colors cursor-pointer ${
                  isInWatchlist
                    ? 'text-amber-300 border-amber-400/45 bg-amber-400/12 hover:border-red-400/45 hover:text-red-300'
                    : 'text-zinc-200 hover:text-amber-300 hover:border-amber-400/40'
                }`}
              >
                <Bookmark
                  className={`w-4 h-4 text-amber-400 ${isInWatchlist ? 'fill-amber-400' : ''}`}
                />
                {isInWatchlist ? 'In Watchlist' : 'Watchlist'}
              </button>

              <button
                type="button"
                onClick={() =>
                  void onToggleWatched({
                    mediaType: isMovie ? 'movie' : 'show',
                    itemId: item.id,
                    watched: !isWatched,
                  })
                }
                className={`inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold transition-colors cursor-pointer ${
                  isWatched
                    ? 'text-amber-300 border-amber-400/40 bg-amber-400/10'
                    : 'text-zinc-200 hover:text-amber-300 hover:border-amber-400/40'
                }`}
              >
                {isWatched ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                {isWatched ? 'Mark Unwatched' : 'Mark Watched'}
              </button>

              <button
                type="button"
                onClick={() => setFixMatchOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold text-zinc-200 hover:text-amber-300 hover:border-amber-400/40 transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-400" />
                Fix Match
              </button>

              <button
                type="button"
                onClick={() =>
                  void mediaDuckApi.revealInFileManager(
                    movie ? movie.filePath : show?.rootPath ?? ''
                  )
                }
                title="Reveal in File Manager"
                className="inline-flex items-center gap-2 px-3.5 py-3.5 rounded-2xl glass-pill text-xs font-semibold text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
            </div>

            {/* Synopsis */}
            {item.overview && (
              <p className="mt-6 text-sm text-zinc-300 leading-relaxed max-w-3xl">
                {item.overview}
              </p>
            )}

            {/* Local File Path info */}
            {movie && (
              <p className="mt-4 text-[11px] font-mono text-zinc-500 truncate max-w-2xl">
                {movie.filePath}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* TV Show Seasons & Episode List */}
      {show && seasons.length > 0 && (
        <section className="space-y-5">
          {/* Season Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {seasons.map((seasonNum) => {
                const isActive = seasonNum === selectedSeason;
                const epsInSeason = show.episodes.filter((e) => e.seasonNumber === seasonNum);
                const watchedInSeason = epsInSeason.filter((e) => e.progress.watched).length;
                return (
                  <button
                    key={seasonNum}
                    type="button"
                    onClick={() => setSelectedSeason(seasonNum)}
                    className={`relative px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? 'bg-amber-400 text-zinc-950 shadow-[0_6px_20px_-6px_rgba(251,191,36,0.7)]'
                        : 'glass-pill text-zinc-300 hover:text-amber-300 hover:border-amber-400/35'
                    }`}
                  >
                    {seasonNum === 0 ? 'Specials' : `Season ${seasonNum}`}
                    <span
                      className={`ml-2 text-[10px] ${
                        isActive ? 'text-zinc-900/75' : 'text-zinc-500'
                      }`}
                    >
                      {watchedInSeason}/{epsInSeason.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Episode Cards */}
          <div className="space-y-3">
            {seasonEpisodes.map((ep) => {
              const epPct = getProgressPercent(
                ep.progress.positionSeconds,
                ep.progress.durationSeconds || ep.technical?.durationSeconds || 0
              );
              const epRuntime = formatRuntime(ep.runtimeMinutes, ep.technical?.durationSeconds);
              const epCode = `E${String(ep.episodeNumber).padStart(2, '0')}`;

              return (
                <motion.div
                  key={ep.id}
                  tabIndex={0}
                  data-nav-item="true"
                  whileHover={{ x: 4 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                  onClick={() => onPlayEpisode(show, ep)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPlayEpisode(show, ep);
                    }
                  }}
                  className="md-episode-card group flex flex-col sm:flex-row gap-4 p-3.5 rounded-2xl glass-panel hover:border-amber-400/45 transition-all cursor-pointer outline-none"
                >
                  {/* 16:9 Episode Thumbnail */}
                  <div className="relative w-full sm:w-56 shrink-0 aspect-video rounded-xl overflow-hidden bg-zinc-900 border border-white/10">
                    {ep.stillPath || show.backdropPath ? (
                      <img
                        src={ep.stillPath || show.backdropPath}
                        alt={ep.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <FallbackArtwork title={`${epCode} ${ep.title}`} variant="backdrop" />
                    )}

                    <div className="absolute inset-0 bg-black/35 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                      <div className="w-11 h-11 rounded-full bg-amber-400/95 text-zinc-950 flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all shadow-lg">
                        <Play className="w-4 h-4 fill-zinc-950 translate-x-0.5" />
                      </div>
                    </div>

                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-zinc-950/80 text-[10px] font-bold text-amber-300 border border-white/10">
                      {epCode}
                    </span>

                    {ep.progress.watched && (
                      <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                    )}

                    {!ep.progress.watched && epPct > 1 && (
                      <div className="absolute bottom-0 inset-x-0 h-1 bg-zinc-950/85">
                        <div
                          className="h-full bg-amber-400"
                          style={{ width: `${epPct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Episode Details */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm sm:text-base font-semibold text-zinc-100 group-hover:text-amber-300 transition-colors truncate">
                          {ep.episodeNumber}. {ep.title}
                        </h3>

                        <div className="flex items-center gap-2 shrink-0">
                          {epRuntime && (
                            <span className="text-xs text-zinc-500">{epRuntime}</span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onToggleWatched({
                                mediaType: 'episode',
                                itemId: ep.id,
                                showId: show.id,
                                watched: !ep.progress.watched,
                              });
                            }}
                            title={ep.progress.watched ? 'Mark unwatched' : 'Mark watched'}
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                              ep.progress.watched
                                ? 'bg-amber-400/15 text-amber-300 border-amber-400/35'
                                : 'bg-white/[0.04] text-zinc-400 border-white/10 hover:text-zinc-100'
                            }`}
                          >
                            {ep.progress.watched ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {ep.overview ? (
                        <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed line-clamp-2">
                          {ep.overview}
                        </p>
                      ) : (
                        <p className="mt-1.5 text-xs font-mono text-zinc-500 truncate">
                          {ep.fileName}
                        </p>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <QualityBadges technical={ep.technical} compact />
                      {!ep.progress.watched && ep.progress.positionSeconds > 5 && (
                        <span className="text-[11px] font-medium text-amber-400">
                          {formatTimeRemaining(
                            ep.progress.positionSeconds,
                            ep.progress.durationSeconds || ep.technical?.durationSeconds || 0
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </section>
      )}

      {/* Cast Strip */}
      {item.cast.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-zinc-100 mb-4">Top Cast</h2>
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2">
            {item.cast.map((member) => (
              <div
                key={member.id}
                className="shrink-0 w-32 p-2.5 rounded-2xl glass-panel text-center"
              >
                <div className="w-16 h-16 mx-auto rounded-full overflow-hidden bg-zinc-900 border border-white/10 flex items-center justify-center">
                  {member.profilePath ? (
                    <img
                      src={member.profilePath}
                      alt={member.name}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-6 h-6 text-zinc-600" />
                  )}
                </div>
                <p className="mt-2.5 text-xs font-semibold text-zinc-100 truncate">
                  {member.name}
                </p>
                {member.character && (
                  <p className="mt-0.5 text-[11px] text-zinc-500 truncate">{member.character}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <FixMatchModal
        open={fixMatchOpen}
        onClose={() => setFixMatchOpen(false)}
        mediaType={item.type}
        itemId={item.id}
        initialQuery={item.title}
        hasApiKey={hasApiKey}
        onMatched={() => onNotify('success', 'Metadata updated from TMDB!')}
        onGoToSettings={onGoToSettings}
      />
    </motion.div>
  );
}
