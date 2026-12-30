import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, Search, Sparkles, Star, X } from 'lucide-react';
import type { MediaType, TmdbSearchResult } from '../types/media';
import { mediaDuckApi, toCardPosterUrl } from '../services/api';

interface FixMatchModalProps {
  open: boolean;
  onClose: () => void;
  mediaType: MediaType;
  itemId: string;
  initialQuery: string;
  hasApiKey: boolean;
  onMatched: () => void;
  onGoToSettings: () => void;
}

export function FixMatchModal({
  open,
  onClose,
  mediaType,
  itemId,
  initialQuery,
  hasApiKey,
  onMatched,
  onGoToSettings,
}: FixMatchModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<TmdbSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setError(null);
    if (hasApiKey && initialQuery.trim()) {
      void runSearch(initialQuery);
    } else {
      setResults([]);
    }
  }, [open, initialQuery, hasApiKey]);

  const runSearch = async (term: string) => {
    if (!term.trim() || !hasApiKey) return;
    setLoading(true);
    setError(null);
    try {
      const found = await mediaDuckApi.searchTmdb(term, mediaType);
      setResults(found);
      if (found.length === 0) {
        setError('No TMDB matches found. Try a shorter or original title.');
      }
    } catch {
      setError('TMDB search failed. Check your API key or internet connection.');
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async (tmdbId: number) => {
    setApplyingId(tmdbId);
    setError(null);
    try {
      await mediaDuckApi.fixMatch({ mediaType, itemId, tmdbId });
      onMatched();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rematch title.');
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-3xl glass-panel border border-white/12 shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-base font-semibold text-zinc-100">Fix Match (TMDB)</h3>
                  <p className="text-xs text-zinc-400">
                    Search TMDB and assign the exact {mediaType === 'movie' ? 'movie' : 'TV show'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-white/8 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!hasApiKey ? (
              <div className="p-8 text-center">
                <p className="text-sm text-zinc-300">
                  Add your free TMDB API Key in Settings to search and rematch titles.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onGoToSettings();
                  }}
                  className="mt-4 px-5 py-2.5 rounded-xl bg-amber-400 text-zinc-950 text-sm font-semibold hover:bg-amber-300 transition-colors cursor-pointer"
                >
                  Open Settings
                </button>
              </div>
            ) : (
              <>
                {/* Search Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runSearch(query);
                  }}
                  className="p-5 pb-3 flex gap-2.5"
                >
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Enter movie or TV show title..."
                      autoFocus
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-sm text-zinc-100 outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Search'}
                  </button>
                </form>

                {error && (
                  <p className="px-5 pb-2 text-xs text-amber-300">{error}</p>
                )}

                {/* Results List */}
                <div className="flex-1 overflow-y-auto px-5 pb-5 space-y-2.5">
                  {loading && results.length === 0 ? (
                    <div className="py-12 flex items-center justify-center text-zinc-400 gap-2 text-sm">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                      Searching TMDB...
                    </div>
                  ) : (
                    results.map((r) => (
                      <div
                        key={r.tmdbId}
                        className="flex items-center gap-4 p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.07] hover:border-amber-400/35 transition-all"
                      >
                        <div className="w-12 h-18 shrink-0 rounded-lg overflow-hidden bg-zinc-900 border border-white/10">
                          {r.posterUrl ? (
                            <img
                              src={toCardPosterUrl(r.posterUrl)}
                              alt={r.title}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-600">
                              No Art
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h4 className="text-sm font-semibold text-zinc-100 truncate">
                              {r.title}
                            </h4>
                            {r.year && (
                              <span className="text-xs text-zinc-400 shrink-0">{r.year}</span>
                            )}
                            {r.rating ? (
                              <span className="inline-flex items-center gap-0.5 text-xs text-amber-400 shrink-0">
                                <Star className="w-3 h-3 fill-amber-400" />
                                {r.rating.toFixed(1)}
                              </span>
                            ) : null}
                          </div>
                          {r.overview && (
                            <p className="mt-1 text-xs text-zinc-400 line-clamp-2">
                              {r.overview}
                            </p>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={applyingId !== null}
                          onClick={() => void handleApply(r.tmdbId)}
                          className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400/15 hover:bg-amber-400 text-amber-300 hover:text-zinc-950 border border-amber-400/35 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                        >
                          {applyingId === r.tmdbId ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          Select
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
