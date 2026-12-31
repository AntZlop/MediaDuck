import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as electron from 'electron';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  net,
  protocol,
  shell,
} from 'electron';
import type {
  AppSettings,
  MediaType,
  PlayMediaRequest,
  SavedStreamItem,
  StreamWatchRecord,
  TmdbSearchResult,
  WatchlistItem,
} from '../src/types/media';
import { syncAniListProgress, verifyAniListToken } from './services/anilist';
import { LocalDatabase } from './services/database';
import { DiscordRpcService } from './services/discordRpc';
import { checkFfmpegAvailable, checkFfprobeAvailable } from './services/ffprobe';
import { ImageCacheService } from './services/imageCache';
import { LocalStreamServer } from './services/localStreamServer';
import { checkMpvAvailable, MpvPlayerService } from './services/mpvPlayer';
import { LibraryScanner } from './services/scanner';
import {
  checkAniWorldAvailability,
  clearStreamingSessionData,
  extractAniWorldSlug,
  flushStreamingCookies,
  getStreamingUserAgent,
  isAnimeCandidate,
  resolveAniWorldUrl,
  setStreamingAdblockEnabled,
  setupStreamingSession,
} from './services/streamingSession';
import {
  fetchSeasonWatchProvidersDE,
  fetchStreamSeasonEpisodes,
  fetchStreamTitleDetails,
  fetchStreamTrending,
  fetchTmdbDetails,
  fetchTmdbEnglishTitle,
  fetchWatchProvidersSummaryDE,
  searchStreamCatalog,
  searchTmdb,
} from './services/tmdb';
import { AppUpdaterService } from './services/updater';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Allow autoplay with audio inside embedded streaming players & hoster iframes
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Enable native Wayland support on Linux / Bazzite / GNOME
if (
  process.platform === 'linux' &&
  (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland')
) {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations');
}

// Register privileged custom protocol for instant offline cached artwork
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mediaduck-img',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let deferredStartupTimer: NodeJS.Timeout | null = null;
let db: LocalDatabase;
let imageCache: ImageCacheService;
let scanner: LibraryScanner;
let mpvPlayer: MpvPlayerService;
let localStreamServer: LocalStreamServer;
let discordRpc: DiscordRpcService;
let appUpdater: AppUpdaterService;
let widevineReady = false;
let widevineInfo = 'Unavailable (stock Electron)';

interface CastlabsComponentsApi {
  whenReady: () => Promise<void>;
  status?: () => Record<string, { version?: string; status?: string }>;
}

async function initWidevineComponents(): Promise<void> {
  const components = (electron as unknown as { components?: CastlabsComponentsApi }).components;
  if (!components || typeof components.whenReady !== 'function') {
    widevineReady = false;
    widevineInfo = 'Not active (Castlabs ECS required)';
    return;
  }

  try {
    await components.whenReady();
    const status = typeof components.status === 'function' ? components.status() : undefined;
    widevineReady = true;
    const versions = status
      ? Object.entries(status)
          .map(([k, v]) => `${k} ${v?.version ?? v?.status ?? 'ready'}`)
          .join(', ')
      : 'Castlabs Widevine CDM Ready';
    widevineInfo = versions || 'Castlabs Widevine CDM Ready';
    console.log('[MediaDuck] Widevine components ready:', widevineInfo);
  } catch (err) {
    widevineReady = false;
    widevineInfo = err instanceof Error ? `Init error: ${err.message}` : 'Widevine init failed';
    console.error('[MediaDuck] Widevine initialization failed:', err);
  }
}

function getAppIcon() {
  const candidates = [
    path.join(process.cwd(), 'public', 'icon.png'),
    path.join(process.cwd(), 'build', 'icon.png'),
    path.join(__dirname, '..', 'public', 'icon.png'),
    path.join(__dirname, '..', 'dist', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow(): void {
  const icon = getAppIcon();

  const preloadPath = path.join(__dirname, 'preload.cjs');
  if (!fs.existsSync(preloadPath)) {
    console.error('[MediaDuck] Missing preload script at:', preloadPath);
  }

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'MediaDuck',
    backgroundColor: '#09090b',
    icon,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true,
      webviewTag: true,
    },
  });

  // Enforce safe Widevine-enabled webPreferences for embedded streaming <webview> tags
  mainWindow.webContents.on('will-attach-webview', (_event, webPreferences) => {
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.plugins = true;
  });

  mainWindow.webContents.on('preload-error', (_event, preloadFile, error) => {
    console.error(`[MediaDuck] Preload error in ${preloadFile}:`, error);
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    console.timeLog('[Startup]', 'window-visible');
  });

  // Native mouse Back/Forward button support on Linux/Windows
  mainWindow.on('app-command', (_event, cmd) => {
    if (cmd === 'browser-backward') {
      sendToRenderer('app:navigate', 'back');
    } else if (cmd === 'browser-forward') {
      sendToRenderer('app:navigate', 'forward');
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('library:get', () => db.getData());

  ipcMain.handle('system:capabilities', async () => {
    const settings = db.getData().settings;
    const [hasMpv, hasFfprobe, hasFfmpeg] = await Promise.all([
      checkMpvAvailable(settings.mpv.executablePath),
      checkFfprobeAvailable(),
      checkFfmpegAvailable(),
    ]);
    return {
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      hasMpv,
      hasFfprobe,
      hasFfmpeg,
      isWayland: Boolean(
        process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland'
      ),
      widevineReady,
      widevineInfo,
      userDataPath: app.getPath('userData'),
    };
  });

  ipcMain.handle('settings:save', (_ev, nextSettings: AppSettings) => {
    const updated = db.mutate((data) => {
      data.settings = nextSettings;
    }, true);
    setStreamingAdblockEnabled(nextSettings.adblockEnabled !== false);
    discordRpc?.configure(
      Boolean(nextSettings.discordRpcEnabled),
      nextSettings.discordClientId
    );
    sendToRenderer('library:updated', updated);
    return updated.settings;
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    const options: Electron.OpenDialogOptions = {
      title: 'Select Media Directory',
      properties: ['openDirectory', 'dontAddToRecent'],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'settings:addFolder',
    (_ev, { folderPath, type }: { folderPath: string; type: MediaType }) => {
      const trimmed = folderPath.trim();
      if (!trimmed) {
        throw new Error('Folder path cannot be empty.');
      }
      const expanded =
        trimmed === '~'
          ? os.homedir()
          : trimmed.startsWith('~/')
          ? path.join(os.homedir(), trimmed.slice(2))
          : trimmed;
      const normalized = path.resolve(expanded);

      if (!fs.existsSync(normalized)) {
        throw new Error(`Directory does not exist: ${normalized}`);
      }
      if (!fs.statSync(normalized).isDirectory()) {
        throw new Error(`Path is not a directory: ${normalized}`);
      }

      const existing = db.getData().settings.folders.some(
        (f) => f.path === normalized && f.type === type
      );
      if (existing) {
        throw new Error(`Folder is already added to ${type === 'movie' ? 'Movies' : 'TV Shows'}.`);
      }

      const updated = db.mutate((data) => {
        data.settings.folders.push({
          id: crypto.randomUUID(),
          path: normalized,
          type,
          name: path.basename(normalized) || normalized,
          addedAt: Date.now(),
        });
      }, true);
      sendToRenderer('library:updated', updated);
      return updated.settings;
    }
  );

  ipcMain.handle('settings:removeFolder', (_ev, folderId: string) => {
    const updated = db.mutate((data) => {
      data.settings.folders = data.settings.folders.filter((f) => f.id !== folderId);
      data.movies = data.movies.filter((m) => m.folderId !== folderId);
      data.shows = data.shows.filter((s) => s.folderId !== folderId);
    }, true);
    sendToRenderer('library:updated', updated);
    return updated.settings;
  });

  ipcMain.handle('library:scan', async (_ev, options?: { forceMetadataRefresh?: boolean }) => {
    const updated = await scanner.scan(options);
    sendToRenderer('library:updated', updated);
    return updated;
  });

  // External MPV fallback playback
  ipcMain.handle('playback:play', async (_ev, req: PlayMediaRequest) => {
    return mpvPlayer.play(req);
  });

  ipcMain.handle('playback:stop', async () => {
    await mpvPlayer.stop();
  });

  // Native in-app local FFmpeg remux/stream backend
  ipcMain.handle('stream:createLocal', async (_ev, filePath: string) => {
    return localStreamServer.createSession(filePath);
  });

  ipcMain.handle('stream:closeLocal', (_ev, sessionId: string) => {
    localStreamServer.closeSession(sessionId);
  });

  const triggerAniListSyncBackground = (params: {
    tmdbId?: number;
    mediaType: MediaType;
    title: string;
    originalTitle?: string;
    englishTitle?: string;
    year?: number;
    episodeProgress: number;
    genres?: string[];
    genreIds?: number[];
    originalLanguage?: string;
    originCountries?: string[];
  }) => {
    const { anilistAutoSync, anilistToken } = db.getData().settings;
    if (!anilistAutoSync || !anilistToken?.trim() || params.episodeProgress <= 0) return;

    const cacheKey = params.tmdbId ? `${params.mediaType}:${params.tmdbId}` : undefined;
    const cachedAniListId = cacheKey
      ? db.getData().providerLinks[cacheKey]?.anilistId
      : undefined;

    void syncAniListProgress({
      token: anilistToken,
      cachedAniListId,
      title: params.title,
      originalTitle: params.originalTitle,
      englishTitle: params.englishTitle,
      year: params.year,
      episodeProgress: params.episodeProgress,
      genres: params.genres,
      genreIds: params.genreIds,
      originalLanguage: params.originalLanguage,
      originCountries: params.originCountries,
    })
      .then((res) => {
        if (cacheKey && res.anilistId && res.anilistId !== cachedAniListId) {
          db.mutate((draft) => {
            const existing = draft.providerLinks[cacheKey];
            draft.providerLinks[cacheKey] = {
              ...(existing ?? { updatedAt: Date.now() }),
              anilistId: res.anilistId,
              updatedAt: Date.now(),
            };
          }, false);
        }
      })
      .catch(() => {});
  };

  ipcMain.handle(
    'playback:updateProgress',
    (
      _ev,
      params: {
        mediaType: 'movie' | 'episode';
        itemId: string;
        showId?: string;
        positionSeconds: number;
        durationSeconds: number;
        immediate?: boolean;
      }
    ) => {
      const duration = Math.max(params.durationSeconds || 0, 0);
      const position = Math.max(params.positionSeconds || 0, 0);
      const ratio = duration > 0 ? position / duration : 0;
      const reachedWatched = ratio >= 0.9;

      let newlyWatchedLocalEp: {
        tmdbId?: number;
        title: string;
        originalTitle?: string;
        year?: number;
        genres: string[];
        episodeNumber: number;
      } | null = null;

      const updated = db.mutate((data) => {
        const now = Date.now();
        if (params.mediaType === 'movie') {
          const movie = data.movies.find((m) => m.id === params.itemId);
          if (movie) {
            const watched = movie.progress.watched || reachedWatched;
            movie.progress = {
              positionSeconds: reachedWatched ? 0 : Math.floor(position),
              durationSeconds:
                duration > 0 ? Math.floor(duration) : movie.progress.durationSeconds,
              watched,
              lastWatchedAt: now,
            };
          }
        } else if (params.showId) {
          const show = data.shows.find((s) => s.id === params.showId);
          const ep = show?.episodes.find((e) => e.id === params.itemId);
          if (show && ep) {
            const wasWatched = ep.progress.watched;
            const watched = wasWatched || reachedWatched;
            ep.progress = {
              positionSeconds: reachedWatched ? 0 : Math.floor(position),
              durationSeconds:
                duration > 0 ? Math.floor(duration) : ep.progress.durationSeconds,
              watched,
              lastWatchedAt: now,
            };
            if (!wasWatched && reachedWatched) {
              newlyWatchedLocalEp = {
                tmdbId: show.tmdbId,
                title: show.title,
                originalTitle: show.originalTitle,
                year: show.year,
                genres: show.genres,
                episodeNumber: ep.episodeNumber,
              };
            }
          }
        }
      }, params.immediate ?? false);

      if (newlyWatchedLocalEp) {
        const epInfo = newlyWatchedLocalEp as {
          tmdbId?: number;
          title: string;
          originalTitle?: string;
          year?: number;
          genres: string[];
          episodeNumber: number;
        };
        const looksJapanese = /[\u3040-\u30ff\u4e00-\u9faf]/.test(epInfo.originalTitle ?? '');
        triggerAniListSyncBackground({
          tmdbId: epInfo.tmdbId,
          mediaType: 'tv',
          title: epInfo.title,
          originalTitle: epInfo.originalTitle,
          year: epInfo.year,
          episodeProgress: epInfo.episodeNumber,
          genres: epInfo.genres,
          originalLanguage: looksJapanese ? 'ja' : undefined,
        });
      }

      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'library:toggleWatched',
    (
      _ev,
      params: {
        mediaType: 'movie' | 'episode' | 'show';
        itemId: string;
        showId?: string;
        watched: boolean;
      }
    ) => {
      const updated = db.mutate((data) => {
        const now = Date.now();
        if (params.mediaType === 'movie') {
          const movie = data.movies.find((m) => m.id === params.itemId);
          if (movie) {
            movie.progress.watched = params.watched;
            movie.progress.positionSeconds = 0;
            if (params.watched) movie.progress.lastWatchedAt = now;
          }
        } else if (params.mediaType === 'episode' && params.showId) {
          const show = data.shows.find((s) => s.id === params.showId);
          const ep = show?.episodes.find((e) => e.id === params.itemId);
          if (ep) {
            ep.progress.watched = params.watched;
            ep.progress.positionSeconds = 0;
            if (params.watched) ep.progress.lastWatchedAt = now;
          }
        } else if (params.mediaType === 'show') {
          const show = data.shows.find((s) => s.id === params.itemId);
          if (show) {
            for (const ep of show.episodes) {
              ep.progress.watched = params.watched;
              ep.progress.positionSeconds = 0;
              if (params.watched) ep.progress.lastWatchedAt = now;
            }
          }
        }
      }, true);
      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'library:saveStreamItem',
    (_ev, item: Omit<SavedStreamItem, 'id' | 'addedAt'>) => {
      const updated = db.mutate((data) => {
        const existingIdx = data.savedStreams.findIndex(
          (s) => s.tmdbId === item.tmdbId && s.mediaType === item.mediaType
        );
        const record: SavedStreamItem = {
          ...item,
          id: `stream-${item.mediaType}-${item.tmdbId}`,
          addedAt:
            existingIdx >= 0 ? data.savedStreams[existingIdx].addedAt : Date.now(),
        };
        if (existingIdx >= 0) {
          data.savedStreams[existingIdx] = record;
        } else {
          data.savedStreams.unshift(record);
        }
      }, true);
      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'library:removeStreamItem',
    (_ev, params: { tmdbId: number; mediaType: MediaType }) => {
      const updated = db.mutate((data) => {
        data.savedStreams = data.savedStreams.filter(
          (s) => !(s.tmdbId === params.tmdbId && s.mediaType === params.mediaType)
        );
      }, true);
      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'library:resetProgress',
    (
      _ev,
      params: {
        mediaType: 'movie' | 'episode';
        itemId: string;
        showId?: string;
      }
    ) => {
      const updated = db.mutate((data) => {
        if (params.mediaType === 'movie') {
          const movie = data.movies.find((m) => m.id === params.itemId);
          if (movie) {
            movie.progress.positionSeconds = 0;
            movie.progress.watched = false;
          }
        } else if (params.showId) {
          const show = data.shows.find((s) => s.id === params.showId);
          const ep = show?.episodes.find((e) => e.id === params.itemId);
          if (ep) {
            ep.progress.positionSeconds = 0;
            ep.progress.watched = false;
          }
        }
      }, true);
      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'library:toggleWatchlist',
    (_ev, item: Omit<WatchlistItem, 'id' | 'addedAt'>) => {
      const id = item.tmdbId
        ? `${item.mediaType}:${item.tmdbId}`
        : `local:${item.mediaType}:${item.localItemId ?? item.title.toLowerCase()}`;

      const updated = db.mutate((data) => {
        if (!Array.isArray(data.watchlist)) {
          data.watchlist = [];
        }
        const existingIdx = data.watchlist.findIndex((w) => {
          if (w.mediaType !== item.mediaType) return false;
          if (item.tmdbId && w.tmdbId === item.tmdbId) return true;
          if (item.localItemId && w.localItemId === item.localItemId) return true;
          return w.id === id;
        });

        if (existingIdx >= 0) {
          data.watchlist.splice(existingIdx, 1);
        } else {
          data.watchlist.unshift({
            ...item,
            id,
            addedAt: Date.now(),
          });
        }
      }, true);

      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'tmdb:search',
    async (_ev, { query, mediaType }: { query: string; mediaType: MediaType }) => {
      const { tmdbApiKey, tmdbLanguage } = db.getData().settings;
      return searchTmdb(tmdbApiKey, query, mediaType, tmdbLanguage);
    }
  );

  // Stream Tab TMDB discovery & details with real DE / AniWorld / Local availability verification
  const isInLocalLibrary = (item: {
    tmdbId: number;
    mediaType: MediaType;
    title: string;
  }): boolean => {
    const data = db.getData();
    const lowerTitle = item.title.trim().toLowerCase();
    if (item.mediaType === 'movie') {
      return data.movies.some(
        (m) => m.tmdbId === item.tmdbId || m.title.trim().toLowerCase() === lowerTitle
      );
    }
    return data.shows.some(
      (s) => s.tmdbId === item.tmdbId || s.title.trim().toLowerCase() === lowerTitle
    );
  };

  const ANIWORLD_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

  const verifyAndCacheAniWorld = async (params: {
    tmdbId: number;
    mediaType: MediaType;
    title: string;
    originalTitle?: string;
    englishTitle?: string;
    genreIds?: number[];
    genres?: string[];
    originalLanguage?: string;
    originCountries?: string[];
    apiKey: string;
    tmdbLanguage: 'de-DE' | 'en-US';
  }): Promise<{ available: boolean; slug?: string; seriesUrl?: string }> => {
    // 1. Strict Anime Pre-Filter: must be Animation (genre 16) AND Japanese origin (ja or JP)
    if (
      !isAnimeCandidate({
        genreIds: params.genreIds,
        genres: params.genres,
        originalLanguage: params.originalLanguage,
        originCountries: params.originCountries,
      })
    ) {
      return { available: false };
    }

    const key = `${params.mediaType}:${params.tmdbId}`;
    const data = db.getData();

    // 2. Check 7-day local DB verification cache first
    const cachedVerification = data.aniworldCache[key];
    if (
      cachedVerification &&
      Date.now() - cachedVerification.checkedAt < ANIWORLD_CACHE_TTL_MS
    ) {
      if (cachedVerification.available && cachedVerification.slug) {
        return {
          available: true,
          slug: cachedVerification.slug,
          seriesUrl:
            cachedVerification.seriesUrl ||
            `https://aniworld.to/anime/stream/${cachedVerification.slug}`,
        };
      }
      return { available: false };
    }

    // 3. Reuse previously user-verified AniWorld link from providerLinks if valid
    const cachedLinkUrl = data.providerLinks[key]?.aniworldUrl;
    const cachedLinkSlug = extractAniWorldSlug(cachedLinkUrl);
    if (cachedLinkSlug && cachedLinkUrl) {
      const cleanUrl = cachedLinkUrl.split('?')[0].split('#')[0].replace(/\/+$/, '');
      db.mutate((draft) => {
        draft.aniworldCache[key] = {
          tmdbId: params.tmdbId,
          mediaType: params.mediaType,
          available: true,
          slug: cachedLinkSlug,
          seriesUrl: cleanUrl,
          checkedAt: Date.now(),
        };
      }, false);
      return {
        available: true,
        slug: cachedLinkSlug,
        seriesUrl: cleanUrl,
      };
    }

    // 4. Verify against AniWorld's real catalog (/animes directory or /ajax/search fallback)
    let result = await checkAniWorldAvailability({
      title: params.title,
      originalTitle: params.originalTitle,
      englishTitle: params.englishTitle,
      mediaType: params.mediaType,
      genreIds: params.genreIds,
      genres: params.genres,
      originalLanguage: params.originalLanguage,
      originCountries: params.originCountries,
    });

    // If localized title (e.g. de-DE) didn't match and we didn't have the English title yet, fetch it and retry
    if (
      !result.available &&
      !params.englishTitle &&
      params.tmdbLanguage !== 'en-US' &&
      params.apiKey.trim()
    ) {
      const englishTitle = await fetchTmdbEnglishTitle(
        params.apiKey,
        params.tmdbId,
        params.mediaType
      );
      if (englishTitle && englishTitle.toLowerCase() !== params.title.toLowerCase()) {
        result = await checkAniWorldAvailability({
          title: params.title,
          originalTitle: params.originalTitle,
          englishTitle,
          mediaType: params.mediaType,
          genreIds: params.genreIds,
          genres: params.genres,
          originalLanguage: params.originalLanguage,
          originCountries: params.originCountries,
        });
      }
    }

    const isAvailable = Boolean(result.available && result.slug);

    if (result.verified) {
      db.mutate((draft) => {
        draft.aniworldCache[key] = {
          tmdbId: params.tmdbId,
          mediaType: params.mediaType,
          available: isAvailable,
          slug: isAvailable ? result.slug : undefined,
          seriesUrl: isAvailable ? result.seriesUrl : undefined,
          checkedAt: Date.now(),
        };
      }, false);
    }

    return {
      available: isAvailable,
      slug: isAvailable ? result.slug : undefined,
      seriesUrl: isAvailable ? result.seriesUrl : undefined,
    };
  };

  const enrichStreamResults = async (
    items: TmdbSearchResult[],
    apiKey: string,
    tmdbLanguage: 'de-DE' | 'en-US',
    watchRegion: string,
    checkAniWorld: boolean
  ): Promise<TmdbSearchResult[]> => {
    const subset = items.slice(0, 18);
    const concurrency = 6;
    const enriched: TmdbSearchResult[] = new Array(subset.length);
    let cursor = 0;

    const worker = async () => {
      while (cursor < subset.length) {
        const idx = cursor++;
        const item = subset[idx];
        const local = isInLocalLibrary(item);
        const shouldCheckAniWorld =
          checkAniWorld &&
          isAnimeCandidate({
            genreIds: item.genreIds,
            originalLanguage: item.originalLanguage,
            originCountries: item.originCountries,
          });

        const [providers, aniWorld] = await Promise.all([
          fetchWatchProvidersSummaryDE(apiKey, item.tmdbId, item.mediaType, watchRegion),
          shouldCheckAniWorld
            ? verifyAndCacheAniWorld({
                tmdbId: item.tmdbId,
                mediaType: item.mediaType,
                title: item.title,
                originalTitle: item.originalTitle,
                genreIds: item.genreIds,
                originalLanguage: item.originalLanguage,
                originCountries: item.originCountries,
                apiKey,
                tmdbLanguage,
              })
            : Promise.resolve({ available: false }),
        ]);

        enriched[idx] = {
          ...item,
          availability: {
            local,
            netflix: providers.hasNetflix,
            crunchyroll: providers.hasCrunchyroll,
            prime: providers.hasPrime,
            aniworld: aniWorld.available,
          },
        };
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, subset.length) }, worker));
    return enriched;
  };

  ipcMain.handle(
    'tmdb:streamSearch',
    async (
      _ev,
      { query, filter }: { query: string; filter?: 'all' | 'movie' | 'tv' | 'anime' }
    ) => {
      const { tmdbApiKey, tmdbLanguage, watchRegion } = db.getData().settings;
      const raw = await searchStreamCatalog(tmdbApiKey, query, tmdbLanguage, filter ?? 'all');
      return enrichStreamResults(raw, tmdbApiKey, tmdbLanguage, watchRegion || 'DE', true);
    }
  );

  ipcMain.handle(
    'tmdb:streamTrending',
    async (_ev, { category }: { category?: 'all' | 'movie' | 'tv' | 'anime' }) => {
      const { tmdbApiKey, tmdbLanguage, watchRegion } = db.getData().settings;
      const region = watchRegion || 'DE';
      const raw = await fetchStreamTrending(tmdbApiKey, tmdbLanguage, category ?? 'all', region);
      return enrichStreamResults(raw, tmdbApiKey, tmdbLanguage, region, true);
    }
  );

  ipcMain.handle(
    'tmdb:streamDetails',
    async (_ev, { tmdbId, mediaType }: { tmdbId: number; mediaType: MediaType }) => {
      const { tmdbApiKey, tmdbLanguage, watchRegion } = db.getData().settings;
      const details = await fetchStreamTitleDetails(
        tmdbApiKey,
        tmdbId,
        mediaType,
        tmdbLanguage,
        watchRegion || 'DE'
      );
      if (!details) return null;

      const aniWorld = await verifyAndCacheAniWorld({
        tmdbId: details.tmdbId,
        mediaType: details.mediaType,
        title: details.title,
        originalTitle: details.originalTitle,
        englishTitle: details.englishTitle,
        genreIds: details.genreIds,
        genres: details.genres,
        originalLanguage: details.originalLanguage,
        originCountries: details.originCountries,
        apiKey: tmdbApiKey,
        tmdbLanguage,
      });

      return {
        ...details,
        aniWorldAvailable: aniWorld.available,
        aniWorldSeriesUrl: aniWorld.seriesUrl,
      };
    }
  );

  ipcMain.handle(
    'tmdb:streamSeason',
    async (_ev, { tmdbId, seasonNumber }: { tmdbId: number; seasonNumber: number }) => {
      const { tmdbApiKey, tmdbLanguage } = db.getData().settings;
      return fetchStreamSeasonEpisodes(tmdbApiKey, tmdbId, seasonNumber, tmdbLanguage);
    }
  );

  ipcMain.handle(
    'tmdb:streamSeasonProviders',
    async (_ev, { tmdbId, seasonNumber }: { tmdbId: number; seasonNumber: number }) => {
      const { tmdbApiKey, watchRegion } = db.getData().settings;
      return fetchSeasonWatchProvidersDE(tmdbApiKey, tmdbId, seasonNumber, watchRegion || 'DE');
    }
  );

  ipcMain.handle(
    'streaming:resolveAniWorldUrl',
    async (
      _ev,
      params: {
        tmdbId?: number;
        title: string;
        originalTitle?: string;
        mediaType: MediaType;
        seasonNumber?: number;
        episodeNumber?: number;
        cachedSeriesUrl?: string;
      }
    ) => {
      let resolvedCachedUrl = params.cachedSeriesUrl;
      if (!resolvedCachedUrl && params.tmdbId !== undefined) {
        const key = `${params.mediaType}:${params.tmdbId}`;
        const data = db.getData();
        const cachedVerify = data.aniworldCache[key];
        resolvedCachedUrl =
          data.providerLinks[key]?.aniworldUrl ||
          (cachedVerify?.available && cachedVerify.slug
            ? cachedVerify.seriesUrl || `https://aniworld.to/anime/stream/${cachedVerify.slug}`
            : undefined);
      }
      return resolveAniWorldUrl({
        ...params,
        cachedSeriesUrl: resolvedCachedUrl,
      });
    }
  );

  ipcMain.handle(
    'streaming:getProviderLink',
    (_ev, { mediaType, tmdbId }: { mediaType: MediaType; tmdbId: number }) => {
      const key = `${mediaType}:${tmdbId}`;
      const data = db.getData();
      const link = data.providerLinks[key] ?? null;
      const verifiedAw = data.aniworldCache[key];
      const verifiedAwUrl =
        verifiedAw?.available && verifiedAw.slug
          ? verifiedAw.seriesUrl || `https://aniworld.to/anime/stream/${verifiedAw.slug}`
          : undefined;
      if (!link && !verifiedAwUrl) return null;
      if (link && (link.aniworldUrl || !verifiedAwUrl)) return link;
      return {
        ...(link ?? { updatedAt: verifiedAw?.checkedAt ?? Date.now() }),
        aniworldUrl: verifiedAwUrl,
      };
    }
  );

  ipcMain.handle(
    'streaming:saveProviderLink',
    (
      _ev,
      params: {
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
      }
    ) => {
      const key = `${params.mediaType}:${params.tmdbId}`;
      const existing = db.getData().providerLinks[key];
      const mergedEpisodes =
        existing?.crunchyrollEpisodes || params.crunchyrollEpisodes
          ? {
              ...(existing?.crunchyrollEpisodes ?? {}),
              ...(params.crunchyrollEpisodes ?? {}),
            }
          : undefined;
      const mergedNetflixEpisodes =
        existing?.netflixEpisodes || params.netflixEpisodes
          ? {
              ...(existing?.netflixEpisodes ?? {}),
              ...(params.netflixEpisodes ?? {}),
            }
          : undefined;
      // Prime Video episode URL caching is disabled (only primeTitleUrl is kept)
      const mergedPrimeEpisodes = undefined;
      const availableSeasons =
        params.crunchyrollAvailableSeasons !== undefined
          ? Array.from(
              new Set(
                params.crunchyrollAvailableSeasons.filter(
                  (n) => Number.isInteger(n) && n >= 0
                )
              )
            ).sort((a, b) => a - b)
          : existing?.crunchyrollAvailableSeasons;
      const netflixTitleId = params.netflixTitleId ?? existing?.netflixTitleId;
      const merged = {
        crunchyrollUrl: params.crunchyrollUrl ?? existing?.crunchyrollUrl,
        crunchyrollSeriesId: params.crunchyrollSeriesId ?? existing?.crunchyrollSeriesId,
        crunchyrollEpisodes: mergedEpisodes,
        crunchyrollAvailableSeasons: availableSeasons,
        netflixUrl:
          params.netflixUrl ??
          (netflixTitleId ? `https://www.netflix.com/title/${netflixTitleId}` : existing?.netflixUrl),
        netflixTitleId,
        netflixEpisodes: mergedNetflixEpisodes,
        primeTitleUrl: params.primeTitleUrl ?? existing?.primeTitleUrl,
        primeEpisodes: mergedPrimeEpisodes,
        aniworldUrl: params.aniworldUrl ?? existing?.aniworldUrl,
        anilistId: params.anilistId ?? existing?.anilistId,
        updatedAt: Date.now(),
      };
      const updated = db.mutate((data) => {
        data.providerLinks[key] = merged;
        if (params.aniworldUrl) {
          const awSlug = extractAniWorldSlug(params.aniworldUrl);
          if (awSlug) {
            data.aniworldCache[key] = {
              tmdbId: params.tmdbId,
              mediaType: params.mediaType,
              available: true,
              slug: awSlug,
              seriesUrl: params.aniworldUrl.split('?')[0].split('#')[0].replace(/\/+$/, ''),
              checkedAt: Date.now(),
            };
          }
        }
      }, true);
      sendToRenderer('library:updated', updated);
      return merged;
    }
  );

  ipcMain.handle(
    'streaming:recordPlayback',
    (_ev, record: Omit<StreamWatchRecord, 'id' | 'lastWatchedAt'>) => {
      const id = `${record.mediaType}:${record.tmdbId}`;
      const now = Date.now();
      const fullRecord: StreamWatchRecord = {
        ...record,
        id,
        lastWatchedAt: now,
      };

      const updated = db.mutate((data) => {
        data.streamWatchHistory = [
          fullRecord,
          ...data.streamWatchHistory.filter((item) => item.id !== id),
        ].slice(0, 30);

        const existingWatched = data.streamWatched[id] ?? { updatedAt: now };
        if (record.mediaType === 'movie') {
          existingWatched.movieWatched = true;
        } else if (record.seasonNumber !== undefined && record.episodeNumber !== undefined) {
          existingWatched.episodes = {
            ...(existingWatched.episodes ?? {}),
            [`${record.seasonNumber}:${record.episodeNumber}`]: true,
          };
        }
        existingWatched.updatedAt = now;
        data.streamWatched[id] = existingWatched;
      }, true);

      // Auto-sync anime episode progress to AniList if enabled
      const progressNum =
        record.mediaType === 'movie'
          ? 1
          : record.absoluteEpisodeNumber ?? record.episodeNumber ?? 0;
      if (progressNum > 0) {
        triggerAniListSyncBackground({
          tmdbId: record.tmdbId,
          mediaType: record.mediaType,
          title: record.title,
          originalTitle: record.originalTitle,
          englishTitle: record.englishTitle,
          year: record.year,
          episodeProgress: progressNum,
          genres: record.genres,
          genreIds: record.genreIds,
          originalLanguage: record.originalLanguage,
          originCountries: record.originCountries,
        });
      }

      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'library:removeContinueWatching',
    (
      _ev,
      params: {
        kind: 'local-movie' | 'local-episode' | 'stream';
        itemId: string;
        showId?: string;
      }
    ) => {
      const updated = db.mutate((data) => {
        if (params.kind === 'stream') {
          data.streamWatchHistory = data.streamWatchHistory.filter(
            (r) => r.id !== params.itemId
          );
        } else if (params.kind === 'local-movie') {
          const movie = data.movies.find((m) => m.id === params.itemId);
          if (movie) {
            movie.progress.positionSeconds = 0;
          }
        } else if (params.kind === 'local-episode' && params.showId) {
          const show = data.shows.find((s) => s.id === params.showId);
          if (show) {
            for (const ep of show.episodes) {
              if (ep.id === params.itemId) {
                ep.progress.positionSeconds = 0;
              }
              // Clear lastWatchedAt on watched episodes if removing an "Up Next" card
              if (ep.progress.watched && ep.progress.lastWatchedAt > 0) {
                ep.progress.lastWatchedAt = 0;
              }
            }
          }
        }
      }, true);
      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle(
    'streaming:toggleWatched',
    (
      _ev,
      params: {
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
      }
    ) => {
      const key = `${params.mediaType}:${params.tmdbId}`;
      const now = Date.now();
      const updated = db.mutate((data) => {
        const existing = data.streamWatched[key] ?? { updatedAt: now };
        if (params.mediaType === 'movie') {
          existing.movieWatched = params.watched;
        } else if (params.seasonNumber !== undefined && params.episodeNumber !== undefined) {
          const nextEps = { ...(existing.episodes ?? {}) };
          const epKey = `${params.seasonNumber}:${params.episodeNumber}`;
          if (params.watched) {
            nextEps[epKey] = true;
          } else {
            delete nextEps[epKey];
          }
          existing.episodes = nextEps;
        }
        existing.updatedAt = now;
        data.streamWatched[key] = existing;
      }, true);

      if (params.watched && params.title) {
        const progressNum =
          params.mediaType === 'movie'
            ? 1
            : params.absoluteEpisodeNumber ?? params.episodeNumber ?? 0;
        if (progressNum > 0) {
          triggerAniListSyncBackground({
            tmdbId: params.tmdbId,
            mediaType: params.mediaType,
            title: params.title,
            originalTitle: params.originalTitle,
            englishTitle: params.englishTitle,
            year: params.year,
            episodeProgress: progressNum,
            genres: params.genres,
            genreIds: params.genreIds,
            originalLanguage: params.originalLanguage,
            originCountries: params.originCountries,
          });
        }
      }

      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  let discordActivitySeq = 0;

  ipcMain.handle(
    'discord:setActivity',
    async (
      _ev,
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
    ) => {
      const seq = ++discordActivitySeq;
      if (!activity) {
        discordRpc?.setActivity(null);
        return;
      }

      const isPublicOrTmdbPoster = (url?: string): boolean => {
        const cleaned = url?.trim();
        if (!cleaned) return false;
        if (/^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(cleaned)) return true;
        return cleaned.startsWith('https://') && !cleaned.includes('localhost');
      };

      let resolvedPosterUrl = isPublicOrTmdbPoster(activity.posterUrl)
        ? activity.posterUrl
        : undefined;

      // For local movies/shows that were scanned before posterUrl was stored, resolve TMDB poster_path once and cache it
      if (!resolvedPosterUrl) {
        const data = db.getData();
        const titleLower = activity.title.trim().toLowerCase();
        const matchedMovie =
          activity.mediaType !== 'tv'
            ? data.movies.find(
                (m) =>
                  (activity.itemId && m.id === activity.itemId) ||
                  (activity.tmdbId && m.tmdbId === activity.tmdbId) ||
                  m.title.trim().toLowerCase() === titleLower
              )
            : undefined;
        const matchedShow =
          !matchedMovie && activity.mediaType !== 'movie'
            ? data.shows.find(
                (s) =>
                  (activity.itemId && s.id === activity.itemId) ||
                  (activity.tmdbId && s.tmdbId === activity.tmdbId) ||
                  s.title.trim().toLowerCase() === titleLower
              )
            : undefined;

        const existingUrl = matchedMovie?.posterUrl || matchedShow?.posterUrl;
        if (isPublicOrTmdbPoster(existingUrl)) {
          resolvedPosterUrl = existingUrl;
        } else {
          const targetTmdbId = activity.tmdbId ?? matchedMovie?.tmdbId ?? matchedShow?.tmdbId;
          const targetType: MediaType =
            activity.mediaType ?? (matchedShow ? 'tv' : 'movie');
          const apiKey = data.settings.tmdbApiKey.trim();

          if (targetTmdbId && apiKey) {
            try {
              const details = await fetchTmdbDetails(
                apiKey,
                targetTmdbId,
                targetType,
                data.settings.tmdbLanguage
              );
              if (seq !== discordActivitySeq) return;
              if (details?.posterUrl && isPublicOrTmdbPoster(details.posterUrl)) {
                resolvedPosterUrl = details.posterUrl;
                if (matchedMovie || matchedShow) {
                  db.mutate((d) => {
                    if (matchedMovie) {
                      const m = d.movies.find((item) => item.id === matchedMovie.id);
                      if (m) m.posterUrl = resolvedPosterUrl;
                    } else if (matchedShow) {
                      const s = d.shows.find((item) => item.id === matchedShow.id);
                      if (s) s.posterUrl = resolvedPosterUrl;
                    }
                  }, false);
                }
              }
            } catch {
              // ignore TMDB lookup failure for RPC poster
            }
          }
        }
      }

      if (seq !== discordActivitySeq) return;

      discordRpc?.setActivity({
        title: activity.title,
        subtitle: activity.subtitle,
        sourceLabel: activity.sourceLabel,
        posterUrl: resolvedPosterUrl,
        startedAt: activity.startedAt,
        paused: activity.paused,
      });
    }
  );

  ipcMain.handle('discord:getStatus', async () => {
    if (!discordRpc) {
      return {
        enabled: false,
        connected: false,
        socketPath: null,
        usingPlaceholderClientId: true,
        lastError: null,
        lastCheckedAt: Date.now(),
      };
    }
    if (db.getData().settings.discordRpcEnabled && !discordRpc.getStatus().connected) {
      await discordRpc.ensureConnected();
    }
    return discordRpc.getStatus();
  });

  ipcMain.handle('anilist:verifyToken', async (_ev, token: string) => {
    return verifyAniListToken(token);
  });

  ipcMain.handle('streaming:userAgent', () => getStreamingUserAgent());

  ipcMain.handle(
    'tmdb:fixMatch',
    async (
      _ev,
      params: { mediaType: MediaType; itemId: string; tmdbId: number }
    ) => {
      const updated = await scanner.rematchItem(
        params.mediaType,
        params.itemId,
        params.tmdbId
      );
      sendToRenderer('library:updated', updated);
      return updated;
    }
  );

  ipcMain.handle('cache:clear', () => {
    const clearedBytes = imageCache.clearAll();
    const updated = db.mutate((data) => {
      for (const m of data.movies) {
        m.posterPath = undefined;
        m.backdropPath = undefined;
      }
      for (const s of data.shows) {
        s.posterPath = undefined;
        s.backdropPath = undefined;
        for (const ep of s.episodes) {
          ep.stillPath = undefined;
        }
      }
    }, true);
    sendToRenderer('library:updated', updated);
    return { clearedBytes };
  });

  ipcMain.handle('streaming:clearData', async () => {
    await clearStreamingSessionData();
    const updated = db.mutate((data) => {
      data.providerLinks = {};
      data.aniworldCache = {};
    }, true);
    sendToRenderer('library:updated', updated);
    return { ok: true };
  });

  ipcMain.handle('system:revealFile', (_ev, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('updater:getVersion', () => app.getVersion());

  ipcMain.handle('check-for-updates', () => appUpdater.checkForUpdates(true));

  ipcMain.handle('download-update', () => appUpdater.downloadUpdate());

  ipcMain.handle('install-update', () => {
    appUpdater.installUpdate();
  });

  ipcMain.handle('updater:getReleaseNotes', (_ev, version: string) =>
    appUpdater.fetchReleaseNotesForVersion(version)
  );
}

app.setName('MediaDuck');
app.userAgentFallback = getStreamingUserAgent();
console.time('[Startup]');

app.whenReady().then(() => {
  console.timeLog('[Startup]', 'app.whenReady');

  const userDataDir = app.getPath('userData');
  db = new LocalDatabase(userDataDir);
  imageCache = new ImageCacheService(userDataDir);
  localStreamServer = new LocalStreamServer();
  discordRpc = new DiscordRpcService();
  scanner = new LibraryScanner(db, imageCache, (ev) => {
    sendToRenderer('scan:progress', ev);
  });
  mpvPlayer = new MpvPlayerService(
    db,
    (ev) => sendToRenderer('playback:status', ev),
    () => sendToRenderer('library:updated', db.getData())
  );
  appUpdater = new AppUpdaterService({
    onUpdateAvailable: (info) => sendToRenderer('update-available', info),
    onUpdateNotAvailable: (info) => sendToRenderer('update-not-available', info),
    onDownloadProgress: (progress) => sendToRenderer('download-progress', progress),
    onUpdateDownloaded: (info) => sendToRenderer('update-downloaded', info),
    onUpdateError: (event) => sendToRenderer('update-error', event),
  });

  protocol.handle('mediaduck-img', (request) => {
    const filePath = imageCache.resolveProtocolPath(request.url);
    if (!filePath || !fs.existsSync(filePath)) {
      return new Response('Not Found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });

  registerIpcHandlers();
  createWindow();
  console.timeLog('[Startup]', 'window-created');

  // Run Widevine CDM check, streaming session/adblocker (disk-cached), and Discord RPC asynchronously in the background
  const startBackgroundInit = () => {
    const settings = db.getData().settings;
    setupStreamingSession(userDataDir, settings.adblockEnabled !== false, {
      deferAdblockerMs: 600,
    });
    void initWidevineComponents();
    discordRpc.configure(Boolean(settings.discordRpcEnabled), settings.discordClientId);
    appUpdater.scheduleStartupCheck(5000);
    console.timeLog('[Startup]', 'background-init');
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    let backgroundStarted = false;
    const runOnce = () => {
      if (backgroundStarted) return;
      backgroundStarted = true;
      if (deferredStartupTimer) {
        clearTimeout(deferredStartupTimer);
        deferredStartupTimer = null;
      }
      setImmediate(startBackgroundInit);
    };
    mainWindow.once('ready-to-show', runOnce);
    // Fallback in case window is launched hidden or delayed
    deferredStartupTimer = setTimeout(runOnce, 1500);
  } else {
    deferredStartupTimer = setTimeout(startBackgroundInit, 400);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  if (deferredStartupTimer) {
    clearTimeout(deferredStartupTimer);
    deferredStartupTimer = null;
  }
  db?.flush();
  appUpdater?.dispose();
  localStreamServer?.stop();
  discordRpc?.clearAndDisconnect();
  void flushStreamingCookies();
  void mpvPlayer?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
