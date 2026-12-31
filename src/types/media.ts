export type MediaType = 'movie' | 'tv';

export interface LibraryFolder {
  id: string;
  path: string;
  type: MediaType;
  name: string;
  addedAt: number;
}

export interface TechnicalMeta {
  resolutionLabel?: string;
  width?: number;
  height?: number;
  videoCodec?: string;
  hdrFormat?: string;
  audioLabel?: string;
  audioCodec?: string;
  audioChannels?: number;
  durationSeconds?: number;
  fileSizeBytes?: number;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profilePath?: string;
}

export interface PlaybackProgress {
  positionSeconds: number;
  durationSeconds: number;
  watched: boolean;
  lastWatchedAt: number;
}

export interface MovieItem {
  id: string;
  type: 'movie';
  filePath: string;
  fileName: string;
  folderId: string;
  title: string;
  originalTitle?: string;
  year?: number;
  tmdbId?: number;
  overview?: string;
  tagline?: string;
  genres: string[];
  rating?: number;
  runtimeMinutes?: number;
  posterPath?: string;
  posterUrl?: string;
  backdropPath?: string;
  cast: CastMember[];
  technical?: TechnicalMeta;
  progress: PlaybackProgress;
  addedAt: number;
  updatedAt: number;
}

export interface EpisodeItem {
  id: string;
  showId: string;
  seasonNumber: number;
  episodeNumber: number;
  filePath: string;
  fileName: string;
  title: string;
  overview?: string;
  airDate?: string;
  runtimeMinutes?: number;
  rating?: number;
  stillPath?: string;
  technical?: TechnicalMeta;
  progress: PlaybackProgress;
  addedAt: number;
}

export interface TvShowItem {
  id: string;
  type: 'tv';
  folderId: string;
  rootPath: string;
  title: string;
  originalTitle?: string;
  year?: number;
  tmdbId?: number;
  overview?: string;
  tagline?: string;
  genres: string[];
  rating?: number;
  status?: string;
  posterPath?: string;
  posterUrl?: string;
  backdropPath?: string;
  cast: CastMember[];
  episodes: EpisodeItem[];
  addedAt: number;
  updatedAt: number;
}

export interface MpvSettings {
  executablePath: string;
  fullscreen: boolean;
  highQuality: boolean;
  hwdec: boolean;
  waylandHdr: boolean;
  customFlags: string;
}

export type AppThemeId = 'cinema-gold' | 'light' | 'sketchbook' | 'oled' | 'retro';
export type UiDensity = 'comfortable' | 'compact';

export interface AppSettings {
  folders: LibraryFolder[];
  tmdbApiKey: string;
  tmdbLanguage: 'de-DE' | 'en-US';
  watchRegion: string;
  theme: AppThemeId;
  reduceMotion: boolean;
  uiDensity: UiDensity;
  defaultAudioLanguage: string;
  defaultSubtitleLanguage: string;
  adblockEnabled: boolean;
  discordRpcEnabled: boolean;
  discordClientId: string;
  anilistToken: string;
  anilistUsername?: string;
  anilistAutoSync: boolean;
  mpv: MpvSettings;
  ffprobeEnabled: boolean;
  extractLocalThumbs: boolean;
}

export interface SavedStreamItem {
  id: string;
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  year?: number;
  overview?: string;
  genres?: string[];
  rating?: number;
  posterUrl?: string;
  backdropUrl?: string;
  providers: {
    netflix: boolean;
    crunchyroll: boolean;
    prime?: boolean;
    aniworld: boolean;
  };
  addedAt: number;
}

export interface WatchlistItem {
  id: string;
  tmdbId?: number;
  localItemId?: string;
  mediaType: MediaType;
  title: string;
  posterPath?: string;
  year?: number;
  rating?: number;
  addedAt: number;
}

export interface CachedProviderLink {
  crunchyrollUrl?: string;
  crunchyrollSeriesId?: string;
  crunchyrollEpisodes?: Record<string, string>;
  crunchyrollAvailableSeasons?: number[];
  netflixUrl?: string;
  netflixTitleId?: string;
  netflixEpisodes?: Record<string, string>;
  primeTitleUrl?: string;
  primeEpisodes?: Record<string, string>;
  aniworldUrl?: string;
  anilistId?: number;
  updatedAt: number;
}

