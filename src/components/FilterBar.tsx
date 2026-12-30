import { ArrowUpDown, Dices, Filter } from 'lucide-react';

export type WatchFilter = 'all' | 'unwatched' | 'watched';
export type SortOption = 'recent' | 'title' | 'year' | 'rating';

interface FilterBarProps {
  genres: string[];
  selectedGenre: string;
  onGenreChange: (genre: string) => void;
  watchFilter: WatchFilter;
  onWatchFilterChange: (status: WatchFilter) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  totalShown: number;
  onSurpriseMe?: () => void;
}

export function FilterBar({
  genres,
  selectedGenre,
  onGenreChange,
  watchFilter,
  onWatchFilterChange,
  sortBy,
  onSortChange,
  totalShown,
  onSurpriseMe,
}: FilterBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 rounded-2xl glass-panel">
      {/* Status Segmented Control + Genre Dropdown */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center p-1 rounded-xl bg-zinc-950/70 border border-white/[0.07]">
          {(['all', 'unwatched', 'watched'] as WatchFilter[]).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onWatchFilterChange(status)}
              className={`px-3 py-1 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                watchFilter === status
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <div className="relative flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5 text-zinc-500" />
          <select
            value={selectedGenre}
            onChange={(e) => onGenreChange(e.target.value)}
            aria-label="Filter by genre"
            className="bg-zinc-900/90 text-zinc-200 text-xs font-medium px-3 py-1.5 rounded-xl border border-white/10 focus:border-amber-400/50 outline-none cursor-pointer"
          >
            <option value="all">All Genres</option>
            {genres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Sort, Surprise Me & Count */}
      <div className="flex items-center gap-3">
        <span className="text-xs text-zinc-500">{totalShown} titles</span>
        {onSurpriseMe && (
          <button
            type="button"
            onClick={onSurpriseMe}
            disabled={totalShown === 0}
            title="Surprise Me — open a random title"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-amber-400/15 border border-white/10 hover:border-amber-400/40 text-xs font-semibold text-amber-300 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Dices className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Surprise Me</span>
          </button>
        )}
        <div className="flex items-center gap-1.5">
          <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500" />
          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortOption)}
            aria-label="Sort titles"
            className="bg-zinc-900/90 text-zinc-200 text-xs font-medium px-3 py-1.5 rounded-xl border border-white/10 focus:border-amber-400/50 outline-none cursor-pointer"
          >
            <option value="recent">Recently Added</option>
            <option value="title">Title (A–Z)</option>
            <option value="year">Release Year</option>
            <option value="rating">TMDB Rating</option>
          </select>
        </div>
      </div>
    </div>
  );
}
