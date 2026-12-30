import { motion } from 'framer-motion';
import { Bookmark, Check, Play, Star } from 'lucide-react';
import type { MovieItem, TvShowItem } from '../types/media';
import { getProgressPercent, getShowWatchedStats } from '../services/api';
import { FallbackArtwork } from './FallbackArtwork';
import { QualityBadges } from './QualityBadges';

interface MediaCardProps {
  item: MovieItem | TvShowItem;
  onSelect: () => void;
  onQuickPlay?: () => void;
  inWatchlist?: boolean;
  onToggleWatchlist?: () => void;
  widthClass?: string;
}

export function MediaCard({
  item,
  onSelect,
  onQuickPlay,
  inWatchlist = false,
  onToggleWatchlist,
  widthClass = 'w-full',
}: MediaCardProps) {
  const isMovie = item.type === 'movie';
  const movie = isMovie ? item : undefined;
  const show = !isMovie ? item : undefined;

  const progressPct = movie
    ? getProgressPercent(
        movie.progress.positionSeconds,
        movie.progress.durationSeconds || movie.technical?.durationSeconds || 0
      )
    : 0;

  const showStats = show ? getShowWatchedStats(show) : null;
  const isWatched = movie ? movie.progress.watched : showStats?.allWatched ?? false;
  const technical = movie
    ? movie.technical
    : show?.episodes.find((e) => e.technical?.resolutionLabel)?.technical;

  return (
    <div
      tabIndex={0}
      data-nav-item="true"
      className={`md-poster-card group relative flex flex-col cursor-pointer select-none outline-none ${widthClass}`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {/* Poster Container */}
      <div className="md-poster-wrap relative">
        <div className="md-poster-frame md-dark-media-overlay relative z-[1] aspect-[2/3] w-full rounded-2xl overflow-hidden bg-[#12141b] border border-white/8">
          {item.posterPath ? (
            <img
              src={item.posterPath}
              alt={item.title}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.06] will-change-transform"
            />
          ) : (
            <FallbackArtwork title={item.title} year={item.year} variant="poster" />
          )}

          {/* Hover Vignette & Quick Play Button */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090b]/90 via-[#09090b]/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-250 flex items-center justify-center">
            {onQuickPlay && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.12 }}
                whileTap={{ scale: 0.94 }}
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickPlay();
                }}
                aria-label={`Play ${item.title}`}
                className="w-13 h-13 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center shadow-[0_8px_28px_rgba(245,158,11,0.6)] cursor-pointer"
              >
                <Play className="w-5 h-5 fill-zinc-950 translate-x-0.5" />
              </motion.button>
            )}
          </div>

          {/* Top-left Resolution/HDR Badge */}
          <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
            <QualityBadges technical={technical} compact />
          </div>

          {/* Top-right Watched / Episode Count Pill + Watchlist Hover Toggle */}
          <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5">
            {onToggleWatchlist && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleWatchlist();
                }}
                title={inWatchlist ? 'Remove from My Watchlist' : 'Add to My Watchlist'}
                className={`w-6 h-6 rounded-lg flex items-center justify-center border backdrop-blur-md transition-all cursor-pointer ${
                  inWatchlist
                    ? 'bg-amber-400 text-zinc-950 border-amber-300 opacity-100 hover:bg-red-500 hover:border-red-400 hover:text-white'
                    : 'bg-zinc-950/80 text-zinc-200 border-white/15 hover:bg-amber-400 hover:text-zinc-950 hover:border-amber-300 opacity-0 group-hover:opacity-100'
                }`}
              >
                <Bookmark className={`w-3 h-3 ${inWatchlist ? 'fill-current' : ''}`} />
              </button>
            )}
            {isWatched ? (
              <span
                title="Watched"
                className="w-6 h-6 rounded-full bg-amber-400/95 text-zinc-950 flex items-center justify-center shadow-md"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </span>
            ) : showStats && showStats.totalCount > 0 ? (
              <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-zinc-950/80 text-zinc-200 border border-white/15 backdrop-blur-md">
                {showStats.totalCount - showStats.watchedCount} ep
              </span>
            ) : null}
          </div>

          {/* Bottom Progress Bar */}
          {movie && !movie.progress.watched && progressPct > 1 && (
            <div className="absolute bottom-0 inset-x-0 h-1.5 bg-zinc-950/80">
              <div
                className="h-full bg-gradient-to-r from-amber-400 to-orange-500 rounded-r-full"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Caption */}
      <div className="mt-2.5 px-0.5">
        <h3 className="text-sm font-medium text-zinc-100 truncate group-hover:text-amber-300 transition-colors">
          {item.title}
        </h3>
        <div className="mt-0.5 flex items-center justify-between text-xs text-zinc-500">
          <span>
            {item.year ?? (isMovie ? 'Movie' : 'Series')}
            {!isMovie && show && ` · ${show.episodes.length} ep`}
          </span>
          {item.rating ? (
            <span className="inline-flex items-center gap-1 text-amber-400/90 font-medium">
              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
