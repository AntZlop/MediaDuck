interface FallbackArtworkProps {
  title: string;
  year?: number;
  variant?: 'poster' | 'backdrop';
  className?: string;
}

const PALETTES = [
  ['#1a1f36', '#0d111d', '#f59e0b'],
  ['#1e1b2e', '#0d0b16', '#fbbf24'],
  ['#13222b', '#091117', '#f59e0b'],
  ['#231a18', '#0f0c0b', '#fb923c'],
  ['#172026', '#0a0e12', '#eab308'],
  ['#1c1d2b', '#0b0c12', '#f59e0b'],
];

function hashTitle(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function FallbackArtwork({
  title,
  year,
  variant = 'poster',
  className = '',
}: FallbackArtworkProps) {
  const palette = PALETTES[hashTitle(title) % PALETTES.length];
  const [c1, c2, accent] = palette;

  return (
    <div
      className={`relative w-full h-full overflow-hidden flex flex-col justify-end select-none ${className}`}
      style={{
        background: `radial-gradient(circle at 80% 15%, ${accent}26 0%, transparent 55%), linear-gradient(155deg, ${c1} 0%, ${c2} 100%)`,
      }}
    >
      {/* Subtle geometric architectural pattern + minimalist duck watermark */}
      <svg
        viewBox={variant === 'backdrop' ? '0 0 640 360' : '0 0 300 450'}
        className="absolute inset-0 w-full h-full opacity-25 pointer-events-none"
        preserveAspectRatio="xMidYMid slice"
      >
        <circle
          cx={variant === 'backdrop' ? 500 : 220}
          cy={variant === 'backdrop' ? 100 : 110}
          r={variant === 'backdrop' ? 160 : 120}
          fill="none"
          stroke={accent}
          strokeWidth="1"
          strokeOpacity="0.4"
        />
        <circle
          cx={variant === 'backdrop' ? 500 : 220}
          cy={variant === 'backdrop' ? 100 : 110}
          r={variant === 'backdrop' ? 110 : 78}
          fill="none"
          stroke={accent}
          strokeWidth="0.75"
          strokeOpacity="0.25"
        />
        <g
          transform={
            variant === 'backdrop'
              ? 'translate(468, 68) scale(1.1)'
              : 'translate(108, 125) scale(1.3)'
          }
          opacity="0.32"
        >
          <path
            d="M32 11.5C23.5 11.5 17.5 17.5 17.5 25.5C17.5 30 19.5 33.8 22.6 36.4C18.5 39.2 15.5 43.7 14.8 49.2C14.6 51 16 52.5 17.8 52.5H46.2C48 52.5 49.4 51 49.2 49.2C48.5 43.7 45.5 39.2 41.4 36.4C44.5 33.8 46.5 30 46.5 25.5C46.5 17.5 40.5 11.5 32 11.5Z"
            fill={accent}
          />
          <path d="M28.6 29.5L36.8 33.4L28.6 37.3V29.5Z" fill="#09090b" />
        </g>
      </svg>

      {variant === 'poster' && (
        <div className="relative z-10 p-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
          {year && (
            <span className="inline-block text-[10px] font-semibold tracking-widest uppercase text-amber-400/90 mb-1">
              {year}
            </span>
          )}
          <p className="text-sm font-semibold text-zinc-100 leading-snug line-clamp-3">{title}</p>
        </div>
      )}
    </div>
  );
}
