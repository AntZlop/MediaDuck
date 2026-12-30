import { Info, Play, X } from 'lucide-react';
import type { StreamSourceId } from '../types/media';
import {
  type ContinueWatchingItem,
  formatTimeRemaining,
  getProgressPercent,
} from '../services/api';
import { FallbackArtwork } from './FallbackArtwork';
import { MediaShelf } from './MediaShelf';

interface ContinueWatchingRowProps {
  items: ContinueWatchingItem[];
  onPlay: (item: ContinueWatchingItem) => void;
  onOpenDetail: (item: ContinueWatchingItem) => void;
  onRemove: (item: ContinueWatchingItem) => void;
}

const SOURCE_BADGE: Record<StreamSourceId, { label: string; className: string }> = {
  local: {
    label: 'Local',
    className: 'bg-amber-400/20 text-amber-300 border-amber-400/35',
  },
  netflix: {
    label: 'Netflix',
    className: 'bg-red-600/80 text-white border-red-400/40',
  },
  crunchyroll: {
    label: 'Crunchyroll',
    className: 'bg-orange-500/85 text-white border-orange-300/40',
  },
  prime: {
    label: 'Prime Video',
    className: 'bg-[#00A8E1]/90 text-white border-[#7dd3fc]/40',
  },
  aniworld: {
    label: 'AniWorld',
    className: 'bg-sky-500/85 text-white border-sky-300/40',
  },
};

export function ContinueWatchingRow({
  items,
  onPlay,
  onOpenDetail,
  onRemove,
}: ContinueWatchingRowProps) {
  if (items.length === 0) return null;

  return (
    <MediaShelf
      title="Continue Watching"
      subtitle="Resume your local library & streaming titles right where you left off"
    >
      {items.map((item) => {
        const isLocal = item.kind !== 'stream';
        const showProgress = isLocal && !item.isUpNext && item.positionSeconds > 5;
        const pct = showProgress
          ? getProgressPercent(item.positionSeconds, item.durationSeconds)
          : 0;
        const srcMeta = item.source ? SOURCE_BADGE[item.source] : SOURCE_BADGE.local;

        return (
          <div
            key={item.id}
            tabIndex={0}
            data-nav-item="true"
            onClick={() => onPlay(item)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPlay(item);
              }
            }}
            className="md-poster-card md-cw-card group relative shrink-0 w-[300px] sm:w-[320px] cursor-pointer select-none outline-none"
          >
            <div className="md-poster-wrap relative">
              <div className="md-poster-frame md-dark-media-overlay relative z-[1] aspect-video w-full rounded-2xl overflow-hidden bg-[#12141b] border border-white/10">
                {item.artworkPath ? (
                  <img
                    src={item.artworkPath}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-105 will-change-transform"
                  />
                ) : (
                  <FallbackArtwork title={item.title} variant="backdrop" />
                )}

                {/* Gradient & Controls */}
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090b]/95 via-[#09090b]/35 to-black/25 flex flex-col justify-between p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide border backdrop-blur-md ${srcMeta.className}`}
                      >
                        {srcMeta.label}
                      </span>

                      {item.episodeBadge && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider bg-zinc-950/85 text-amber-300 border border-amber-400/35 backdrop-blur-md">
                          {item.episodeBadge}
                        </span>
                      )}

                      {showProgress && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-zinc-950/75 text-zinc-200 border border-white/15 backdrop-blur-md">
                          {formatTimeRemaining(item.positionSeconds, item.durationSeconds)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDetail(item);
                        }}
                        title="Open details"
                        className="w-7 h-7 rounded-full bg-zinc-950/80 text-zinc-300 hover:text-amber-300 hover:bg-zinc-900 border border-white/15 flex items-center justify-center cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemove(item);
                        }}
                        title="Remove from Continue Watching"
                        aria-label={`Remove ${item.title} from Continue Watching`}
                        className="w-7 h-7 rounded-full bg-zinc-950/80 text-zinc-300 hover:text-white hover:bg-red-500/90 border border-white/15 hover:border-red-400 flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-zinc-100 truncate group-hover:text-amber-300 transition-colors">
                        {item.title}
                      </h3>
                      <p className="text-xs text-zinc-400 truncate mt-0.5">{item.subtitle}</p>
                    </div>

                    <div className="shrink-0 w-10 h-10 rounded-full bg-amber-400 text-zinc-950 flex items-center justify-center shadow-[0_6px_22px_rgba(245,158,11,0.55)] group-hover:scale-110 transition-transform">
                      <Play className="w-4 h-4 fill-zinc-950 translate-x-0.5" />
                    </div>
                  </div>
                </div>

                {/* Progress bar (local videos in progress) */}
                {showProgress && (
                  <div className="absolute bottom-0 inset-x-0 h-1.5 bg-zinc-950/85">
                    <div
                      className="h-full bg-gradient-to-r from-amber-400 to-orange-500 rounded-r-full"
                      style={{ width: `${Math.max(pct, 3)}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </MediaShelf>
  );
}