export interface StreamWatchRecord {
  id: string; // `${mediaType}:${tmdbId}`
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  year?: number;
  genres?: string[];
  genreIds?: number[];
  originalLanguage?: string;
  originCountries?: string[];
  posterUrl?: string;
  backdropUrl?: string;
  source: Exclude<StreamSourceId, 'local'>;
  seasonNumber?: number;
  episodeNumber?: number;
  absoluteEpisodeNumber?: number;
  episodeTitle?: string;
  lastWatchedAt: number;
}

export interface StreamWatchedState {
  movieWatched?: boolean;
  /** Map of `${seasonNumber}:${episodeNumber}` -> true */
  episodes?: Record<string, boolean>;
  updatedAt: number;
}

export interface AniWorldVerificationCacheEntry {
  tmdbId: number;
  mediaType: MediaType;
  available: boolean;
  slug?: string;
  seriesUrl?: string;
  checkedAt: number;
}

export interface LibraryDatabase {
  version: number;
  movies: MovieItem[];
  shows: TvShowItem[];
  savedStreams: SavedStreamItem[];
  watchlist: WatchlistItem[];
  providerLinks: Record<string, CachedProviderLink>;
  aniworldCache: Record<string, AniWorldVerificationCacheEntry>;
  streamWatchHistory: StreamWatchRecord[];
  streamWatched: Record<string, StreamWatchedState>;
  settings: AppSettings;
  lastScanAt?: number;
}

export interface ScanProgressEvent {
  scanning: boolean;
  phase: 'idle' | 'discovering' | 'probing' | 'metadata' | 'caching' | 'done' | 'error';
  current: number;
  total: number;
  message: string;
}

export interface PlaybackStatusEvent {
  active: boolean;
  mediaType?: 'movie' | 'episode';
  itemId?: string;
  showId?: string;
  title?: string;
  positionSeconds: number;
  durationSeconds: number;
  watched?: boolean;
  error?: string;
}

export interface TmdbSearchResult {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  year?: number;
  overview?: string;
  rating?: number;
  posterUrl?: string;
  backdropUrl?: string;
  genreIds?: number[];
  originalLanguage?: string;
  originCountries?: string[];
  availability?: {
    local: boolean;
    netflix: boolean;
    crunchyroll: boolean;
    prime?: boolean;
    aniworld: boolean;
  };
}

export interface PlayMediaRequest {
  mediaType: 'movie' | 'episode';
  itemId: string;
  showId?: string;
  startSeconds?: number;
}

export interface AudioTrackInfo {
  streamIndex: number;
  audioIndex: number;
  codec: string;
  language?: string;
  title?: string;
  channels?: number;
  channelLayout?: string;
  startTime?: number;
  isDefault: boolean;
  label: string;
}

export interface SubtitleTrackInfo {
  id: string;
  streamIndex: number;
  subIndex: number;
  codec: string;
  formatLabel: string;
  language?: string;
  title?: string;
  isDefault: boolean;
  isForced: boolean;
  isTextBased: boolean;
  isAss: boolean;
  isBitmap: boolean;
  isExternal: boolean;
  label: string;
}

export interface LocalStreamSessionInfo {
  sessionId: string;
  baseUrl: string;
  token: string;
  durationSeconds: number;
  videoCodec: string;
  videoPixelFormat?: string;
  requiresVideoTranscode: boolean;
  preferredVideoEncoder: 'nvenc' | 'x264' | 'copy';
  canDirectPlay: boolean;
  hasEmbeddedFonts: boolean;
  audioTracks: AudioTrackInfo[];
  subtitleTracks: SubtitleTrackInfo[];
}

export type StreamSourceId = 'local' | 'netflix' | 'crunchyroll' | 'prime' | 'aniworld';

export interface WatchProviderInfo {
  providerId: number;
  providerName: string;
  logoUrl?: string;
  category: 'flatrate' | 'ads' | 'free' | 'rent' | 'buy';
}

export interface StreamWatchProviders {
  region: string;
  link?: string;
  hasNetflix: boolean;
  hasCrunchyroll: boolean;
  hasPrime: boolean;
  providers: WatchProviderInfo[];
}

