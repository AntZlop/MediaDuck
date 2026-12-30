import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Loader2,
  Play,
  Star,
  User,
} from 'lucide-react';
import type {
  CachedProviderLink,
  EpisodeItem,
  MediaType,
  MovieItem,
  SavedStreamItem,
  SeasonWatchProvidersSummary,
  StreamEpisodeInfo,
  StreamSourceId,
  StreamTitleDetails,
  StreamWatchedState,
  TvShowItem,
  WatchlistItem,
} from '../types/media';
import { extractErrorMessage, formatRuntime, mediaDuckApi } from '../services/api';
import { DuckPlayButton } from './DuckPlayButton';
import { FallbackArtwork } from './FallbackArtwork';

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface StreamDetailViewProps {
  tmdbId: number;
  mediaType: MediaType;
  localMovies: MovieItem[];
  localShows: TvShowItem[];
  cachedProviderLink?: CachedProviderLink | null;
  streamWatchedState?: StreamWatchedState | null;
  isSavedInLibrary: boolean;
  isInWatchlist: boolean;
  onToggleSaveStream: (item: Omit<SavedStreamItem, 'id' | 'addedAt'>) => void;
  onToggleWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  onToggleStreamWatched: (params: {
    tmdbId: number;
    mediaType: MediaType;
    seasonNumber?: number;
    episodeNumber?: number;
    absoluteEpisodeNumber?: number;
    watched: boolean;
    title?: string;
    originalTitle?: string;
    englishTitle?: string;
    year?: number;
    genres?: string[];
    genreIds?: number[];
    originalLanguage?: string;
    originCountries?: string[];
  }) => Promise<void>;
  onPlayLocalMovie: (movie: MovieItem) => void;
  onPlayLocalEpisode: (show: TvShowItem, episode: EpisodeItem) => void;
  onLaunchStream: (params: {
    details: StreamTitleDetails;
    source: Exclude<StreamSourceId, 'local'>;
    seasonNumber?: number;
    episodeNumber?: number;
    absoluteEpisodeNumber?: number;
    episodeTitle?: string;
    browseOnly?: boolean;
    hasLocal: boolean;
  }) => void;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
}

