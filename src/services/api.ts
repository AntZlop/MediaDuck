import type {
  AppSettings,
  EpisodeItem,
  LibraryDatabase,
  MediaDuckAPI,
  MovieItem,
  StreamSourceId,
  StreamWatchRecord,
  SystemCapabilities,
  TvShowItem,
} from '../types/media';

const FALLBACK_SETTINGS: AppSettings = {
  folders: [],
  tmdbApiKey: '',
  tmdbLanguage: 'de-DE',
  watchRegion: 'DE',
  theme: 'cinema-gold',
  reduceMotion: false,
  uiDensity: 'comfortable',
  defaultAudioLanguage: 'auto',
  defaultSubtitleLanguage: 'forced',
  adblockEnabled: true,
  discordRpcEnabled: false,
  discordClientId: '',
  anilistToken: '',
  anilistAutoSync: false,
  mpv: {
    executablePath: 'mpv',
    fullscreen: true,
    highQuality: true,
    hwdec: true,
    waylandHdr: false,
    customFlags: '',
  },
  ffprobeEnabled: true,
  extractLocalThumbs: true,
};

const FALLBACK_DB: LibraryDatabase = {
  version: 1,
  movies: [],
  shows: [],
  savedStreams: [],
  watchlist: [],
  providerLinks: {},
  aniworldCache: {},
  streamWatchHistory: [],
  streamWatched: {},
  settings: FALLBACK_SETTINGS,
};

const BRIDGE_UNAVAILABLE_MSG =
  'Electron IPC bridge (window.mediaDuck) is unavailable. Please ensure preload.cjs loaded cleanly in the desktop app.';

const bridgeUnavailableError = () => new Error(BRIDGE_UNAVAILABLE_MSG);

const noopUnsub = () => () => {};

