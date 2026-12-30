import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Bookmark, KeyRound, Star, X } from 'lucide-react';
import type {
  AppSettings,
  MediaType,
  MovieItem,
  SavedStreamItem,
  StreamWatchRecord,
  StreamWatchedState,
  TvShowItem,
  WatchlistItem,
} from '../types/media';
import {
  buildContinueWatchingList,
  type ContinueWatchingItem,
  toCardPosterUrl,
} from '../services/api';
import { ContinueWatchingRow } from '../components/ContinueWatchingRow';
import { FallbackArtwork } from '../components/FallbackArtwork';
import { HeroBanner } from '../components/HeroBanner';
import { MediaCard } from '../components/MediaCard';
import { MediaShelf } from '../components/MediaShelf';
import { OnboardingView } from '../components/OnboardingView';
import { SavedStreamCard } from '../components/SavedStreamCard';

interface HomePageProps {
  movies: MovieItem[];
  shows: TvShowItem[];
  savedStreams: SavedStreamItem[];
  watchlist: WatchlistItem[];
  streamWatchHistory: StreamWatchRecord[];
  streamWatched: Record<string, StreamWatchedState>;
  settings: AppSettings;
  scanning: boolean;
  onSelectMovie: (movie: MovieItem) => void;
  onSelectShow: (show: TvShowItem) => void;
  onSelectStreamItem: (item: SavedStreamItem) => void;
  onSelectStreamTitle: (tmdbId: number, mediaType: MediaType) => void;
  onSelectWatchlistItem: (item: WatchlistItem) => void;
  onToggleWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  onRemoveStreamItem: (item: SavedStreamItem) => void;
  onQuickPlayMovie: (movie: MovieItem) => void;
  onQuickPlayShow: (show: TvShowItem) => void;
  onPlayContinueItem: (item: ContinueWatchingItem) => void;
  onRemoveContinueItem: (item: ContinueWatchingItem) => void;
  onAddFolder: (folderPath: string, type: MediaType) => Promise<void>;
  onSaveApiKey: (key: string) => Promise<void>;
  onScanNow: () => Promise<void>;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
  onGoToMovies: () => void;
  onGoToShows: () => void;
  onGoToStream: () => void;
  onGoToSettings: () => void;
}

