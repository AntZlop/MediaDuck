import { useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface MediaShelfProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}

export function MediaShelf({ title, subtitle, action, children }: MediaShelfProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragState = useRef({ isDown: false, startX: 0, scrollLeft: 0, dragged: false });

  const scrollBy = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = Math.max(el.clientWidth * 0.78, 360);
    el.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !scrollRef.current) return;
    dragState.current = {
      isDown: true,
      startX: e.pageX - scrollRef.current.offsetLeft,
      scrollLeft: scrollRef.current.scrollLeft,
      dragged: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragState.current.isDown || !scrollRef.current) return;
    const x = e.pageX - scrollRef.current.offsetLeft;
    const walk = x - dragState.current.startX;
    if (Math.abs(walk) > 6) {
      dragState.current.dragged = true;
      scrollRef.current.scrollLeft = dragState.current.scrollLeft - walk;
    }
  };

  const handleMouseUpOrLeave = () => {
    dragState.current.isDown = false;
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragState.current.dragged) {
      e.stopPropagation();
      e.preventDefault();
      dragState.current.dragged = false;
    }
  };

  return (
    <section className="relative group/shelf">
      <div className="flex items-end justify-between mb-4 px-1">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">{title}</h2>
          {subtitle && <p className="text-xs text-zinc-500 mt-0.5">{subtitle}</p>}
        </div>

        <div className="flex items-center gap-2">
          {action}
          <div className="hidden sm:flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => scrollBy('left')}
              aria-label={`Scroll ${title} left`}
              className="w-8 h-8 rounded-full glass-pill flex items-center justify-center text-zinc-400 hover:text-amber-400 hover:border-amber-400/40 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollBy('right')}
              aria-label={`Scroll ${title} right`}
              className="w-8 h-8 rounded-full glass-pill flex items-center justify-center text-zinc-400 hover:text-amber-400 hover:border-amber-400/40 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUpOrLeave}
        onMouseLeave={handleMouseUpOrLeave}
        onClickCapture={handleClickCapture}
        className="flex gap-4 overflow-x-auto no-scrollbar pb-3 pt-1 px-1 cursor-grab active:cursor-grabbing scroll-smooth"
      >
        {children}
      </div>
    </section>
  );
}
