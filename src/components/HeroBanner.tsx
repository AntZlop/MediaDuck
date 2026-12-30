import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Info, Star } from 'lucide-react';
import type { MovieItem, TvShowItem } from '../types/media';
import { formatRuntime, getNextEpisode, getProgressPercent } from '../services/api';
import { DuckPlayButton } from './DuckPlayButton';
import { FallbackArtwork } from './FallbackArtwork';
import { QualityBadges } from './QualityBadges';

interface HeroBannerProps {
  featuredItems: Array<MovieItem | TvShowItem>;
  onPlay: (item: MovieItem | TvShowItem) => void;
  onOpenDetail: (item: MovieItem | TvShowItem) => void;
}

export function HeroBanner({ featuredItems, onPlay, onOpenDetail }: HeroBannerProps) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (featuredItems.length <= 1) return;
    const timer = setInterval(() => {
      setIndex((prev) => (prev + 1) % featuredItems.length);
    }, 9500);
    return () => clearInterval(timer);
  }, [featuredItems.length]);

  const safeIndex = featuredItems.length > 0 ? index % featuredItems.length : 0;
  const active = featuredItems[safeIndex];
  if (!active) return null;

  const isMovie = active.type === 'movie';
  const movie = isMovie ? active : undefined;
  const show = !isMovie ? active : undefined;
  const nextEp = show ? getNextEpisode(show) : undefined;

  const hasResume = movie
    ? !movie.progress.watched && movie.progress.positionSeconds > 5
    : Boolean(nextEp && !nextEp.progress.watched && nextEp.progress.positionSeconds > 5);

  const playLabel = hasResume
    ? 'Resume'
    : show && nextEp
    ? `Play S${String(nextEp.seasonNumber).padStart(2, '0')}E${String(
        nextEp.episodeNumber
      ).padStart(2, '0')}`
    : 'Play';

  const progressPct = movie
    ? getProgressPercent(
        movie.progress.positionSeconds,
        movie.progress.durationSeconds || movie.technical?.durationSeconds || 0
      )
    : nextEp
    ? getProgressPercent(
        nextEp.progress.positionSeconds,
        nextEp.progress.durationSeconds || nextEp.technical?.durationSeconds || 0
      )
    : 0;

  const technical = movie
    ? movie.technical
    : nextEp?.technical ?? show?.episodes[0]?.technical;

  const runtime = movie
    ? formatRuntime(movie.runtimeMinutes, movie.technical?.durationSeconds)
    : show
    ? `${show.episodes.length} Episodes`
    : null;

  return (
    <div className="md-dark-media-overlay relative w-full h-[430px] lg:h-[480px] rounded-3xl overflow-hidden border border-white/10 bg-[#0d0e12] shadow-[0_28px_70px_-24px_rgba(0,0,0,0.95)]">
      <AnimatePresence mode="wait">
        <motion.div
          key={active.id}
          initial={{ opacity: 0, scale: 1.03 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.65, ease: 'easeOut' }}
          className="absolute inset-0"
        >
          {active.backdropPath || active.posterPath ? (
            <img
              src={active.backdropPath || active.posterPath}
              alt={active.title}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <FallbackArtwork title={active.title} year={active.year} variant="backdrop" />
          )}

          {/* Cinematic OLED Multi-Stop Vignette */}
          <div className="absolute inset-0 bg-gradient-to-r from-[#09090b] via-[#09090b]/78 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-transparent to-[#09090b]/35" />
        </motion.div>
      </AnimatePresence>

      {/* Content Overlay */}
      <div className="relative z-10 h-full flex flex-col justify-end p-7 lg:p-10 max-w-2xl">
        <AnimatePresence mode="wait">
          <motion.div
            key={active.id}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
          >
            {/* Meta Row */}
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-zinc-300 mb-3">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/35 uppercase tracking-wider text-[10px] font-semibold">
                {isMovie ? 'Featured Film' : 'Featured Series'}
              </span>
              {active.year && <span>{active.year}</span>}
              {runtime && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span>{runtime}</span>
                </>
              )}
              {active.rating ? (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                    {active.rating.toFixed(1)}
                  </span>
                </>
              ) : null}
            </div>

            {/* Title */}
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white drop-shadow-sm leading-[1.08]">
              {active.title}
            </h1>

            {/* Genres & Quality Badges */}
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {active.genres.slice(0, 3).map((g) => (
                <span
                  key={g}
                  className="px-2.5 py-0.5 rounded-lg text-xs text-zinc-300 bg-white/8 border border-white/10"
                >
                  {g}
                </span>
              ))}
              <QualityBadges technical={technical} />
            </div>

            {/* Overview */}
            {active.overview && (
              <p className="mt-4 text-sm text-zinc-300/90 leading-relaxed line-clamp-3 max-w-xl">
                {active.overview}
              </p>
            )}

            {/* Resume mini-bar if in progress */}
            {hasResume && progressPct > 1 && (
              <div className="mt-4 max-w-xs">
                <div className="h-1.5 w-full rounded-full bg-white/12 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 to-orange-500 rounded-full"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <DuckPlayButton
                label={playLabel}
                size="lg"
                onClick={() => onPlay(active)}
              />
              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => onOpenDetail(active)}
                className="inline-flex items-center gap-2 px-5 py-3.5 rounded-2xl glass-pill text-sm font-medium text-zinc-100 hover:bg-white/12 hover:border-amber-400/40 transition-colors cursor-pointer"
              >
                <Info className="w-4 h-4 text-amber-400" />
                Details
              </motion.button>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Carousel Dots */}
      {featuredItems.length > 1 && (
        <div className="absolute bottom-6 right-7 z-20 flex items-center gap-2">
          {featuredItems.map((item, i) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Show ${item.title}`}
              className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                i === safeIndex
                  ? 'w-7 bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.7)]'
                  : 'w-2 bg-white/25 hover:bg-white/45'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