export interface SeasonWatchProvidersSummary {
  seasonNumber: number;
  hasData: boolean;
  hasDeProviders: boolean;
  hasNetflix: boolean;
  hasCrunchyroll: boolean;
  hasPrime: boolean;
}

export interface StreamSeasonSummary {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  airDate?: string;
  posterUrl?: string;
}

export interface StreamEpisodeInfo {
  episodeNumber: number;
  seasonNumber: number;
  absoluteEpisodeNumber?: number;
  title: string;
  overview?: string;
  airDate?: string;
  runtimeMinutes?: number;
  rating?: number;
  stillUrl?: string;
}

export interface StreamTitleDetails {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  year?: number;
  overview?: string;
  tagline?: string;
  genres: string[];
  genreIds?: number[];
  rating?: number;
  runtimeMinutes?: number;
  status?: string;
  originalLanguage?: string;
  originCountries?: string[];
  posterUrl?: string;
  backdropUrl?: string;
  cast: Array<{
    id: number;
    name: string;
    character: string;
    profileUrl?: string;
  }>;
  seasons: StreamSeasonSummary[];
  watchProviders: StreamWatchProviders;
  aniWorldAvailable: boolean;
  aniWorldSeriesUrl?: string;
}

export interface DiscordRpcStatus {
  enabled: boolean;
  connected: boolean;
  socketPath: string | null;
  usingPlaceholderClientId: boolean;
  lastError: string | null;
  lastCheckedAt: number;
}

export interface AppUpdateInfo {
  version: string;
  releaseNotes: string;
  releaseDate?: string;
  releaseName?: string;
}

export interface UpdateDownloadProgress {
  percent: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
}

export interface UpdateErrorEvent {
  message: string;
  manual: boolean;
}

export interface UpdateCheckResult {
  ok: boolean;
  status: 'available' | 'up-to-date' | 'dev-mode' | 'error';
  currentVersion: string;
  update?: AppUpdateInfo;
  error?: string;
}

export interface SystemCapabilities {
  appVersion: string;
  isPackaged: boolean;
  hasMpv: boolean;
  hasFfprobe: boolean;
  hasFfmpeg: boolean;
  isWayland: boolean;
  widevineReady: boolean;
  widevineInfo?: string;
  userDataPath: string;
}

