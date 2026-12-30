import type { TechnicalMeta } from '../types/media';

interface QualityBadgesProps {
  technical?: TechnicalMeta;
  compact?: boolean;
  className?: string;
}

export function QualityBadges({
  technical,
  compact = false,
  className = '',
}: QualityBadgesProps) {
  if (!technical) return null;

  const { resolutionLabel, hdrFormat, audioLabel, videoCodec } = technical;
  if (!resolutionLabel && !hdrFormat && !audioLabel && !videoCodec) return null;

  const basePill = compact
    ? 'px-1.5 py-0.5 text-[10px] rounded-md font-semibold tracking-wide'
    : 'px-2.5 py-1 text-[11px] rounded-lg font-semibold tracking-wide';

  return (
    <div className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      {resolutionLabel && (
        <span
          className={`${basePill} ${
            resolutionLabel === '4K UHD'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
              : 'bg-zinc-900/85 text-zinc-200 border border-white/12'
          }`}
        >
          {resolutionLabel}
        </span>
      )}

      {hdrFormat && (
        <span
          className={`${basePill} bg-gradient-to-r from-amber-500/20 to-orange-500/20 text-amber-200 border border-amber-400/35`}
        >
          {hdrFormat}
        </span>
      )}

      {!compact && audioLabel && (
        <span className={`${basePill} bg-slate-800/80 text-sky-200 border border-sky-400/25`}>
          {audioLabel}
        </span>
      )}

      {!compact && videoCodec && (
        <span className={`${basePill} bg-zinc-900/75 text-zinc-400 border border-white/10`}>
          {videoCodec}
        </span>
      )}
    </div>
  );
}
