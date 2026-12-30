import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Compass,
  Dices,
  Eye,
  EyeOff,
  Film,
  Flame,
  HardDrive,
  KeyRound,
  Loader2,
  Search,
  Sparkles,
  Star,
  Tv,
  X,
} from 'lucide-react';
import type {
  MediaType,
  MovieItem,
  SavedStreamItem,
  TmdbSearchResult,
  TvShowItem,
  WatchlistItem,
} from '../types/media';
import { extractErrorMessage, mediaDuckApi, toCardPosterUrl } from '../services/api';
import { FallbackArtwork } from '../components/FallbackArtwork';

type StreamCategory = 'all' | 'movie' | 'tv' | 'anime';
type ProviderFilter = 'all' | 'netflix' | 'prime' | 'crunchyroll' | 'aniworld';

interface StreamPageProps {
  hasApiKey: boolean;
  localMovies: MovieItem[];
  localShows: TvShowItem[];
  savedStreams: SavedStreamItem[];
  watchlist: WatchlistItem[];
  onSelectTitle: (tmdbId: number, mediaType: MediaType) => void;
  onToggleSaveStream: (item: Omit<SavedStreamItem, 'id' | 'addedAt'>) => void;
  onToggleWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  onGoToSettings: () => void;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
}

export function StreamPage({
  hasApiKey,
  localMovies,
  localShows,
  savedStreams,
  watchlist,
  onSelectTitle,
  onToggleSaveStream,
  onToggleWatchlist,
  onGoToSettings,
  onNotify,
}: StreamPageProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<StreamCategory>('all');
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [results, setResults] = useState<TmdbSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);

  const localMovieTmdbIds = useMemo(
    () => new Set(localMovies.map((m) => m.tmdbId).filter((id): id is number => Boolean(id))),
    [localMovies]
  );
  const localShowTmdbIds = useMemo(
    () => new Set(localShows.map((s) => s.tmdbId).filter((id): id is number => Boolean(id))),
    [localShows]
  );
  const savedKeys = useMemo(
    () => new Set(savedStreams.map((s) => `${s.mediaType}-${s.tmdbId}`)),
    [savedStreams]
  );
  const watchlistKeys = useMemo(
    () => new Set(watchlist.filter((w) => w.tmdbId).map((w) => `${w.mediaType}-${w.tmdbId}`)),
    [watchlist]
  );

  useEffect(() => {
    if (!hasApiKey) {
      setResults([]);
      return;
    }

    let cancelled = false;
    const trimmed = query.trim();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const req = trimmed
        ? mediaDuckApi.searchStreamCatalog(trimmed, category)
        : mediaDuckApi.getStreamTrending(category);

      void req
        .then((items) => {
          if (!cancelled) {
            setResults(items);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setLoading(false);
            onNotify('error', extractErrorMessage(err, 'Failed to query TMDB catalog.'));
          }
        });
    }, trimmed ? 320 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hasApiKey, query, category, onNotify]);

  // Compute availability per result, provider counts, and filter out unavailable / non-matching providers
  const { visibleResults, hiddenCount, providerCounts } = useMemo(() => {
    const withState = results.map((item) => {
      const isLocal =
        Boolean(item.availability?.local) ||
        (item.mediaType === 'movie'
          ? localMovieTmdbIds.has(item.tmdbId)
          : localShowTmdbIds.has(item.tmdbId));
      const hasNetflix = Boolean(item.availability?.netflix);
      const hasCrunchyroll = Boolean(item.availability?.crunchyroll);
      const hasPrime = Boolean(item.availability?.prime);
      const hasAniWorld = Boolean(item.availability?.aniworld);
      const hasAnySource = isLocal || hasNetflix || hasCrunchyroll || hasPrime || hasAniWorld;

      return {
        item,
        isLocal,
        hasNetflix,
        hasCrunchyroll,
        hasPrime,
        hasAniWorld,
        hasAnySource,
      };
    });

    const unavailableCount = withState.filter((x) => !x.hasAnySource).length;
    const baseVisible = showUnavailable ? withState : withState.filter((x) => x.hasAnySource);

    const counts: Record<ProviderFilter, number> = {
      all: baseVisible.length,
      netflix: baseVisible.filter((x) => x.hasNetflix).length,
      prime: baseVisible.filter((x) => x.hasPrime).length,
      crunchyroll: baseVisible.filter((x) => x.hasCrunchyroll).length,
      aniworld: baseVisible.filter((x) => x.hasAniWorld).length,
    };

    const filtered =
      providerFilter === 'all'
        ? baseVisible
        : baseVisible.filter((x) => {
            if (providerFilter === 'netflix') return x.hasNetflix;
            if (providerFilter === 'prime') return x.hasPrime;
            if (providerFilter === 'crunchyroll') return x.hasCrunchyroll;
            return x.hasAniWorld;
          });

    return {
      visibleResults: filtered,
      hiddenCount: unavailableCount,
      providerCounts: counts,
    };
  }, [results, localMovieTmdbIds, localShowTmdbIds, showUnavailable, providerFilter]);

  const handleSurpriseMe = () => {
    if (visibleResults.length === 0) return;
    const pick = visibleResults[Math.floor(Math.random() * visibleResults.length)];
    onSelectTitle(pick.item.tmdbId, pick.item.mediaType);
  };

  if (!hasApiKey) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-xl mx-auto py-24 text-center space-y-5"
      >
        <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center text-amber-400">
          <KeyRound className="w-8 h-8" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-white">Configure TMDB API Key</h1>
          <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
            The Stream hub uses TMDB to search movies, TV shows, and anime, load episode guides,
            and verify Netflix, Prime Video & Crunchyroll availability (DE). Add your free TMDB
            key in Settings to unlock streaming.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToSettings}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_24px_-6px_rgba(245,158,11,0.7)] transition-colors cursor-pointer"
        >
          Open Settings
        </button>
      </motion.div>
    );
  }

  const tabs: Array<{ id: StreamCategory; label: string; icon: typeof Compass }> = [
    { id: 'all', label: 'All', icon: Flame },
    { id: 'movie', label: 'Movies', icon: Film },
    { id: 'tv', label: 'TV Shows', icon: Tv },
    { id: 'anime', label: 'Anime', icon: Sparkles },
  ];

  const providerPills: Array<{
    id: ProviderFilter;
    label: string;
    dot?: string;
    activeClass: string;
  }> = [
    {
      id: 'all',
      label: 'All',
      activeClass: 'bg-white/15 border-white/25 text-white',
    },
    {
      id: 'netflix',
      label: 'Netflix',
      dot: 'bg-red-500',
      activeClass: 'bg-red-500/20 border-red-500/50 text-red-200',
    },
    {
      id: 'prime',
      label: 'Prime Video',
      dot: 'bg-[#00A8E1]',
      activeClass: 'bg-[#00A8E1]/20 border-[#00A8E1]/55 text-[#7dd3fc]',
    },
    {
      id: 'crunchyroll',
      label: 'Crunchyroll',
      dot: 'bg-orange-500',
      activeClass: 'bg-orange-500/20 border-orange-500/50 text-orange-200',
    },
    {
      id: 'aniworld',
      label: 'AniWorld',
      dot: 'bg-sky-400',
      activeClass: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6 pb-16"
    >
      {/* Header & Unified Search Bar */}
      <div className="rounded-3xl glass-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-1">
              <Compass className="w-3.5 h-3.5" />
              In-App Streaming Hub · Germany (DE)
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Netflix · Prime Video · Crunchyroll · AniWorld
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              Only verified available titles are shown by default — checked live against Netflix
              DE, Prime Video DE, Crunchyroll DE, AniWorld, and your local library.
            </p>
          </div>
        </div>

        {/* Search Input + Category Filter Pills + Surprise Me */}
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search movies, series, or anime (e.g. Solo Leveling, Stranger Things, Arcane)..."
              className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-zinc-950/80 border border-white/10 focus:border-amber-400/55 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-all"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer shrink-0 ${
                    active
                      ? 'bg-amber-400 text-zinc-950 shadow-[0_6px_20px_-6px_rgba(251,191,36,0.75)]'
                      : 'bg-white/[0.05] text-zinc-300 hover:bg-white/[0.09] hover:text-white border border-white/[0.08]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}

            <button
              type="button"
              onClick={handleSurpriseMe}
              disabled={visibleResults.length === 0 || loading}
              title="Surprise Me — pick a random title"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/[0.05] text-amber-300 hover:bg-amber-400/15 hover:border-amber-400/40 border border-white/[0.08] transition-all cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Dices className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Surprise Me</span>
            </button>
          </div>
        </div>

        {/* Provider Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-medium text-zinc-500 mr-1">Provider:</span>
          {providerPills.map((pill) => {
            const active = providerFilter === pill.id;
            const count = providerCounts[pill.id];
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setProviderFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                  active
                    ? pill.activeClass
                    : 'bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]'
                }`}
              >
                {pill.dot && <span className={`w-1.5 h-1.5 rounded-full ${pill.dot}`} />}
                <span>{pill.label}</span>
                {count > 0 && (
                  <span className="text-[10px] opacity-70 tabular-nums">{count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section Title + Show Unavailable Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-semibold text-zinc-100">
            {query.trim()
              ? `Available Results for “${query.trim()}”`
              : category === 'anime'
              ? 'Popular Anime (DE Streamable)'
              : category === 'movie'
              ? 'Popular Movies on Netflix, Prime Video & Crunchyroll (DE)'
              : category === 'tv'
              ? 'Popular TV Shows on Netflix, Prime Video & Crunchyroll (DE)'
              : 'Popular Now on Netflix, Prime Video & Crunchyroll (DE)'}
          </h2>
          {loading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-amber-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Checking availability...
            </span>
          )}
        </div>

        {(hiddenCount > 0 || showUnavailable) && (
          <button
            type="button"
            onClick={() => setShowUnavailable((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              showUnavailable
                ? 'bg-amber-400/15 border-amber-400/35 text-amber-300'
                : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]'
            }`}
          >
            {showUnavailable ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>
              Show unavailable
              {!showUnavailable && hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ''}
            </span>
          </button>
        )}
      </div>

      {/* Poster Grid */}
      {!loading && visibleResults.length === 0 ? (
        <div className="py-20 text-center space-y-3 rounded-3xl glass-panel">
          <p className="text-sm text-zinc-400">
            {providerFilter !== 'all'
              ? 'No titles match the selected streaming provider filter.'
              : hiddenCount > 0
              ? `Found ${hiddenCount} matching title${hiddenCount !== 1 ? 's' : ''}, but none are currently available on Netflix DE, Prime Video DE, Crunchyroll DE, AniWorld, or in your local library.`
              : 'No streamable titles found. Try a different search term or category.'}
          </p>
          {providerFilter !== 'all' ? (
            <button
              type="button"
              onClick={() => setProviderFilter('all')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 cursor-pointer"
            >
              Show all providers
            </button>
          ) : (
            hiddenCount > 0 &&
            !showUnavailable && (
              <button
                type="button"
                onClick={() => setShowUnavailable(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                Show unavailable titles
              </button>
            )
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
          {visibleResults.map(
            ({ item, isLocal, hasNetflix, hasCrunchyroll, hasPrime, hasAniWorld, hasAnySource }) => {
              const isSaved = savedKeys.has(`${item.mediaType}-${item.tmdbId}`);
              const isWatchlisted = watchlistKeys.has(`${item.mediaType}-${item.tmdbId}`);
              return (
                <div
                  key={`${item.mediaType}-${item.tmdbId}`}
                  tabIndex={0}
                  data-nav-item="true"
                  onClick={() => onSelectTitle(item.tmdbId, item.mediaType)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTitle(item.tmdbId, item.mediaType);
                    }
                  }}
                  className={`md-poster-card group text-left outline-none cursor-pointer ${
                    hasAnySource ? '' : 'opacity-55 hover:opacity-85'
                  }`}
                >
                  <div className="md-poster-wrap relative">
                    <div className="md-poster-frame md-dark-media-overlay relative z-[1] aspect-[2/3] rounded-2xl overflow-hidden bg-zinc-900 border border-white/[0.08]">
                    {item.posterUrl ? (
                      <img
                        src={toCardPosterUrl(item.posterUrl)}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <FallbackArtwork title={item.title} year={item.year} variant="poster" />
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-transparent to-black/40 opacity-85 group-hover:opacity-100 transition-opacity" />

                    {/* Top Badges + Quick Watchlist & Library Buttons */}
                    <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1">
                      <div className="flex flex-col gap-1">
                        <span className="px-2 py-0.5 rounded-md bg-zinc-950/80 border border-white/10 text-[10px] font-bold uppercase text-zinc-200 backdrop-blur-md w-fit">
                          {item.mediaType === 'movie' ? 'Movie' : 'Series'}
                        </span>
                        {isLocal && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/90 text-zinc-950 text-[10px] font-bold shadow w-fit">
                            <HardDrive className="w-2.5 h-2.5" />
                            Local
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatchlist({
                              tmdbId: item.tmdbId,
                              mediaType: item.mediaType,
                              title: item.title,
                              posterPath: item.posterUrl,
                              year: item.year,
                              rating: item.rating,
                            });
                          }}
                          title={isWatchlisted ? 'Remove from My Watchlist' : 'Add to My Watchlist'}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center border backdrop-blur-md transition-all cursor-pointer ${
                            isWatchlisted
                              ? 'bg-amber-400 text-zinc-950 border-amber-300 shadow-[0_4px_14px_-2px_rgba(251,191,36,0.75)] opacity-100 hover:bg-red-500 hover:border-red-400 hover:text-white'
                              : 'bg-zinc-950/80 text-zinc-200 border-white/15 hover:bg-amber-400 hover:text-zinc-950 hover:border-amber-300 opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <Bookmark className={`w-3.5 h-3.5 ${isWatchlisted ? 'fill-current' : ''}`} />
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSaveStream({
                              tmdbId: item.tmdbId,
                              mediaType: item.mediaType,
                              title: item.title,
                              originalTitle: item.originalTitle,
                              year: item.year,
                              overview: item.overview,
                              rating: item.rating,
                              posterUrl: item.posterUrl,
                              backdropUrl: item.backdropUrl,
                              providers: {
                                netflix: hasNetflix,
                                crunchyroll: hasCrunchyroll,
                                prime: hasPrime,
                                aniworld: hasAniWorld,
                              },
                            });
                          }}
                          title={isSaved ? 'Remove from Library' : 'Add to Library'}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center border backdrop-blur-md transition-all cursor-pointer ${
                            isSaved
                              ? 'bg-emerald-500/90 text-zinc-950 border-emerald-400 opacity-100 hover:bg-red-500 hover:border-red-400 hover:text-white'
                              : 'bg-zinc-950/80 text-zinc-200 border-white/15 hover:bg-emerald-400 hover:text-zinc-950 hover:border-emerald-300 opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {isSaved ? (
                            <BookmarkCheck className="w-3.5 h-3.5" />
                          ) : (
                            <BookmarkPlus className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Bottom Available Provider Pills + Rating */}
                    <div className="absolute bottom-2 left-2 right-2 flex items-end justify-between gap-1">
                      <div className="flex flex-wrap items-center gap-1">
                        {hasNetflix && (
                          <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-[9px] font-bold text-white shadow">
                            NF
                          </span>
                        )}
                        {hasCrunchyroll && (
                          <span className="px-1.5 py-0.5 rounded bg-orange-500/90 text-[9px] font-bold text-white shadow">
                            CR
                          </span>
                        )}
                        {hasPrime && (
                          <span className="px-1.5 py-0.5 rounded bg-[#00A8E1]/95 text-[9px] font-bold text-white shadow">
                            PV
                          </span>
                        )}
                        {hasAniWorld && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/90 text-[9px] font-bold text-white shadow">
                            AW
                          </span>
                        )}
                        {!hasAnySource && (
                          <span className="px-1.5 py-0.5 rounded bg-zinc-900/90 border border-white/10 text-[9px] font-semibold text-zinc-400">
                            Unavailable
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

                  <div className="mt-2.5 px-0.5">
                    <p className="text-xs font-semibold text-zinc-100 group-hover:text-amber-300 transition-colors truncate">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-0.5">{item.year ?? 'TBA'}</p>
                  </div>
                </div>
              );
            }
          )}
        </div>
      )}
    </motion.div>
  );
}
