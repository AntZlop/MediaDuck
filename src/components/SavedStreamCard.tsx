import { Check, Play, Star, Trash2 } from 'lucide-react';
import type { SavedStreamItem } from '../types/media';
import { toCardPosterUrl } from '../services/api';
import { FallbackArtwork } from './FallbackArtwork';

interface SavedStreamCardProps {
  item: SavedStreamItem;
  watched?: boolean;
  widthClass?: string;
  onSelect: () => void;
  onRemove: () => void;
}

export function SavedStreamCard({
  item,
  watched = false,
  widthClass = '',
  onSelect,
  onRemove,
}: SavedStreamCardProps) {
  return (
    <div
      tabIndex={0}
      data-nav-item="true"
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`md-poster-card group relative flex flex-col cursor-pointer select-none outline-none ${widthClass}`}
    >
      {/* 2:3 Poster Frame */}
      <div className="md-poster-wrap relative">
        <div className="md-poster-frame md-dark-media-overlay relative z-[1] aspect-[2/3] w-full rounded-2xl overflow-hidden bg-zinc-900 border border-white/[0.08]">
        {item.posterUrl ? (
          <img
            src={toCardPosterUrl(item.posterUrl)}
            alt={item.title}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <FallbackArtwork title={item.title} year={item.year} variant="poster" />
        )}

        {/* Gradient vignette */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-black/35 opacity-80 group-hover:opacity-100 transition-opacity" />

        {/* Subtle Watched Checkmark */}
        {watched && (
          <span
            title="Watched"
            className="absolute top-2.5 left-2.5 w-6 h-6 rounded-full bg-emerald-500/95 text-zinc-950 flex items-center justify-center shadow-md z-10"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
          </span>
        )}

        {/* Subtle Remove Button on hover */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title="Remove from Library"
          className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-zinc-950/80 hover:bg-red-500/90 border border-white/15 hover:border-red-400 text-zinc-300 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all backdrop-blur-md cursor-pointer z-10"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        {/* Center Hover Play Indicator */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-11 h-11 rounded-full bg-amber-400/95 text-zinc-950 flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all shadow-[0_8px_24px_-4px_rgba(251,191,36,0.85)]">
            <Play className="w-4 h-4 fill-zinc-950 translate-x-0.5" />
          </div>
        </div>

        {/* Bottom Available Providers + Rating */}
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-end justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {item.providers.netflix && (
              <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-[9px] font-bold text-white shadow">
                NF
              </span>
            )}
            {item.providers.crunchyroll && (
              <span className="px-1.5 py-0.5 rounded bg-orange-500/90 text-[9px] font-bold text-white shadow">
                CR
              </span>
            )}
            {item.providers.prime && (
              <span className="px-1.5 py-0.5 rounded bg-[#00A8E1]/95 text-[9px] font-bold text-white shadow">
                PV
              </span>
            )}
            {item.providers.aniworld && (
              <span className="px-1.5 py-0.5 rounded bg-sky-500/90 text-[9px] font-bold text-white shadow">
                AW
              </span>
            )}
          </div>

          {item.rating ? (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-zinc-950/85 border border-white/10 text-[10px] font-semibold text-amber-400 shrink-0">
              <Star className="w-2.5 h-2.5 fill-amber-400" />
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
        </div>
      </div>

      {/* Title & Year */}
      <div className="mt-2.5 px-0.5">
        <p className="text-xs font-semibold text-zinc-100 group-hover:text-amber-300 transition-colors truncate">
          {item.title}
        </p>
        <p className="text-[11px] text-zinc-500 mt-0.5">
          {item.year ?? 'Stream'}
        </p>
      </div>
    </div>
  );
}