export function StreamDetailView({
  tmdbId,
  mediaType,
  localMovies,
  localShows,
  cachedProviderLink,
  streamWatchedState,
  isSavedInLibrary,
  isInWatchlist,
  onToggleSaveStream,
  onToggleWatchlist,
  onToggleStreamWatched,
  onPlayLocalMovie,
  onPlayLocalEpisode,
  onLaunchStream,
  onNotify,
}: StreamDetailViewProps) {
  const [details, setDetails] = useState<StreamTitleDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedSource, setSelectedSource] = useState<StreamSourceId | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [episodes, setEpisodes] = useState<StreamEpisodeInfo[]>([]);
  const [loadedSeasonNumber, setLoadedSeasonNumber] = useState<number | null>(null);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [seasonProvidersBySeason, setSeasonProvidersBySeason] = useState<
    Record<number, SeasonWatchProvidersSummary>
  >({});
  const fetchedSeasonProvidersRef = useRef<Set<number>>(new Set());
  const [fetchedProviderLink, setFetchedProviderLink] = useState<CachedProviderLink | null>(null);

  // Check if this title already exists in the local MediaDuck library
  const matchedLocalMovie = useMemo(() => {
    if (mediaType !== 'movie') return undefined;
    return localMovies.find(
      (m) =>
        m.tmdbId === tmdbId ||
        (details && m.title.toLowerCase() === details.title.toLowerCase())
    );
  }, [mediaType, localMovies, tmdbId, details]);

  const matchedLocalShow = useMemo(() => {
    if (mediaType !== 'tv') return undefined;
    return localShows.find(
      (s) =>
        s.tmdbId === tmdbId ||
        (details && s.title.toLowerCase() === details.title.toLowerCase())
    );
  }, [mediaType, localShows, tmdbId, details]);

  const hasLocal = Boolean(matchedLocalMovie || matchedLocalShow);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDetails(null);
    setSelectedSource(null);
    setEpisodes([]);
    setLoadedSeasonNumber(null);
    setSeasonProvidersBySeason({});
    fetchedSeasonProvidersRef.current.clear();
    setFetchedProviderLink(null);

    void mediaDuckApi
      .getProviderLink(mediaType, tmdbId)
      .then((link) => {
        if (!cancelled) setFetchedProviderLink(link);
      })
      .catch(() => {});

    void mediaDuckApi
      .getStreamDetails(tmdbId, mediaType)
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
        setLoading(false);

        if (data) {
          // Pick best verified available source: Local -> Crunchyroll DE -> Netflix DE -> Verified AniWorld -> null
          const isAnime =
            data.genres.some((g) => /anim/i.test(g)) && data.originalLanguage === 'ja';
          const localMatch =
            mediaType === 'movie'
              ? localMovies.some(
                  (m) =>
                    m.tmdbId === tmdbId || m.title.toLowerCase() === data.title.toLowerCase()
                )
              : localShows.some(
                  (s) =>
                    s.tmdbId === tmdbId || s.title.toLowerCase() === data.title.toLowerCase()
                );

          if (localMatch) {
            setSelectedSource('local');
          } else if (isAnime && data.watchProviders.hasCrunchyroll) {
            setSelectedSource('crunchyroll');
          } else if (data.watchProviders.hasNetflix) {
            setSelectedSource('netflix');
          } else if (data.watchProviders.hasPrime) {
            setSelectedSource('prime');
          } else if (data.watchProviders.hasCrunchyroll) {
            setSelectedSource('crunchyroll');
          } else if (data.aniWorldAvailable) {
            setSelectedSource('aniworld');
          } else {
            setSelectedSource(null);
          }

          if (data.seasons.length > 0) {
            const firstRegular =
              data.seasons.find((s) => s.seasonNumber >= 1) ?? data.seasons[0];
            setSelectedSeason(firstRegular.seasonNumber);
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        onNotify('error', extractErrorMessage(err, 'Failed to load title details from TMDB.'));
      });

    return () => {
      cancelled = true;
    };
  }, [tmdbId, mediaType, localMovies, localShows, onNotify]);

  // Fetch season episodes for TV shows / anime whenever the selected season changes
  useEffect(() => {
    if (!details || details.mediaType !== 'tv' || details.seasons.length === 0) return;
    let cancelled = false;
    setLoadingSeason(true);

    void mediaDuckApi
      .getStreamSeasonEpisodes(details.tmdbId, selectedSeason)
      .then((eps) => {
        if (!cancelled) {
          setEpisodes(eps);
          setLoadedSeasonNumber(selectedSeason);
          setLoadingSeason(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEpisodes([]);
          setLoadedSeasonNumber(selectedSeason);
          setLoadingSeason(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [details, selectedSeason]);

  // Fetch per-season DE watch providers independently (cached per season)
  useEffect(() => {
    if (!details || details.mediaType !== 'tv' || details.seasons.length === 0) return;
    if (fetchedSeasonProvidersRef.current.has(selectedSeason)) return;
    fetchedSeasonProvidersRef.current.add(selectedSeason);
    let cancelled = false;
    let resolved = false;

    void mediaDuckApi
      .getStreamSeasonProviders(details.tmdbId, selectedSeason)
      .then((sp) => {
        if (!cancelled) {
          resolved = true;
          setSeasonProvidersBySeason((prev) => ({
            ...prev,
            [selectedSeason]: sp,
          }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          resolved = true;
          setSeasonProvidersBySeason((prev) => ({
            ...prev,
            [selectedSeason]: {
              seasonNumber: selectedSeason,
              hasData: false,
              hasDeProviders: false,
              hasNetflix: false,
              hasCrunchyroll: false,
              hasPrime: false,
            },
          }));
        }
      });

    return () => {
      cancelled = true;
      if (!resolved) {
        fetchedSeasonProvidersRef.current.delete(selectedSeason);
      }
    };
  }, [details, selectedSeason]);

  const effectiveProviderLink = cachedProviderLink ?? fetchedProviderLink;
  const isTvShow = details?.mediaType === 'tv';

  // Detect unaired seasons (future season air_date OR 0 aired episodes)
  const isSeasonUnaired = useMemo(() => {
    if (!details || details.mediaType !== 'tv') return false;
    const todayIso = getLocalTodayIso();
    const activeSeasonSummary = details.seasons.find(
      (s) => s.seasonNumber === selectedSeason
    );
    if (activeSeasonSummary?.airDate && activeSeasonSummary.airDate > todayIso) {
      return true;
    }
    if (activeSeasonSummary && activeSeasonSummary.episodeCount === 0) {
      return true;
    }
    if (loadedSeasonNumber === selectedSeason && !loadingSeason) {
      if (episodes.length === 0) return true;
      const datedEpisodes = episodes.filter((e) => Boolean(e.airDate));
      const airedEpisodesCount = datedEpisodes.filter(
        (e) => Boolean(e.airDate && e.airDate <= todayIso)
      ).length;
      if (datedEpisodes.length > 0 && airedEpisodesCount === 0) {
        return true;
      }
      if (!activeSeasonSummary?.airDate && datedEpisodes.length === 0) {
        return true;
      }
    }
    return false;
  }, [details, selectedSeason, loadedSeasonNumber, loadingSeason, episodes]);

  // Confirm whether the active season has already aired (air_date <= today)
  const isSeasonAired = useMemo(() => {
    if (!details || details.mediaType !== 'tv' || isSeasonUnaired) return false;
    const todayIso = getLocalTodayIso();
    const activeSeasonSummary = details.seasons.find(
      (s) => s.seasonNumber === selectedSeason
    );
    if (activeSeasonSummary?.airDate && activeSeasonSummary.airDate <= todayIso) {
      return true;
    }
    if (loadedSeasonNumber === selectedSeason && !loadingSeason) {
      return episodes.some((e) => Boolean(e.airDate && e.airDate <= todayIso));
    }
    return false;
  }, [details, isSeasonUnaired, selectedSeason, loadedSeasonNumber, loadingSeason, episodes]);

  // Strict per-season DE providers: when TMDB returns season-level DE providers, use them;
  // if TMDB returns no DE providers at all for an already-aired season, fall back to parent show's DE Netflix provider.
  const activeSeasonProviders = isTvShow
    ? seasonProvidersBySeason[selectedSeason]
    : undefined;
  const loadingActiveSeasonProviders =
    Boolean(isTvShow) &&
    Boolean(details && details.seasons.length > 0) &&
    !isSeasonUnaired &&
    activeSeasonProviders === undefined;

  // Override TMDB if Crunchyroll's own /seasons API already synced the real available season list for this show
  const syncedCrunchyrollSeasons = isTvShow
    ? effectiveProviderLink?.crunchyrollAvailableSeasons
    : undefined;
  const crunchyrollUnavailableBySync =
    Array.isArray(syncedCrunchyrollSeasons) &&
    syncedCrunchyrollSeasons.length > 0 &&
    !syncedCrunchyrollSeasons.includes(selectedSeason);

  const effectiveHasNetflix =
    !details || isSeasonUnaired || loadingActiveSeasonProviders
      ? false
      : isTvShow && activeSeasonProviders?.hasData
      ? activeSeasonProviders.hasDeProviders
        ? activeSeasonProviders.hasNetflix
        : isSeasonAired
        ? details.watchProviders.hasNetflix
        : false
      : details.watchProviders.hasNetflix;

  const effectiveHasCrunchyroll =
    !details || isSeasonUnaired || loadingActiveSeasonProviders || crunchyrollUnavailableBySync
      ? false
      : isTvShow && activeSeasonProviders?.hasData
      ? activeSeasonProviders.hasCrunchyroll
      : details.watchProviders.hasCrunchyroll;

  const effectiveHasPrime =
    !details || isSeasonUnaired || loadingActiveSeasonProviders
      ? false
      : isTvShow && activeSeasonProviders?.hasData
      ? activeSeasonProviders.hasDeProviders
        ? activeSeasonProviders.hasPrime
        : isSeasonAired
        ? details.watchProviders.hasPrime
        : false
      : details.watchProviders.hasPrime;

  const effectiveHasAniWorld =
    !details || isSeasonUnaired ? false : details.aniWorldAvailable;

  const effectiveDetails = useMemo<StreamTitleDetails | null>(() => {
    if (!details) return null;
    if (
      effectiveHasNetflix === details.watchProviders.hasNetflix &&
      effectiveHasCrunchyroll === details.watchProviders.hasCrunchyroll &&
      effectiveHasPrime === details.watchProviders.hasPrime &&
      effectiveHasAniWorld === details.aniWorldAvailable
    ) {
      return details;
    }
    return {
      ...details,
      aniWorldAvailable: effectiveHasAniWorld,
      watchProviders: {
        ...details.watchProviders,
        hasNetflix: effectiveHasNetflix,
        hasCrunchyroll: effectiveHasCrunchyroll,
        hasPrime: effectiveHasPrime,
      },
    };
  }, [
    details,
    effectiveHasNetflix,
    effectiveHasCrunchyroll,
    effectiveHasPrime,
    effectiveHasAniWorld,
  ]);

  // Only verified available sources for the active season are listed — never dead buttons
  const verifiedSourcePills = useMemo(() => {
    if (!details) return [];
    const list: Array<{
      id: StreamSourceId;
      label: string;
      badgeText: string;
      accentRing: string;
      dotColor: string;
    }> = [];

    if (hasLocal) {
      list.push({
        id: 'local',
        label: 'Local',
        badgeText: 'In Library',
        accentRing: 'border-amber-400/60 bg-amber-400/15 text-amber-200',
        dotColor: 'bg-amber-400',
      });
    }
    if (effectiveHasCrunchyroll) {
      list.push({
        id: 'crunchyroll',
        label: 'Crunchyroll',
        badgeText: activeSeasonProviders?.hasDeProviders ? `S${selectedSeason} DE` : 'Included DE',
        accentRing: 'border-orange-400/60 bg-orange-500/15 text-orange-200',
        dotColor: 'bg-orange-500',
      });
    }
    if (effectiveHasNetflix) {
      list.push({
        id: 'netflix',
        label: 'Netflix',
        badgeText: activeSeasonProviders?.hasDeProviders ? `S${selectedSeason} DE` : 'Included DE',
        accentRing: 'border-red-500/60 bg-red-500/15 text-red-200',
        dotColor: 'bg-red-500',
      });
    }
    if (effectiveHasPrime) {
      list.push({
        id: 'prime',
        label: 'Prime Video',
        badgeText: activeSeasonProviders?.hasDeProviders ? `S${selectedSeason} DE` : 'Included DE',
        accentRing: 'border-[#00A8E1]/70 bg-[#00A8E1]/15 text-[#7dd3fc]',
        dotColor: 'bg-[#00A8E1]',
      });
    }
    if (effectiveHasAniWorld) {
      list.push({
        id: 'aniworld',
        label: 'AniWorld',
        badgeText: 'Verified',
        accentRing: 'border-sky-400/60 bg-sky-500/15 text-sky-200',
        dotColor: 'bg-sky-400',
      });
    }

    return list;
  }, [
    details,
    hasLocal,
    effectiveHasCrunchyroll,
    effectiveHasNetflix,
    effectiveHasPrime,
    effectiveHasAniWorld,
    activeSeasonProviders?.hasDeProviders,
    selectedSeason,
  ]);

  // If the currently selected source is unavailable for the newly selected season, auto-switch to an available one
  useEffect(() => {
    if (!details) return;
    if (verifiedSourcePills.length === 0) {
      if (selectedSource !== null) setSelectedSource(null);
      return;
    }
    const stillValid = verifiedSourcePills.some((p) => p.id === selectedSource);
    if (!stillValid) {
      setSelectedSource(verifiedSourcePills[0].id);
    }
  }, [details, verifiedSourcePills, selectedSource]);

  const fallbackStreamSource = useMemo<Exclude<StreamSourceId, 'local'> | null>(() => {
    if (!details) return null;
    if (effectiveHasCrunchyroll) return 'crunchyroll';
    if (effectiveHasNetflix) return 'netflix';
    if (effectiveHasPrime) return 'prime';
    if (effectiveHasAniWorld) return 'aniworld';
    return null;
  }, [details, effectiveHasCrunchyroll, effectiveHasNetflix, effectiveHasPrime, effectiveHasAniWorld]);

  const activeStreamingSourceForOpen =
    selectedSource && selectedSource !== 'local'
      ? selectedSource
      : fallbackStreamSource;

  const activeStreamingSourceLabel =
    activeStreamingSourceForOpen === 'aniworld'
      ? 'AniWorld'
      : activeStreamingSourceForOpen === 'crunchyroll'
      ? 'Crunchyroll'
      : activeStreamingSourceForOpen === 'prime'
      ? 'Prime Video'
      : activeStreamingSourceForOpen === 'netflix'
      ? 'Netflix'
      : null;

  const handleOpenProviderOverview = () => {
    if (!effectiveDetails || !activeStreamingSourceForOpen) return;
    onLaunchStream({
      details: effectiveDetails,
      source: activeStreamingSourceForOpen,
      browseOnly: true,
      hasLocal,
    });
  };

  const handlePlayPrimary = () => {
    if (!effectiveDetails || !selectedSource) return;
    if (selectedSource === 'local') {
      if (matchedLocalMovie) {
        onPlayLocalMovie(matchedLocalMovie);
        return;
      }
      if (matchedLocalShow && matchedLocalShow.episodes.length > 0) {
        const firstEp =
          matchedLocalShow.episodes.find((e) => e.seasonNumber === selectedSeason) ??
          matchedLocalShow.episodes[0];
        onPlayLocalEpisode(matchedLocalShow, firstEp);
        return;
      }
    }

    const streamSource = selectedSource === 'local' ? fallbackStreamSource : selectedSource;
    if (!streamSource) {
      onNotify('info', 'No streaming source is available for this title.');
      return;
    }

    const firstStreamEp = episodes[0];
    onLaunchStream({
      details: effectiveDetails,
      source: streamSource,
      seasonNumber: effectiveDetails.mediaType === 'tv' ? selectedSeason : undefined,
      episodeNumber:
        effectiveDetails.mediaType === 'tv' ? firstStreamEp?.episodeNumber ?? 1 : undefined,
      absoluteEpisodeNumber:
        effectiveDetails.mediaType === 'tv' ? firstStreamEp?.absoluteEpisodeNumber : undefined,
      episodeTitle: firstStreamEp?.title,
      hasLocal,
    });
  };

  const handlePlayEpisode = (ep: StreamEpisodeInfo) => {
    if (!effectiveDetails || !selectedSource) return;
    if (selectedSource === 'local' && matchedLocalShow) {
      const localEp = matchedLocalShow.episodes.find(
        (e) => e.seasonNumber === ep.seasonNumber && e.episodeNumber === ep.episodeNumber
      );
      if (localEp) {
        onPlayLocalEpisode(matchedLocalShow, localEp);
        return;
      }
      if (!fallbackStreamSource) {
        onNotify(
          'info',
          `S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(
            2,
            '0'
          )} is not in your local folder and no online stream source is available.`
        );
        return;
      }
      onNotify(
        'info',
        `Episode not in local library — opening on ${
          fallbackStreamSource === 'crunchyroll'
            ? 'Crunchyroll'
            : fallbackStreamSource === 'netflix'
            ? 'Netflix'
            : fallbackStreamSource === 'prime'
            ? 'Prime Video'
            : 'AniWorld'
        }...`
      );
    }

    const streamSource = selectedSource === 'local' ? fallbackStreamSource : selectedSource;
    if (!streamSource) return;

    onLaunchStream({
      details: effectiveDetails,
      source: streamSource,
      seasonNumber: ep.seasonNumber,
      episodeNumber: ep.episodeNumber,
      absoluteEpisodeNumber: ep.absoluteEpisodeNumber,
      episodeTitle: ep.title,
      hasLocal,
    });
  };

  if (loading) {
    return (
      <div className="py-28 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
        <p className="text-xs">
          Verifying Netflix DE, Prime Video DE, Crunchyroll DE & AniWorld availability...
        </p>
      </div>
    );
  }

  if (!details) {
    return (
      <div className="py-24 text-center text-sm text-zinc-500">
        Could not load this title from TMDB.
      </div>
    );
  }

  const runtime =
    details.mediaType === 'movie'
      ? formatRuntime(details.runtimeMinutes)
      : `${details.seasons.length} Season${details.seasons.length !== 1 ? 's' : ''}`;

  const activeSourceLabel =
    verifiedSourcePills.find((s) => s.id === selectedSource)?.label ?? null;

  return (
    <motion.div
      key={`stream-detail-${details.tmdbId}`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
      className="pb-16 space-y-8"
    >
      {/* Hero Card */}
      <div className="md-dark-media-overlay relative rounded-3xl overflow-hidden border border-white/10 bg-[#0d0e12] shadow-2xl">
        <div className="relative h-[270px] sm:h-[330px] lg:h-[370px] w-full">
          {details.backdropUrl || details.posterUrl ? (
            <img
              src={details.backdropUrl || details.posterUrl}
              alt={details.title}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <FallbackArtwork title={details.title} year={details.year} variant="backdrop" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0d0e12] via-[#0d0e12]/65 to-[#09090b]/25" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0d0e12]/92 via-transparent to-transparent" />
        </div>

        <div className="relative z-10 -mt-36 sm:-mt-44 px-6 sm:px-8 lg:px-10 pb-8 flex flex-col md:flex-row gap-7 items-start">
          {/* Poster */}
          <div className="w-36 sm:w-44 lg:w-52 shrink-0 aspect-[2/3] rounded-2xl overflow-hidden border border-white/15 shadow-[0_24px_55px_-14px_rgba(0,0,0,0.95)] bg-zinc-900">
            {details.posterUrl ? (
              <img
                src={details.posterUrl}
                alt={details.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <FallbackArtwork title={details.title} year={details.year} variant="poster" />
            )}
          </div>

          {/* Info + Verified Source Switcher */}
          <div className="flex-1 min-w-0 pt-2 md:pt-12">
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-zinc-300">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30 uppercase tracking-wider text-[10px] font-bold">
                {details.mediaType === 'movie' ? 'Movie' : 'Series / Anime'}
              </span>
              {details.year && <span>{details.year}</span>}
              {runtime && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-zinc-500" />
                    {runtime}
                  </span>
                </>
              )}
              {details.rating ? (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                    {details.rating.toFixed(1)}
                  </span>
                </>
              ) : null}
              {effectiveHasNetflix && (
                <span className="px-2 py-0.5 rounded-md bg-red-500/15 border border-red-500/35 text-[10px] font-bold text-red-300">
                  Netflix DE
                </span>
              )}
              {effectiveHasPrime && (
                <span className="px-2 py-0.5 rounded-md bg-[#00A8E1]/15 border border-[#00A8E1]/40 text-[10px] font-bold text-[#7dd3fc]">
                  Prime Video DE
                </span>
              )}
              {effectiveHasCrunchyroll && (
                <span className="px-2 py-0.5 rounded-md bg-orange-500/15 border border-orange-500/35 text-[10px] font-bold text-orange-300">
                  Crunchyroll DE
                </span>
              )}
              {effectiveHasAniWorld && (
                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/35 text-[10px] font-bold text-sky-300">
                  AniWorld
                </span>
              )}
            </div>

            <h1 className="mt-2.5 text-3xl sm:text-4xl font-bold tracking-tight text-white">
              {details.title}
            </h1>

            {details.originalTitle && details.originalTitle !== details.title && (
              <p className="mt-1 text-xs text-zinc-500">{details.originalTitle}</p>
            )}

            {details.tagline && (
              <p className="mt-1.5 text-sm italic text-amber-300/80">“{details.tagline}”</p>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {details.genres.map((g) => (
                <span
                  key={g}
                  className="px-2.5 py-1 rounded-lg text-xs text-zinc-300 bg-white/[0.06] border border-white/10"
                >
                  {g}
                </span>
              ))}
            </div>

            {/* Verified Watch Sources Only */}
            {verifiedSourcePills.length > 0 ? (
              <>
                <div className="mt-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-2 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-amber-400" />
                    Available Sources (In-App)
                    {loadingActiveSeasonProviders && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-normal normal-case text-zinc-400 ml-1">
                        <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                        Checking Season {selectedSeason}...
                      </span>
                    )}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {verifiedSourcePills.map((src) => {
                      const active = selectedSource === src.id;
                      return (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => setSelectedSource(src.id)}
                          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                            active
                              ? `${src.accentRing} shadow-lg`
                              : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08] hover:text-white'
                          }`}
                        >
                          {src.id === 'local' ? (
                            <HardDrive className="w-3.5 h-3.5 text-amber-400" />
                          ) : (
                            <span className={`w-2 h-2 rounded-full ${src.dotColor}`} />
                          )}
                          <span>{src.label}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/10 text-zinc-200">
                            {src.badgeText}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Primary Play CTA + Add to Library Button */}
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <DuckPlayButton
                    label={`Watch on ${activeSourceLabel ?? 'Stream'}`}
                    sublabel={
                      details.mediaType === 'tv' && episodes[0]
                        ? `S${String(selectedSeason).padStart(2, '0')}E${String(
                            episodes[0].episodeNumber
                          ).padStart(2, '0')} · ${episodes[0].title}`
                        : selectedSource === 'local'
                        ? 'Native Cine Player'
                        : 'Embedded In-App Player'
                    }
                    size="lg"
                    onClick={handlePlayPrimary}
                  />

                  {activeStreamingSourceLabel && (
                    <button
                      type="button"
                      onClick={handleOpenProviderOverview}
                      className="inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold text-zinc-200 hover:text-amber-300 hover:border-amber-400/40 transition-all cursor-pointer"
                    >
                      <ExternalLink className="w-4 h-4 text-amber-400" />
                      Open on {activeStreamingSourceLabel}
                    </button>
                  )}

                  {details.mediaType === 'movie' && (
                    <button
                      type="button"
                      onClick={() =>
                        void onToggleStreamWatched({
                          tmdbId: details.tmdbId,
                          mediaType: 'movie',
                          watched: !Boolean(streamWatchedState?.movieWatched),
                          title: details.title,
                          originalTitle: details.originalTitle,
                          englishTitle: details.englishTitle,
                          year: details.year,
                          genres: details.genres,
                          genreIds: details.genreIds,
                          originalLanguage: details.originalLanguage,
                          originCountries: details.originCountries,
                        })
                      }
                      className={`inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold transition-all cursor-pointer ${
                        streamWatchedState?.movieWatched
                          ? 'text-emerald-300 border-emerald-400/45 bg-emerald-500/12'
                          : 'text-zinc-200 hover:text-amber-300 hover:border-amber-400/40'
                      }`}
                    >
                      {streamWatchedState?.movieWatched ? (
                        <>
                          <EyeOff className="w-4 h-4 text-emerald-400" />
                          Watched ✓
                        </>
                      ) : (
                        <>
                          <Eye className="w-4 h-4 text-amber-400" />
                          Mark Watched
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onToggleWatchlist({
                        tmdbId: details.tmdbId,
                        mediaType: details.mediaType,
                        title: details.title,
                        posterPath: details.posterUrl,
                        year: details.year,
                        rating: details.rating,
                      })
                    }
                    className={`inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold transition-all cursor-pointer ${
                      isInWatchlist
                        ? 'text-amber-300 border-amber-400/45 bg-amber-400/12 hover:border-red-400/45 hover:text-red-300 hover:bg-red-500/10'
                        : 'text-zinc-200 hover:text-amber-300 hover:border-amber-400/40'
                    }`}
                  >
                    <Bookmark
                      className={`w-4 h-4 text-amber-400 ${isInWatchlist ? 'fill-amber-400' : ''}`}
                    />
                    {isInWatchlist ? 'In Watchlist' : 'Watchlist'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleSaveStream({
                        tmdbId: details.tmdbId,
                        mediaType: details.mediaType,
                        title: details.title,
                        originalTitle: details.originalTitle,
                        year: details.year,
                        overview: details.overview,
                        genres: details.genres,
                        rating: details.rating,
                        posterUrl: details.posterUrl,
                        backdropUrl: details.backdropUrl,
                        providers: {
                          netflix: details.watchProviders.hasNetflix,
                          crunchyroll: details.watchProviders.hasCrunchyroll,
                          prime: details.watchProviders.hasPrime,
                          aniworld: details.aniWorldAvailable,
                        },
                      })
                    }
                    className={`inline-flex items-center gap-2 px-4 py-3.5 rounded-2xl glass-pill text-xs font-semibold transition-all cursor-pointer ${
                      isSavedInLibrary
                        ? 'text-amber-300 border-amber-400/45 bg-amber-400/12 hover:border-red-400/45 hover:text-red-300 hover:bg-red-500/10'
                        : 'text-zinc-200 hover:text-amber-300 hover:border-amber-400/40'
                    }`}
                  >
                    {isSavedInLibrary ? (
                      <>
                        <BookmarkCheck className="w-4 h-4 text-amber-400" />
                        In Library ✓
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-4 h-4 text-amber-400" />
                        Add to Library
                      </>
                    )}
                  </button>
                </div>
              </>
            ) : (
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-zinc-900/90 border border-white/10 text-xs text-zinc-400">
                  {loadingActiveSeasonProviders ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                      <span>Checking Season {selectedSeason} availability in Germany...</span>
                    </>
                  ) : isSeasonUnaired ? (
                    <>
                      <Calendar className="w-4 h-4 text-amber-400/80 shrink-0" />
                      <span>
                        Season {selectedSeason} hasn&apos;t aired yet — streaming sources will
                        appear once episodes are released.
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                      <span>
                        {details.mediaType === 'tv'
                          ? `Not currently included on Netflix DE, Prime Video DE, Crunchyroll DE, AniWorld, or in your local library for Season ${selectedSeason}.`
                          : 'Not currently included on Netflix DE, Prime Video DE, Crunchyroll DE, AniWorld, or in your local library.'}
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onToggleWatchlist({
                      tmdbId: details.tmdbId,
                      mediaType: details.mediaType,
                      title: details.title,
                      posterPath: details.posterUrl,
                      year: details.year,
                      rating: details.rating,
                    })
                  }
                  className={`inline-flex items-center gap-2 px-4 py-3 rounded-2xl glass-pill text-xs font-semibold transition-colors cursor-pointer ${
                    isInWatchlist
                      ? 'text-amber-300 border-amber-400/45 bg-amber-400/12 hover:border-red-400/45 hover:text-red-300'
                      : 'text-zinc-200 hover:text-amber-300 hover:border-amber-400/40'
                  }`}
                >
                  <Bookmark
                    className={`w-4 h-4 text-amber-400 ${isInWatchlist ? 'fill-amber-400' : ''}`}
                  />
                  {isInWatchlist ? 'In Watchlist' : 'Watchlist'}
                </button>

                {isSavedInLibrary && (
                  <button
                    type="button"
                    onClick={() =>
                      onToggleSaveStream({
                        tmdbId: details.tmdbId,
                        mediaType: details.mediaType,
                        title: details.title,
                        originalTitle: details.originalTitle,
                        year: details.year,
                        overview: details.overview,
                        genres: details.genres,
                        rating: details.rating,
                        posterUrl: details.posterUrl,
                        backdropUrl: details.backdropUrl,
                        providers: {
                          netflix: details.watchProviders.hasNetflix,
                          crunchyroll: details.watchProviders.hasCrunchyroll,
                          prime: details.watchProviders.hasPrime,
                          aniworld: details.aniWorldAvailable,
                        },
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl glass-pill text-xs font-semibold text-amber-300 border-amber-400/45 bg-amber-400/12 hover:border-red-400/45 hover:text-red-300 transition-colors cursor-pointer"
                  >
                    <BookmarkCheck className="w-4 h-4" />
                    In Library ✓
                  </button>
                )}
              </div>
            )}

            {details.overview && (
              <p className="mt-6 text-sm text-zinc-300 leading-relaxed max-w-3xl">
                {details.overview}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Season Tabs & Episode Browser */}
      {details.mediaType === 'tv' && details.seasons.length > 0 && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {details.seasons.map((season) => {
                const isActive = season.seasonNumber === selectedSeason;
                return (
                  <button
                    key={season.seasonNumber}
                    type="button"
                    onClick={() => setSelectedSeason(season.seasonNumber)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? 'bg-amber-400 text-zinc-950 shadow-[0_6px_20px_-6px_rgba(251,191,36,0.7)]'
                        : 'glass-pill text-zinc-300 hover:text-amber-300 hover:border-amber-400/35'
                    }`}
                  >
                    {season.name}
                    <span
                      className={`ml-2 text-[10px] ${
                        isActive ? 'text-zinc-900/75' : 'text-zinc-500'
                      }`}
                    >
                      {season.episodeCount}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeSourceLabel && (
              <span className="text-xs text-zinc-500">
                Playing episodes via <strong className="text-amber-300">{activeSourceLabel}</strong>
              </span>
            )}
          </div>

          {loadingSeason ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
              Loading episodes...
            </div>
          ) : episodes.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500 rounded-2xl glass-panel">
              No episode details found for this season on TMDB.
            </div>
          ) : (
            <div className="space-y-3">
              {episodes.map((ep) => {
                const epCode = `E${String(ep.episodeNumber).padStart(2, '0')}`;
                const localEp = matchedLocalShow?.episodes.find(
                  (e) =>
                    e.seasonNumber === ep.seasonNumber &&
                    e.episodeNumber === ep.episodeNumber
                );
                const localEpAvailable = Boolean(localEp);
                const epWatched = Boolean(
                  streamWatchedState?.episodes?.[`${ep.seasonNumber}:${ep.episodeNumber}`] ||
                    localEp?.progress.watched
                );
                const epRuntime = formatRuntime(ep.runtimeMinutes);
                const canPlay = Boolean(selectedSource);

                return (
                  <motion.div
                    key={`${ep.seasonNumber}-${ep.episodeNumber}`}
                    tabIndex={0}
                    data-nav-item="true"
                    whileHover={canPlay ? { x: 4 } : undefined}
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    onClick={() => {
                      if (canPlay) handlePlayEpisode(ep);
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && canPlay) {
                        e.preventDefault();
                        handlePlayEpisode(ep);
                      }
                    }}
                    className={`md-episode-card group flex flex-col sm:flex-row gap-4 p-3.5 rounded-2xl glass-panel transition-all outline-none ${
                      canPlay
                        ? 'hover:border-amber-400/45 cursor-pointer'
                        : 'opacity-70 cursor-default'
                    }`}
                  >
                    {/* 16:9 Still */}
                    <div className="md-dark-media-overlay relative w-full sm:w-56 shrink-0 aspect-video rounded-xl overflow-hidden bg-zinc-900 border border-white/10">
                      {ep.stillUrl || details.backdropUrl ? (
                        <img
                          src={ep.stillUrl || details.backdropUrl}
                          alt={ep.title}
                          loading="lazy"
                          decoding="async"
                          className={`w-full h-full object-cover transition-transform duration-500 ${
                            canPlay ? 'group-hover:scale-105' : ''
                          }`}
                        />
                      ) : (
                        <FallbackArtwork title={`${epCode} ${ep.title}`} variant="backdrop" />
                      )}

                      {canPlay && (
                        <div className="absolute inset-0 bg-black/35 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                          <div className="w-11 h-11 rounded-full bg-amber-400/95 text-zinc-950 flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all shadow-lg">
                            <Play className="w-4 h-4 fill-zinc-950 translate-x-0.5" />
                          </div>
                        </div>
                      )}

                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-zinc-950/80 text-[10px] font-bold text-amber-300 border border-white/10">
                        {epCode}
                      </span>

                      <div className="absolute top-2 right-2 flex items-center gap-1">
                        {epWatched && (
                          <span
                            title="Watched"
                            className="w-6 h-6 rounded-full bg-emerald-500/95 text-zinc-950 flex items-center justify-center shadow"
                          >
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </span>
                        )}
                        {localEpAvailable && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-300 backdrop-blur-md">
                            <CheckCircle2 className="w-3 h-3" />
                            Local
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Episode Metadata */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3
                            className={`text-sm sm:text-base font-semibold text-zinc-100 transition-colors truncate ${
                              canPlay ? 'group-hover:text-amber-300' : ''
                            }`}
                          >
                            {ep.episodeNumber}. {ep.title}
                          </h3>
                          <div className="flex items-center gap-2.5 text-xs text-zinc-500 shrink-0">
                            {ep.airDate && (
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="w-3 h-3" />
                                {ep.airDate}
                              </span>
                            )}
                            {epRuntime && <span>{epRuntime}</span>}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onToggleStreamWatched({
                                  tmdbId: details.tmdbId,
                                  mediaType: 'tv',
                                  seasonNumber: ep.seasonNumber,
                                  episodeNumber: ep.episodeNumber,
                                  absoluteEpisodeNumber: ep.absoluteEpisodeNumber,
                                  watched: !epWatched,
                                  title: details.title,
                                  originalTitle: details.originalTitle,
                                  englishTitle: details.englishTitle,
                                  year: details.year,
                                  genres: details.genres,
                                  genreIds: details.genreIds,
                                  originalLanguage: details.originalLanguage,
                                  originCountries: details.originCountries,
                                });
                              }}
                              title={epWatched ? 'Mark unwatched' : 'Mark watched'}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer ${
                                epWatched
                                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-red-500/15 hover:border-red-400/40 hover:text-red-300'
                                  : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-emerald-300 hover:border-emerald-400/40'
                              }`}
                            >
                              <Check className="w-3 h-3" />
                              {epWatched ? 'Watched' : 'Mark'}
                            </button>
                          </div>
                        </div>

                        {ep.overview ? (
                          <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed line-clamp-2">
                            {ep.overview}
                          </p>
                        ) : (
                          <p className="mt-1.5 text-xs text-zinc-500 italic">
                            No synopsis available.
                          </p>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        {ep.rating ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-400/90">
                            <Star className="w-3 h-3 fill-amber-400" />
                            {ep.rating.toFixed(1)}
                          </span>
                        ) : (
                          <span />
                        )}
                        {activeSourceLabel && (
                          <span className="text-[11px] font-semibold text-zinc-400 group-hover:text-amber-300 transition-colors">
                            Play via {activeSourceLabel} →
                          </span>
                        )}
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Cast Strip */}
      {details.cast.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-zinc-100 mb-4">Top Cast</h2>
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2">
            {details.cast.map((member) => (
              <div
                key={member.id}
                className="shrink-0 w-32 p-2.5 rounded-2xl glass-panel text-center"
              >
                <div className="w-16 h-16 mx-auto rounded-full overflow-hidden bg-zinc-900 border border-white/10 flex items-center justify-center">
                  {member.profileUrl ? (
                    <img
                      src={member.profileUrl}
                      alt={member.name}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-6 h-6 text-zinc-600" />
                  )}
                </div>
                <p className="mt-2.5 text-xs font-semibold text-zinc-100 truncate">
                  {member.name}
                </p>
                {member.character && (
                  <p className="mt-0.5 text-[11px] text-zinc-500 truncate">{member.character}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </motion.div>
  );
}