export function HomePage({
  movies,
  shows,
  savedStreams,
  watchlist,
  streamWatchHistory,
  streamWatched,
  settings,
  scanning,
  onSelectMovie,
  onSelectShow,
  onSelectStreamItem,
  onSelectStreamTitle,
  onSelectWatchlistItem,
  onToggleWatchlist,
  onRemoveStreamItem,
  onQuickPlayMovie,
  onQuickPlayShow,
  onPlayContinueItem,
  onRemoveContinueItem,
  onAddFolder,
  onSaveApiKey,
  onScanNow,
  onNotify,
  onGoToMovies,
  onGoToShows,
  onGoToStream,
  onGoToSettings,
}: HomePageProps) {
  const [dismissedApiBanner, setDismissedApiBanner] = useState(false);
  const allItems = useMemo<Array<MovieItem | TvShowItem>>(
    () => [...movies, ...shows],
    [movies, shows]
  );

  const continueWatching = useMemo(
    () => buildContinueWatchingList(movies, shows, streamWatchHistory),
    [movies, shows, streamWatchHistory]
  );

  const featuredItems = useMemo(() => {
    const scored = [...allItems].sort((a, b) => {
      const score = (x: MovieItem | TvShowItem) =>
        (x.backdropPath ? 40 : 0) +
        (x.overview ? 15 : 0) +
        (x.rating ?? 5) * 3 +
        (x.addedAt > Date.now() - 7 * 86400_000 ? 10 : 0);
      return score(b) - score(a);
    });
    return scored.slice(0, 5);
  }, [allItems]);

  const recentlyAdded = useMemo(
    () => [...allItems].sort((a, b) => b.addedAt - a.addedAt).slice(0, 16),
    [allItems]
  );

  const ultraHdItems = useMemo(() => {
    return allItems.filter((item) => {
      const tech =
        item.type === 'movie'
          ? item.technical
          : item.episodes.find((e) => e.technical?.resolutionLabel === '4K UHD' || e.technical?.hdrFormat)
              ?.technical;
      return tech?.resolutionLabel === '4K UHD' || Boolean(tech?.hdrFormat);
    });
  }, [allItems]);

  const topRatedMovies = useMemo(
    () =>
      [...movies]
        .filter((m) => (m.rating ?? 0) > 0)
        .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
        .slice(0, 16),
    [movies]
  );

  const topGenreShelf = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allItems) {
      for (const g of item.genres) {
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0 || sorted[0][1] < 2) return null;
    const genre = sorted[0][0];
    return {
      genre,
      items: allItems.filter((i) => i.genres.includes(genre)).slice(0, 16),
    };
  }, [allItems]);

  if (
    allItems.length === 0 &&
    savedStreams.length === 0 &&
    continueWatching.length === 0 &&
    watchlist.length === 0
  ) {
    return (
      <OnboardingView
        settings={settings}
        onAddFolder={onAddFolder}
        onSaveApiKey={onSaveApiKey}
        onScanNow={onScanNow}
        onNotify={onNotify}
        scanning={scanning}
      />
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-10 pb-12"
    >
      {/* First-launch TMDB API Key Guidance Banner */}
      {!settings.tmdbApiKey.trim() && !dismissedApiBanner && (
        <div className="rounded-2xl glass-panel border border-amber-400/30 bg-amber-400/[0.06] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center text-amber-400 shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-zinc-100">
                Add your free TMDB API key to unlock posters &amp; streaming discovery
              </p>
              <p className="text-xs text-zinc-400 mt-0.5">
                Head to <span className="text-zinc-200 font-medium">Settings → Streaming &amp; Providers</span>{' '}
                to paste your personal TMDB key.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onGoToSettings}
              className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold transition-colors cursor-pointer"
            >
              Open Settings
            </button>
            <button
              type="button"
              onClick={() => setDismissedApiBanner(true)}
              aria-label="Dismiss TMDB banner"
              className="p-2 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Continue Watching Row at the top of Home */}
      <ContinueWatchingRow
        items={continueWatching}
        onPlay={onPlayContinueItem}
        onOpenDetail={(cw) => {
          if (cw.movie) onSelectMovie(cw.movie);
          else if (cw.show) onSelectShow(cw.show);
          else if (cw.streamRecord) {
            onSelectStreamTitle(cw.streamRecord.tmdbId, cw.streamRecord.mediaType);
          }
        }}
        onRemove={onRemoveContinueItem}
      />

      {/* My Watchlist Row (right below Continue Watching, hidden when empty) */}
      {watchlist.length > 0 && (
        <MediaShelf
          title="My Watchlist"
          subtitle="Movies, shows & anime you bookmarked to watch later"
        >
          {watchlist.map((wl) => (
            <div
              key={wl.id}
              tabIndex={0}
              data-nav-item="true"
              onClick={() => onSelectWatchlistItem(wl)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectWatchlistItem(wl);
                }
              }}
              className="md-poster-card group relative flex flex-col cursor-pointer select-none outline-none shrink-0 w-[166px] sm:w-[180px]"
            >
              <div className="md-poster-wrap relative">
                <div className="md-poster-frame md-dark-media-overlay relative z-[1] aspect-[2/3] w-full rounded-2xl overflow-hidden bg-[#12141b] border border-white/8">
                  {wl.posterPath ? (
                    <img
                      src={toCardPosterUrl(wl.posterPath)}
                      alt={wl.title}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.06] will-change-transform"
                    />
                  ) : (
                    <FallbackArtwork title={wl.title} year={wl.year} variant="poster" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/35 opacity-80 group-hover:opacity-100 transition-opacity" />

                  <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-950/80 border border-white/10 text-[10px] font-bold uppercase text-amber-300 backdrop-blur-md">
                      <Bookmark className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                      {wl.mediaType === 'movie' ? 'Movie' : 'Series'}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleWatchlist({
                          tmdbId: wl.tmdbId,
                          localItemId: wl.localItemId,
                          mediaType: wl.mediaType,
                          title: wl.title,
                          posterPath: wl.posterPath,
                          year: wl.year,
                          rating: wl.rating,
                        });
                      }}
                      title="Remove from My Watchlist"
                      className="w-6 h-6 rounded-lg bg-zinc-950/85 border border-white/15 text-zinc-300 hover:bg-red-500 hover:border-red-400 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {wl.rating ? (
                    <div className="absolute bottom-2 right-2">
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-zinc-950/85 border border-white/10 text-[10px] font-semibold text-amber-400">
                        <Star className="w-2.5 h-2.5 fill-amber-400" />
                        {wl.rating.toFixed(1)}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="mt-2.5 px-0.5">
                <h3 className="text-sm font-medium text-zinc-100 truncate group-hover:text-amber-300 transition-colors">
                  {wl.title}
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {wl.year ?? (wl.mediaType === 'movie' ? 'Movie' : 'Series')}
                </p>
              </div>
            </div>
          ))}
        </MediaShelf>
      )}

      {/* Hero Banner (Local Featured) */}
      {featuredItems.length > 0 && (
        <HeroBanner
          featuredItems={featuredItems}
          onPlay={(item) =>
            item.type === 'movie' ? onQuickPlayMovie(item) : onQuickPlayShow(item)
          }
          onOpenDetail={(item) =>
            item.type === 'movie' ? onSelectMovie(item) : onSelectShow(item)
          }
        />
      )}

      {/* My Streaming Library Row (Saved from Stream Tab) */}
      {savedStreams.length > 0 && (
        <MediaShelf
          title="My Streaming Library"
          subtitle="Saved movies, series & anime from Netflix, Crunchyroll, Prime Video, and AniWorld"
          action={
            <button
              type="button"
              onClick={onGoToStream}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
            >
              Browse Stream →
            </button>
          }
        >
          {savedStreams.map((item) => {
            const watchedState = streamWatched[`${item.mediaType}:${item.tmdbId}`];
            const isWatched = Boolean(watchedState?.movieWatched);
            return (
              <SavedStreamCard
                key={item.id}
                item={item}
                watched={isWatched}
                widthClass="shrink-0 w-[166px] sm:w-[180px]"
                onSelect={() => onSelectStreamItem(item)}
                onRemove={() => onRemoveStreamItem(item)}
              />
            );
          })}
        </MediaShelf>
      )}

      {/* Recently Added */}
      {recentlyAdded.length > 0 && (
        <MediaShelf title="Recently Added" subtitle="Latest additions across your local folders">
          {recentlyAdded.map((item) => (
            <MediaCard
              key={item.id}
              item={item}
              widthClass="shrink-0 w-[166px] sm:w-[180px]"
              onSelect={() =>
                item.type === 'movie' ? onSelectMovie(item) : onSelectShow(item)
              }
              onQuickPlay={() =>
                item.type === 'movie' ? onQuickPlayMovie(item) : onQuickPlayShow(item)
              }
            />
          ))}
        </MediaShelf>
      )}

      {/* 4K & HDR Showcase */}
      {ultraHdItems.length > 0 && (
        <MediaShelf
          title="4K UHD & HDR Showcase"
          subtitle="Reference-grade native MPV playback"
        >
          {ultraHdItems.map((item) => (
            <MediaCard
              key={item.id}
              item={item}
              widthClass="shrink-0 w-[166px] sm:w-[180px]"
              onSelect={() =>
                item.type === 'movie' ? onSelectMovie(item) : onSelectShow(item)
              }
              onQuickPlay={() =>
                item.type === 'movie' ? onQuickPlayMovie(item) : onQuickPlayShow(item)
              }
            />
          ))}
        </MediaShelf>
      )}

      {/* Top Rated Movies */}
      {topRatedMovies.length > 0 && (
        <MediaShelf
          title="Top Rated Movies"
          action={
            <button
              type="button"
              onClick={onGoToMovies}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
            >
              View all →
            </button>
          }
        >
          {topRatedMovies.map((movie) => (
            <MediaCard
              key={movie.id}
              item={movie}
              widthClass="shrink-0 w-[166px] sm:w-[180px]"
              onSelect={() => onSelectMovie(movie)}
              onQuickPlay={() => onQuickPlayMovie(movie)}
            />
          ))}
        </MediaShelf>
      )}

      {/* TV Shows Shelf */}
      {shows.length > 0 && (
        <MediaShelf
          title="TV Shows"
          action={
            <button
              type="button"
              onClick={onGoToShows}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
            >
              View all →
            </button>
          }
        >
          {shows.slice(0, 16).map((show) => (
            <MediaCard
              key={show.id}
              item={show}
              widthClass="shrink-0 w-[166px] sm:w-[180px]"
              onSelect={() => onSelectShow(show)}
              onQuickPlay={() => onQuickPlayShow(show)}
            />
          ))}
        </MediaShelf>
      )}

      {/* Dynamic Top Genre Shelf */}
      {topGenreShelf && (
        <MediaShelf title={`Because you have ${topGenreShelf.genre}`}>
          {topGenreShelf.items.map((item) => (
            <MediaCard
              key={item.id}
              item={item}
              widthClass="shrink-0 w-[166px] sm:w-[180px]"
              onSelect={() =>
                item.type === 'movie' ? onSelectMovie(item) : onSelectShow(item)
              }
              onQuickPlay={() =>
                item.type === 'movie' ? onQuickPlayMovie(item) : onQuickPlayShow(item)
              }
            />
          ))}
        </MediaShelf>
      )}
    </motion.div>
  );
}