const webFallbackApi: MediaDuckAPI = {
  getLibrary: async () => FALLBACK_DB,
  getCapabilities: async (): Promise<SystemCapabilities> => ({
    appVersion: '0.0.0',
    isPackaged: false,
    hasMpv: false,
    hasFfprobe: false,
    hasFfmpeg: false,
    isWayland: true,
    widevineReady: false,
    widevineInfo: 'IPC Bridge Unavailable',
    userDataPath: 'IPC Bridge Unavailable',
  }),
  saveSettings: async () => {
    throw bridgeUnavailableError();
  },
  pickFolder: async () => {
    throw bridgeUnavailableError();
  },
  addFolder: async () => {
    throw bridgeUnavailableError();
  },
  removeFolder: async () => {
    throw bridgeUnavailableError();
  },
  scanLibrary: async () => {
    throw bridgeUnavailableError();
  },
  playMedia: async () => ({
    ok: false,
    error: BRIDGE_UNAVAILABLE_MSG,
  }),
  stopPlayback: async () => {},
  createLocalStream: async () => {
    throw bridgeUnavailableError();
  },
  closeLocalStream: async () => {},
  updatePlaybackProgress: async () => {
    throw bridgeUnavailableError();
  },
  toggleWatched: async () => {
    throw bridgeUnavailableError();
  },
  saveStreamItem: async () => {
    throw bridgeUnavailableError();
  },
  removeStreamItem: async () => {
    throw bridgeUnavailableError();
  },
  toggleWatchlist: async () => {
    throw bridgeUnavailableError();
  },
  resetProgress: async () => {
    throw bridgeUnavailableError();
  },
  searchTmdb: async () => {
    throw bridgeUnavailableError();
  },
  searchStreamCatalog: async () => {
    throw bridgeUnavailableError();
  },
  getStreamTrending: async () => {
    throw bridgeUnavailableError();
  },
  getStreamDetails: async () => {
    throw bridgeUnavailableError();
  },
  getStreamSeasonEpisodes: async () => {
    throw bridgeUnavailableError();
  },
  getStreamSeasonProviders: async (_tmdbId, seasonNumber) => ({
    seasonNumber,
    hasData: false,
    hasDeProviders: false,
    hasNetflix: false,
    hasCrunchyroll: false,
    hasPrime: false,
  }),
  resolveAniWorldUrl: async ({ title }) =>
    `https://aniworld.to/search?q=${encodeURIComponent(title)}`,
  getProviderLink: async () => null,
  saveProviderLink: async (params) => ({
    crunchyrollUrl: params.crunchyrollUrl,
    crunchyrollSeriesId: params.crunchyrollSeriesId,
    crunchyrollEpisodes: params.crunchyrollEpisodes,
    crunchyrollAvailableSeasons: params.crunchyrollAvailableSeasons,
    netflixUrl: params.netflixUrl,
    netflixTitleId: params.netflixTitleId,
    netflixEpisodes: params.netflixEpisodes,
    primeTitleUrl: params.primeTitleUrl,
    primeEpisodes: params.primeEpisodes,
    aniworldUrl: params.aniworldUrl,
    anilistId: params.anilistId,
    updatedAt: Date.now(),
  }),
  recordStreamPlayback: async () => FALLBACK_DB,
  removeContinueWatching: async () => FALLBACK_DB,
  toggleStreamWatched: async () => FALLBACK_DB,
  setDiscordActivity: async () => {},
  getDiscordStatus: async () => ({
    enabled: false,
    connected: false,
    socketPath: null,
    usingPlaceholderClientId: true,
    lastError: 'IPC Bridge Unavailable',
    lastCheckedAt: Date.now(),
  }),
  verifyAniListToken: async () => ({ ok: false, error: BRIDGE_UNAVAILABLE_MSG }),
  getStreamingUserAgent: async () => navigator.userAgent,
  fixMatch: async () => {
    throw bridgeUnavailableError();
  },
  clearImageCache: async () => {
    throw bridgeUnavailableError();
  },
  clearStreamingData: async () => {
    throw bridgeUnavailableError();
  },
  revealInFileManager: async () => {
    throw bridgeUnavailableError();
  },
  getAppVersion: async () => '0.0.0',
  checkForUpdates: async () => ({
    ok: false,
    status: 'dev-mode',
    currentVersion: '0.0.0',
    error: BRIDGE_UNAVAILABLE_MSG,
  }),
  downloadUpdate: async () => ({ ok: false, error: BRIDGE_UNAVAILABLE_MSG }),
  installUpdate: async () => {},
  getReleaseNotesForVersion: async () => null,
  onScanProgress: noopUnsub,
  onPlaybackStatus: noopUnsub,
  onLibraryUpdated: noopUnsub,
  onAppNavigation: noopUnsub,
  onUpdateAvailable: noopUnsub,
  onUpdateNotAvailable: noopUnsub,
  onDownloadProgress: noopUnsub,
  onUpdateDownloaded: noopUnsub,
  onUpdateError: noopUnsub,
};

export const isElectronBridgeAvailable =
  typeof window !== 'undefined' && Boolean(window.mediaDuck);

export const mediaDuckApi: MediaDuckAPI = isElectronBridgeAvailable
  ? window.mediaDuck!
  : webFallbackApi;

export function extractErrorMessage(err: unknown, fallback = 'An unexpected error occurred.'): string {
  if (err instanceof Error) {
    // Strip Electron IPC prefix like "Error invoking remote method 'settings:addFolder': Error: ..."
    const cleaned = err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
    return cleaned || fallback;
  }
  if (typeof err === 'string' && err.trim()) return err;
  return fallback;
}

/** Downsize TMDB poster URLs from w500/original to w342 for poster grids to cut bandwidth & decoded GPU RAM. */
export function toCardPosterUrl(url?: string): string | undefined {
  if (!url) return undefined;
  if (url.includes('image.tmdb.org/t/p/w500/')) {
    return url.replace('/t/p/w500/', '/t/p/w342/');
  }
  if (url.includes('image.tmdb.org/t/p/original/')) {
    return url.replace('/t/p/original/', '/t/p/w342/');
  }
  return url;
}

