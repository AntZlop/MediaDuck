import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Compass, Film, FolderPlus, HardDrive } from 'lucide-react';
import type { MovieItem, SavedStreamItem, WatchlistItem } from '../types/media';
import { FilterBar, type SortOption, type WatchFilter } from '../components/FilterBar';
import { MediaCard } from '../components/MediaCard';
import { SavedStreamCard } from '../components/SavedStreamCard';

interface MoviesPageProps {
  movies: MovieItem[];
  savedStreamMovies: SavedStreamItem[];
  watchlist: WatchlistItem[];
  onToggleWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  onSelectMovie: (movie: MovieItem) => void;
  onQuickPlayMovie: (movie: MovieItem) => void;
  onSelectStreamMovie: (item: SavedStreamItem) => void;
  onRemoveStreamMovie: (item: SavedStreamItem) => void;
  onOpenSettings: () => void;
  onOpenStreamTab: () => void;
}

export function MoviesPage({
  movies,
  savedStreamMovies,
  watchlist,
  onToggleWatchlist,
  onSelectMovie,
  onQuickPlayMovie,
  onSelectStreamMovie,
  onRemoveStreamMovie,
  onOpenSettings,
  onOpenStreamTab,
}: MoviesPageProps) {
  const [selectedGenre, setSelectedGenre] = useState('all');
  const [watchFilter, setWatchFilter] = useState<WatchFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('recent');

  const genres = useMemo(() => {
    const set = new Set<string>();
    for (const m of movies) {
      for (const g of m.genres) set.add(g);
    }
    for (const s of savedStreamMovies) {
      for (const g of s.genres ?? []) set.add(g);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [movies, savedStreamMovies]);

  const filteredLocal = useMemo(() => {
    let list = [...movies];

    if (selectedGenre !== 'all') {
      list = list.filter((m) => m.genres.includes(selectedGenre));
    }
    if (watchFilter === 'watched') {
      list = list.filter((m) => m.progress.watched);
    } else if (watchFilter === 'unwatched') {
      list = list.filter((m) => !m.progress.watched);
    }

    list.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'year') return (b.year ?? 0) - (a.year ?? 0);
      if (sortBy === 'rating') return (b.rating ?? 0) - (a.rating ?? 0);
      return b.addedAt - a.addedAt;
    });

    return list;
  }, [movies, selectedGenre, watchFilter, sortBy]);

  const filteredStream = useMemo(() => {
    let list = [...savedStreamMovies];

    if (selectedGenre !== 'all') {
      list = list.filter((s) => (s.genres ?? []).includes(selectedGenre));
    }

    list.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'year') return (b.year ?? 0) - (a.year ?? 0);
      if (sortBy === 'rating') return (b.rating ?? 0) - (a.rating ?? 0);
      return b.addedAt - a.addedAt;
    });

    return list;
  }, [savedStreamMovies, selectedGenre, sortBy]);

  const totalItems = movies.length + savedStreamMovies.length;

  const isMovieWatchlisted = (m: MovieItem) =>
    watchlist.some(
      (w) =>
        w.mediaType === 'movie' &&
        ((m.tmdbId && w.tmdbId === m.tmdbId) || w.localItemId === m.id)
    );

  const handleSurpriseMe = () => {
    const pool: Array<{ kind: 'local'; movie: MovieItem } | { kind: 'stream'; item: SavedStreamItem }> = [
      ...filteredLocal.map((movie) => ({ kind: 'local' as const, movie })),
      ...filteredStream.map((item) => ({ kind: 'stream' as const, item })),
    ];
    if (pool.length === 0) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick.kind === 'local') onSelectMovie(pick.movie);
    else onSelectStreamMovie(pick.item);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6 pb-14"
    >
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Movies</h1>
          <p className="text-xs text-zinc-500 mt-1">
            Your local films and saved streaming movies in one place
          </p>
        </div>
      </div>

      {totalItems === 0 ? (
        <div className="rounded-3xl glass-panel p-14 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-400/10 border border-amber-400/25 flex items-center justify-center text-amber-400 mb-4">
            <Film className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-semibold text-zinc-100">No movies in your library yet</h3>
          <p className="mt-1.5 text-sm text-zinc-400 max-w-md mx-auto">
            Add a local Movies folder in Settings or save movies from the Stream tab to see them
            here.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 text-zinc-950 text-sm font-semibold hover:bg-amber-300 transition-colors cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              Manage Folders
            </button>
            <button
              type="button"
              onClick={onOpenStreamTab}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl glass-pill text-zinc-200 hover:text-amber-300 hover:border-amber-400/40 text-sm font-semibold transition-colors cursor-pointer"
            >
              <Compass className="w-4 h-4 text-amber-400" />
              Browse Stream
            </button>
          </div>
        </div>
      ) : (
        <>
          <FilterBar
            genres={genres}
            selectedGenre={selectedGenre}
            onGenreChange={setSelectedGenre}
            watchFilter={watchFilter}
            onWatchFilterChange={setWatchFilter}
            sortBy={sortBy}
            onSortChange={setSortBy}
            totalShown={filteredLocal.length + filteredStream.length}
            onSurpriseMe={handleSurpriseMe}
          />

          {/* 1. Local Movies Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <HardDrive className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                  Local
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[11px] font-semibold text-zinc-400">
                  {filteredLocal.length}
                </span>
              </div>
            </div>

            {filteredLocal.length === 0 ? (
              <div className="py-8 px-5 rounded-2xl bg-white/[0.02] border border-dashed border-white/[0.07] text-center text-xs text-zinc-500">
                {movies.length === 0
                  ? 'No local movie folders scanned yet.'
                  : 'No local movies match the selected filters.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
                {filteredLocal.map((movie) => (
                  <MediaCard
                    key={movie.id}
                    item={movie}
                    inWatchlist={isMovieWatchlisted(movie)}
                    onToggleWatchlist={() =>
                      onToggleWatchlist({
                        tmdbId: movie.tmdbId,
                        localItemId: movie.id,
                        mediaType: 'movie',
                        title: movie.title,
                        posterPath: movie.posterUrl || movie.posterPath,
                        year: movie.year,
                        rating: movie.rating,
                      })
                    }
                    onSelect={() => onSelectMovie(movie)}
                    onQuickPlay={() => onQuickPlayMovie(movie)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Subtle OLED-Dark Horizontal Divider */}
          <hr className="border-0 border-t border-white/[0.08] my-2" />

          {/* 2. Saved Stream Movies Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Compass className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-200">
                  Stream
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[11px] font-semibold text-zinc-400">
                  {filteredStream.length}
                </span>
              </div>

              {savedStreamMovies.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenStreamTab}
                  className="text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  Discover in Stream →
                </button>
              )}
            </div>

            {filteredStream.length === 0 ? (
              <div className="py-8 px-5 rounded-2xl bg-white/[0.02] border border-dashed border-white/[0.07] text-center text-xs text-zinc-500">
                {savedStreamMovies.length === 0
                  ? 'No streaming movies saved yet. Click the bookmark icon on any movie in the Stream tab to add it here.'
                  : 'No saved streaming movies match the selected genre.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
                {filteredStream.map((item) => (
                  <SavedStreamCard
                    key={item.id}
                    item={item}
                    onSelect={() => onSelectStreamMovie(item)}
                    onRemove={() => onRemoveStreamMovie(item)}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </motion.div>
  );
}
