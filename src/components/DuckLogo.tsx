import { motion } from 'framer-motion';
import logoUrl from '../assets/logo.png';

interface DuckLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
  interactive?: boolean;
}

export function DuckLogo({
  size = 38,
  showWordmark = false,
  className = '',
  interactive = true,
}: DuckLogoProps) {
  return (
    <motion.div
      className={`inline-flex items-center gap-2.5 select-none ${className}`}
      whileHover={interactive ? 'hover' : undefined}
      initial="rest"
    >
      <motion.img
        src={logoUrl}
        alt="MediaDuck"
        width={size}
        height={size}
        draggable={false}
        style={{ width: size, height: size }}
        className="shrink-0 object-contain drop-shadow-[0_4px_14px_rgba(245,158,11,0.3)]"
        variants={{
          rest: { rotate: 0, scale: 1 },
          hover: {
            rotate: -4,
            scale: 1.07,
            transition: { type: 'spring', stiffness: 420, damping: 18 },
          },
        }}
      />

      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className="text-lg font-bold tracking-tight text-zinc-100">
            Media<span className="text-amber-400">Duck</span>
          </span>
          <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-zinc-500 mt-0.5">
            Local Cinema
          </span>
        </div>
      )}
    </motion.div>
  );
}
