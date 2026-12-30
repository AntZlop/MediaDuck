import { motion } from 'framer-motion';

interface DuckPlayButtonProps {
  label: string;
  sublabel?: string;
  onClick: () => void;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  className?: string;
}

export function DuckPlayButton({
  label,
  sublabel,
  onClick,
  size = 'md',
  variant = 'primary',
  disabled = false,
  className = '',
}: DuckPlayButtonProps) {
  const sizeClasses =
    size === 'lg'
      ? 'px-6 py-3.5 text-base gap-3 rounded-2xl'
      : size === 'sm'
      ? 'px-3.5 py-2 text-xs gap-2 rounded-xl'
      : 'px-5 py-2.5 text-sm gap-2.5 rounded-xl';

  const variantClasses =
    variant === 'primary'
      ? 'bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 text-zinc-950 font-semibold shadow-[0_8px_30px_-8px_rgba(245,158,11,0.65)] hover:shadow-[0_12px_36px_-6px_rgba(251,191,36,0.8)]'
      : 'glass-pill text-zinc-100 font-medium hover:bg-white/10 hover:border-amber-400/40';

  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      initial="rest"
      whileHover="hover"
      whileTap={{ scale: 0.97 }}
      className={`group relative inline-flex items-center justify-center overflow-hidden cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${sizeClasses} ${variantClasses} ${className}`}
    >
      {/* Wing-sweep light sheen on hover */}
      {variant === 'primary' && (
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent -skew-x-12"
          variants={{
            rest: { x: '-140%' },
            hover: { x: '140%', transition: { duration: 0.65, ease: 'easeInOut' } },
          }}
        />
      )}

      {/* Duck bill play triangle micro-bounce */}
      <motion.svg
        width={size === 'lg' ? 20 : size === 'sm' ? 14 : 17}
        height={size === 'lg' ? 20 : size === 'sm' ? 14 : 17}
        viewBox="0 0 24 24"
        fill="none"
        className="relative z-10 shrink-0"
        variants={{
          rest: { x: 0, rotate: 0, scale: 1 },
          hover: {
            x: [0, 2.5, 1],
            rotate: [0, -6, 0],
            scale: 1.12,
            transition: { duration: 0.35, ease: 'easeOut' },
          },
        }}
      >
        <path
          d="M5.5 4.8C5.5 3.6 6.8 2.9 7.8 3.5L19.6 10.7C20.6 11.3 20.6 12.7 19.6 13.3L7.8 20.5C6.8 21.1 5.5 20.4 5.5 19.2V4.8Z"
          fill="currentColor"
        />
      </motion.svg>

      <span className="relative z-10 flex flex-col items-start leading-tight">
        <span>{label}</span>
        {sublabel && (
          <span
            className={`text-[11px] font-normal ${
              variant === 'primary' ? 'text-zinc-900/75' : 'text-zinc-400'
            }`}
          >
            {sublabel}
          </span>
        )}
      </span>
    </motion.button>
  );
}
