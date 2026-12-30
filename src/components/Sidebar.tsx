import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  Compass,
  Film,
  Home,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Square,
  Tv,
  X,
} from 'lucide-react';
import type { PlaybackStatusEvent, ScanProgressEvent } from '../types/media';
import { formatTimestamp } from '../services/api';
import { DuckLogo } from './DuckLogo';

export type NavTab = 'home' | 'movies' | 'shows' | 'stream' | 'settings';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  movieCount: number;
  showCount: number;
  scanProgress: ScanProgressEvent;
  onScan: () => void;
  playbackStatus: PlaybackStatusEvent;
  onStopPlayback: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  movieCount,
  showCount,
  scanProgress,
  onScan,
  playbackStatus,
  onStopPlayback,
}: SidebarProps) {
  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'movies', label: 'Movies', icon: Film, badge: movieCount },
    { id: 'shows', label: 'TV Shows', icon: Tv, badge: showCount },
    { id: 'stream', label: 'Stream', icon: Compass },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const scanPct =
    scanProgress.total > 0
      ? Math.min(100, Math.round((scanProgress.current / scanProgress.total) * 100))
      : 0;

  return (
    <aside className="md-sidebar w-[232px] shrink-0 h-full flex flex-col justify-between p-4 select-none">
      <div>
        {/* Brand Header */}
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="w-full flex items-center px-2 py-2 rounded-2xl hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
        >
          <DuckLogo size={38} showWordmark />
        </button>

        {/* Primary Navigation */}
        <nav className="mt-7 flex flex-col gap-1.5" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'text-amber-300'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="sidebarActivePill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="md-sketch-badge absolute inset-0 rounded-xl bg-amber-400/12 border border-amber-400/25"
                  />
                )}
                <span className="relative z-10 flex items-center gap-3">
                  <Icon
                    className={`w-[18px] h-[18px] ${
                      isActive ? 'text-amber-400' : 'text-zinc-500'
                    }`}
                  />
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`relative z-10 text-[11px] px-2 py-0.5 rounded-md font-semibold ${
                      isActive
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-white/[0.06] text-zinc-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Controls: Active MPV Session + Library Scan */}
      <div className="flex flex-col gap-3">
        {playbackStatus.active && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-3 rounded-2xl bg-amber-500/10 border border-amber-400/30"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-400">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                MPV Playing
              </span>
              <button
                type="button"
                onClick={onStopPlayback}
                title="Stop MPV"
                className="p-1 rounded-lg bg-zinc-950/70 text-zinc-300 hover:text-red-400 transition-colors cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            </div>
            <p className="mt-1.5 text-xs font-medium text-zinc-100 truncate">
              {playbackStatus.title}
            </p>
            {playbackStatus.durationSeconds > 0 && (
              <p className="mt-1 text-[11px] text-zinc-400 font-mono">
                {formatTimestamp(playbackStatus.positionSeconds)} /{' '}
                {formatTimestamp(playbackStatus.durationSeconds)}
              </p>
            )}
          </motion.div>
        )}

        {/* Scan Library Card */}
        <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.07]">
          <button
            type="button"
            disabled={scanProgress.scanning}
            onClick={onScan}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-amber-400/15 hover:text-amber-300 hover:border-amber-400/30 border border-white/[0.08] text-xs font-semibold text-zinc-200 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            {scanProgress.scanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {scanProgress.scanning ? `Scanning (${scanPct}%)` : 'Scan Library'}
          </button>

          {scanProgress.scanning && (
            <div className="mt-2.5">
              <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-amber-400 transition-all duration-300"
                  style={{ width: `${Math.max(scanPct, 8)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[10px] text-zinc-400 truncate" title={scanProgress.message}>
                {scanProgress.message}
              </p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  canGoBack: boolean;
  onGoBack: () => void;
  title?: string;
}

export function TopBar({
  searchQuery,
  onSearchChange,
  canGoBack,
  onGoBack,
  title,
}: TopBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <header className="md-topbar sticky top-0 z-30 h-16 px-6 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        {canGoBack && (
          <motion.button
            type="button"
            whileHover={{ x: -2 }}
            whileTap={{ scale: 0.94 }}
            onClick={onGoBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-pill text-xs font-medium text-zinc-200 hover:text-amber-300 hover:border-amber-400/40 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </motion.button>
        )}
        {title && (
          <h2 className="text-sm font-semibold text-zinc-300 truncate">{title}</h2>
        )}
      </div>

      {/* Global Live Search */}
      <div className="md-search-wrap relative w-full max-w-md">
        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search movies, shows, genres, cast..."
          className="w-full pl-10 pr-16 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.07] focus:bg-white/[0.09] border border-white/[0.08] focus:border-amber-400/50 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-all"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <kbd className="hidden sm:inline-block absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono text-zinc-500 bg-white/[0.05] rounded border border-white/10">
            Ctrl K
          </kbd>
        )}
      </div>
    </header>
  );
}