export interface MediaDuckAPI {
  getLibrary: () => Promise<LibraryDatabase>;
  getCapabilities: () => Promise<SystemCapabilities>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  pickFolder: () => Promise<string | null>;
  addFolder: (folderPath: string, type: MediaType) => Promise<AppSettings>;
  removeFolder: (folderId: string) => Promise<AppSettings>;
  scanLibrary: (options?: { forceMetadataRefresh?: boolean }) => Promise<LibraryDatabase>;
  playMedia: (req: PlayMediaRequest) => Promise<{ ok: boolean; error?: string }>;
  stopPlayback: () => Promise<void>;
  createLocalStream: (filePath: string) => Promise<LocalStreamSessionInfo>;
  closeLocalStream: (sessionId: string) => Promise<void>;
  updatePlaybackProgress: (params: {
    mediaType: 'movie' | 'episode';
    itemId: string;
    showId?: string;
    positionSeconds: number;
    durationSeconds: number;
    immediate?: boolean;
  }) => Promise<LibraryDatabase>;
  toggleWatched: (params: {
    mediaType: 'movie' | 'episode' | 'show';
    itemId: string;
    showId?: string;
    watched: boolean;
  }) => Promise<LibraryDatabase>;
  saveStreamItem: (item: Omit<SavedStreamItem, 'id' | 'addedAt'>) => Promise<LibraryDatabase>;
  removeStreamItem: (params: { tmdbId: number; mediaType: MediaType }) => Promise<LibraryDatabase>;
  toggleWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => Promise<LibraryDatabase>;
  resetProgress: (params: {
    mediaType: 'movie' | 'episode';
    itemId: string;
    showId?: string;
  }) => Promise<LibraryDatabase>;
  searchTmdb: (query: string, mediaType: MediaType) => Promise<TmdbSearchResult[]>;
  searchStreamCatalog: (
    query: string,
    filter?: 'all' | 'movie' | 'tv' | 'anime'
  ) => Promise<TmdbSearchResult[]>;
  getStreamTrending: (
    category?: 'all' | 'movie' | 'tv' | 'anime'
  ) => Promise<TmdbSearchResult[]>;
  getStreamDetails: (tmdbId: number, mediaType: MediaType) => Promise<StreamTitleDetails | null>;
  getStreamSeasonEpisodes: (
    tmdbId: number,
    seasonNumber: number
  ) => Promise<StreamEpisodeInfo[]>;
  getStreamSeasonProviders: (
    tmdbId: number,
    seasonNumber: number
  ) => Promise<SeasonWatchProvidersSummary>;
  resolveAniWorldUrl: (params: {
    tmdbId?: number;
    title: string;
    originalTitle?: string;
    mediaType: MediaType;
    seasonNumber?: number;
    episodeNumber?: number;
    cachedSeriesUrl?: string;
  }) => Promise<string>;
  getProviderLink: (
    mediaType: MediaType,
    tmdbId: number
  ) => Promise<CachedProviderLink | null>;
  saveProviderLink: (params: {
    mediaType: MediaType;
    tmdbId: number;
    crunchyrollUrl?: string;
    crunchyrollSeriesId?: string;
    crunchyrollEpisodes?: Record<string, string>;
    crunchyrollAvailableSeasons?: number[];
    netflixUrl?: string;
    netflixTitleId?: string;
    netflixEpisodes?: Record<string, string>;
    primeTitleUrl?: string;
    primeEpisodes?: Record<string, string>;
    aniworldUrl?: string;
    anilistId?: number;
  }) => Promise<CachedProviderLink>;
  recordStreamPlayback: (
    record: Omit<StreamWatchRecord, 'id' | 'lastWatchedAt'>
  ) => Promise<LibraryDatabase>;
  removeContinueWatching: (params: {
    kind: 'local-movie' | 'local-episode' | 'stream';
    itemId: string;
    showId?: string;
  }) => Promise<LibraryDatabase>;
  toggleStreamWatched: (params: {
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
  }) => Promise<LibraryDatabase>;
  setDiscordActivity: (
    activity: {
      title: string;
      subtitle?: string;
      sourceLabel: string;
      posterUrl?: string;
      tmdbId?: number;
      mediaType?: MediaType;
      itemId?: string;
      startedAt?: number;
      paused?: boolean;
    } | null
  ) => Promise<void>;
  getDiscordStatus: () => Promise<DiscordRpcStatus>;
  verifyAniListToken: (
    token: string
  ) => Promise<{ ok: boolean; username?: string; avatarUrl?: string; error?: string }>;
  getStreamingUserAgent: () => Promise<string>;
  fixMatch: (params: {
    mediaType: MediaType;
    itemId: string;
    tmdbId: number;
  }) => Promise<LibraryDatabase>;
  clearImageCache: () => Promise<{ clearedBytes: number }>;
  clearStreamingData: () => Promise<{ ok: boolean }>;
  revealInFileManager: (filePath: string) => Promise<void>;
  getAppVersion: () => Promise<string>;
  checkForUpdates: () => Promise<UpdateCheckResult>;
  downloadUpdate: () => Promise<{ ok: boolean; error?: string }>;
  installUpdate: () => Promise<void>;
  getReleaseNotesForVersion: (version: string) => Promise<AppUpdateInfo | null>;
  onScanProgress: (callback: (event: ScanProgressEvent) => void) => () => void;
  onPlaybackStatus: (callback: (event: PlaybackStatusEvent) => void) => () => void;
  onLibraryUpdated: (callback: (db: LibraryDatabase) => void) => () => void;
  onAppNavigation: (callback: (direction: 'back' | 'forward') => void) => () => void;
  onUpdateAvailable: (callback: (info: AppUpdateInfo) => void) => () => void;
  onUpdateNotAvailable: (
    callback: (info: { version: string; manual: boolean }) => void
  ) => () => void;
  onDownloadProgress: (callback: (progress: UpdateDownloadProgress) => void) => () => void;
  onUpdateDownloaded: (callback: (info: AppUpdateInfo) => void) => () => void;
  onUpdateError: (callback: (event: UpdateErrorEvent) => void) => () => void;
}

declare global {
  interface Window {
    mediaDuck?: MediaDuckAPI;
  }
}