export function formatTimeRemaining(positionSeconds: number, durationSeconds: number): string {
  const remaining = Math.max(durationSeconds - positionSeconds, 0);
  const mins = Math.ceil(remaining / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
  }
  return `${Math.max(mins, 1)}m left`;
}

export function formatRuntime(minutes?: number, durationSeconds?: number): string | null {
  const totalMins =
    minutes && minutes > 0
      ? minutes
      : durationSeconds && durationSeconds > 0
      ? Math.round(durationSeconds / 60)
      : 0;
  if (!totalMins) return null;
  if (totalMins >= 60) {
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${totalMins}m`;
}

export function formatTimestamp(seconds: number): string {
  const s = Math.max(Math.floor(seconds), 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function getProgressPercent(positionSeconds: number, durationSeconds: number): number {
  if (!durationSeconds || durationSeconds <= 0) return 0;
  return Math.min(100, Math.max(0, (positionSeconds / durationSeconds) * 100));
}

export function getNextEpisode(show: TvShowItem): EpisodeItem | undefined {
  if (show.episodes.length === 0) return undefined;

  // 1. If any episode is actively in progress (not watched, > 5s), resume the most recently watched one
  const inProgress = show.episodes
    .filter((ep) => !ep.progress.watched && ep.progress.positionSeconds > 5)
    .sort((a, b) => b.progress.lastWatchedAt - a.progress.lastWatchedAt);
  if (inProgress.length > 0) return inProgress[0];

  // 2. Find the latest watched episode and return the next episode after it
  const watchedEpisodes = show.episodes
    .filter((ep) => ep.progress.watched)
    .sort((a, b) => b.progress.lastWatchedAt - a.progress.lastWatchedAt);

  if (watchedEpisodes.length > 0) {
    const lastWatched = watchedEpisodes[0];
    const idx = show.episodes.findIndex((e) => e.id === lastWatched.id);
    if (idx >= 0 && idx + 1 < show.episodes.length) {
      return show.episodes[idx + 1];
    }
  }

  // 3. First unwatched regular episode (season > 0), then first unwatched special, or first episode overall
  return (
    show.episodes.find((ep) => !ep.progress.watched && ep.seasonNumber > 0) ??
    show.episodes.find((ep) => !ep.progress.watched) ??
    show.episodes.find((ep) => ep.seasonNumber > 0) ??
    show.episodes[0]
  );
}

export function getShowWatchedStats(show: TvShowItem): {
  watchedCount: number;
  totalCount: number;
  allWatched: boolean;
} {
  const totalCount = show.episodes.length;
  const watchedCount = show.episodes.filter((e) => e.progress.watched).length;
  return {
    watchedCount,
    totalCount,
    allWatched: totalCount > 0 && watchedCount === totalCount,
  };
}

export interface ContinueWatchingItem {
  id: string;
  kind: 'local-movie' | 'local-episode' | 'stream';
  mediaType: 'movie' | 'episode';
  itemId: string;
  showId?: string;
  title: string;
  subtitle: string;
  episodeBadge?: string;
  source?: StreamSourceId;
  artworkPath?: string;
  positionSeconds: number;
  durationSeconds: number;
  lastWatchedAt: number;
  isUpNext?: boolean;
  movie?: MovieItem;
  show?: TvShowItem;
  episode?: EpisodeItem;
  streamRecord?: StreamWatchRecord;
}

export function buildContinueWatchingList(
  movies: MovieItem[],
  shows: TvShowItem[],
  streamWatchHistory: StreamWatchRecord[] = []
): ContinueWatchingItem[] {
  const items: ContinueWatchingItem[] = [];

  for (const movie of movies) {
    if (!movie.progress.watched && movie.progress.positionSeconds > 5) {
      items.push({
        id: `cw-movie-${movie.id}`,
        kind: 'local-movie',
        mediaType: 'movie',
        itemId: movie.id,
        title: movie.title,
        subtitle: movie.year ? `${movie.year} · Local Movie` : 'Local Movie',
        source: 'local',
        artworkPath: movie.backdropPath || movie.posterPath,
        positionSeconds: movie.progress.positionSeconds,
        durationSeconds: movie.progress.durationSeconds || movie.technical?.durationSeconds || 0,
        lastWatchedAt: movie.progress.lastWatchedAt,
        movie,
      });
    }
  }

  for (const show of shows) {
    const inProgress = show.episodes
      .filter((e) => !e.progress.watched && e.progress.positionSeconds > 5)
      .sort((a, b) => b.progress.lastWatchedAt - a.progress.lastWatchedAt)[0];

    if (inProgress) {
      const badge = `S${String(inProgress.seasonNumber).padStart(2, '0')} E${String(
        inProgress.episodeNumber
      ).padStart(2, '0')}`;
      items.push({
        id: `cw-ep-${inProgress.id}`,
        kind: 'local-episode',
        mediaType: 'episode',
        itemId: inProgress.id,
        showId: show.id,
        title: show.title,
        subtitle: inProgress.title,
        episodeBadge: badge,
        source: 'local',
        artworkPath: inProgress.stillPath || show.backdropPath || show.posterPath,
        positionSeconds: inProgress.progress.positionSeconds,
        durationSeconds:
          inProgress.progress.durationSeconds || inProgress.technical?.durationSeconds || 0,
        lastWatchedAt: inProgress.progress.lastWatchedAt,
        show,
        episode: inProgress,
      });
      continue;
    }

    // Also include "Up Next" if user watched an episode of this show and there's a next unwatched episode
    const lastWatched = show.episodes
      .filter((e) => e.progress.watched && e.progress.lastWatchedAt > 0)
      .sort((a, b) => b.progress.lastWatchedAt - a.progress.lastWatchedAt)[0];

    if (lastWatched) {
      const nextEp = getNextEpisode(show);
      if (nextEp && !nextEp.progress.watched) {
        const badge = `S${String(nextEp.seasonNumber).padStart(2, '0')} E${String(
          nextEp.episodeNumber
        ).padStart(2, '0')}`;
        items.push({
          id: `cw-next-${nextEp.id}`,
          kind: 'local-episode',
          mediaType: 'episode',
          itemId: nextEp.id,
          showId: show.id,
          title: show.title,
          subtitle: `Up Next · ${nextEp.title}`,
          episodeBadge: badge,
          source: 'local',
          artworkPath: nextEp.stillPath || show.backdropPath || show.posterPath,
          positionSeconds: 0,
          durationSeconds:
            nextEp.progress.durationSeconds || nextEp.technical?.durationSeconds || 0,
          lastWatchedAt: lastWatched.progress.lastWatchedAt,
          isUpNext: true,
          show,
          episode: nextEp,
        });
      }
    }
  }

  for (const rec of streamWatchHistory) {
    const isEp = rec.mediaType === 'tv' && rec.seasonNumber !== undefined && rec.episodeNumber !== undefined;
    const badge = isEp
      ? `S${String(rec.seasonNumber).padStart(2, '0')} E${String(rec.episodeNumber).padStart(2, '0')}`
      : undefined;
    items.push({
      id: `cw-stream-${rec.id}`,
      kind: 'stream',
      mediaType: rec.mediaType === 'tv' ? 'episode' : 'movie',
      itemId: rec.id,
      title: rec.title,
      subtitle: rec.episodeTitle || (rec.year ? `${rec.year}` : rec.mediaType === 'movie' ? 'Movie' : 'Series'),
      episodeBadge: badge,
      source: rec.source,
      artworkPath: rec.backdropUrl || rec.posterUrl,
      positionSeconds: 0,
      durationSeconds: 0,
      lastWatchedAt: rec.lastWatchedAt,
      streamRecord: rec,
    });
  }

  return items.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt).slice(0, 20);
}
