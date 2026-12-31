import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import type {
  AppSettings,
  AppUpdateInfo,
  EpisodeItem,
  LibraryDatabase,
  MediaType,
  MovieItem,
  PlaybackStatusEvent,
  SavedStreamItem,
  ScanProgressEvent,
  StreamSourceId,
  StreamTitleDetails,
  TvShowItem,
  UpdateDownloadProgress,
  WatchlistItem,
} from './types/media';
import {
  type ContinueWatchingItem,
  extractErrorMessage,
  getNextEpisode,
  isElectronBridgeAvailable,
  mediaDuckApi,
} from './services/api';
import {
  type ActiveLocalPlayback,
  LocalVideoPlayer,
} from './components/LocalVideoPlayer';
import { MediaCard } from './components/MediaCard';
import { SavedStreamCard } from './components/SavedStreamCard';
import { type NavTab, Sidebar, TopBar } from './components/Sidebar';
import { StreamDetailView } from './components/StreamDetailView';
import { ToastContainer, type ToastMessage } from './components/ToastContainer';
import { UpdateModal, type UpdatePopupStage } from './components/UpdateModal';
import {
  type ActiveStreamSession,
  WebviewPlayer,
} from './components/WebviewPlayer';
import { useSpatialNavigation } from './hooks/useSpatialNavigation';
import { DetailView } from './pages/DetailView';
import { HomePage } from './pages/HomePage';
import { MoviesPage } from './pages/MoviesPage';
import { SettingsPage } from './pages/SettingsPage';
import { StreamPage } from './pages/StreamPage';
import { TvShowsPage } from './pages/TvShowsPage';

type RouteView =
  | { kind: 'tab'; tab: NavTab }
  | { kind: 'detail'; mediaType: MediaType; itemId: string }
  | { kind: 'stream-detail'; mediaType: MediaType; tmdbId: number };

const INITIAL_SCAN: ScanProgressEvent = {
  scanning: false,
  phase: 'idle',
  current: 0,
  total: 0,
  message: '',
};

const INITIAL_PLAYBACK: PlaybackStatusEvent = {
  active: false,
  positionSeconds: 0,
  durationSeconds: 0,
};

const LAST_SEEN_VERSION_KEY = 'mediaduck:lastSeenVersion';
const PENDING_RELEASE_NOTES_KEY = 'mediaduck:pendingReleaseNotes';
const RELEASE_NOTES_CACHE_PREFIX = 'mediaduck:releaseNotes:';

function normalizeVersionStr(v: string): string {
  return v.trim().replace(/^v/i, '');
}

function readCachedReleaseNotes(version: string): AppUpdateInfo | null {
  try {
    const clean = normalizeVersionStr(version);
    const raw = localStorage.getItem(`${RELEASE_NOTES_CACHE_PREFIX}${clean}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppUpdateInfo;
    if (parsed && typeof parsed.version === 'string') return parsed;
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedReleaseNotes(info: AppUpdateInfo): void {
  try {
    const clean = normalizeVersionStr(info.version);
    localStorage.setItem(`${RELEASE_NOTES_CACHE_PREFIX}${clean}`, JSON.stringify(info));
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const [db, setDb] = useState<LibraryDatabase | null>(null);
  const [history, setHistory] = useState<RouteView[]>([{ kind: 'tab', tab: 'home' }]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [scanProgress, setScanProgress] = useState<ScanProgressEvent>(INITIAL_SCAN);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatusEvent>(INITIAL_PLAYBACK);
  const [activeLocalPlayer, setActiveLocalPlayer] = useState<ActiveLocalPlayback | null>(null);
  const [activeStreamSession, setActiveStreamSession] = useState<ActiveStreamSession | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [appVersion, setAppVersion] = useState<string>('');
  const [updateStage, setUpdateStage] = useState<
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'up-to-date'
    | 'dev-mode'
    | 'error'
  >('idle');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updatePopupVisible, setUpdatePopupVisible] = useState(false);
  const [whatsNewInfo, setWhatsNewInfo] = useState<AppUpdateInfo | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const toastTimersRef = useRef<Set<number>>(new Set());

  const currentView = history[historyIdx] ?? { kind: 'tab', tab: 'home' };

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const t of timers) {
        window.clearTimeout(t);
      }
      timers.clear();
    };
  }, []);

  const pushToast = useCallback((tone: ToastMessage['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
    toastTimersRef.current.add(timer);
  }, []);

  const navigate = useCallback(
    (next: RouteView) => {
      setSearchQuery('');
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const last = sliced[sliced.length - 1];
        if (
          last &&
          last.kind === next.kind &&
          ((last.kind === 'tab' && next.kind === 'tab' && last.tab === next.tab) ||
            (last.kind === 'detail' &&
              next.kind === 'detail' &&
              last.itemId === next.itemId &&
              last.mediaType === next.mediaType) ||
            (last.kind === 'stream-detail' &&
              next.kind === 'stream-detail' &&
              last.tmdbId === next.tmdbId &&
              last.mediaType === next.mediaType))
        ) {
          return sliced;
        }
        const updated = [...sliced, next];
        setHistoryIdx(updated.length - 1);
        return updated;
      });
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [historyIdx]
  );

  const goBack = useCallback(() => {
    if (activeStreamSession) {
      setActiveStreamSession(null);
      return;
    }
    if (activeLocalPlayer && !activeLocalPlayer.minimized) {
      setActiveLocalPlayer((prev) => (prev ? { ...prev, minimized: true } : null));
      return;
    }
    if (searchQuery) {
      setSearchQuery('');
      return;
    }
    setHistoryIdx((idx) => (idx > 0 ? idx - 1 : idx));
  }, [activeLocalPlayer, activeStreamSession, searchQuery]);

  const goForward = useCallback(() => {
    setHistoryIdx((idx) => (idx < history.length - 1 ? idx + 1 : idx));
  }, [history.length]);

  // Load initial library & subscribe to IPC events
  useEffect(() => {
    if (!isElectronBridgeAvailable) {
      pushToast(
        'error',
        'Desktop IPC bridge failed to load (window.mediaDuck is undefined). Folder picking and playback are disabled.'
      );
    }
    void mediaDuckApi
      .getLibrary()
      .then(setDb)
      .catch((err) => {
        pushToast('error', extractErrorMessage(err, 'Failed to load local library.'));
      });

    const unsubScan = mediaDuckApi.onScanProgress((ev) => {
      setScanProgress(ev);
      if (!ev.scanning && ev.phase === 'done' && ev.message) {
        pushToast('success', ev.message);
      } else if (ev.phase === 'error' && ev.message) {
        pushToast('error', ev.message);
      }
    });

    const unsubPlayback = mediaDuckApi.onPlaybackStatus((ev) => {
      setPlaybackStatus(ev);
      if (ev.error) {
        pushToast('error', ev.error);
      }
    });

    const unsubLib = mediaDuckApi.onLibraryUpdated((nextDb) => {
      setDb(nextDb);
    });

    const unsubNav = mediaDuckApi.onAppNavigation((dir) => {
      if (dir === 'back') goBack();
      else goForward();
    });

    return () => {
      unsubScan();
      unsubPlayback();
      unsubLib();
      unsubNav();
    };
  }, [goBack, goForward, pushToast]);

  // App version, "What's New" post-update check, and electron-updater IPC events
  useEffect(() => {
    let cancelled = false;

    void mediaDuckApi
      .getAppVersion()
      .then(async (rawVersion) => {
        if (cancelled) return;
        const current = normalizeVersionStr(rawVersion || '');
        if (!current || current === '0.0.0') return;
        setAppVersion(current);

        let lastSeen: string | null = null;
        try {
          lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
        } catch {
          return;
        }

        if (!lastSeen) {
          try {
            localStorage.setItem(LAST_SEEN_VERSION_KEY, current);
          } catch {
            // ignore storage errors
          }
          return;
        }

        if (normalizeVersionStr(lastSeen) !== current) {
          // Record immediately so What's New only displays once for this version
          try {
            localStorage.setItem(LAST_SEEN_VERSION_KEY, current);
          } catch {
            // ignore storage errors
          }

          let notesInfo: AppUpdateInfo | null = null;
          try {
            const pendingRaw = localStorage.getItem(PENDING_RELEASE_NOTES_KEY);
            if (pendingRaw) {
              const parsed = JSON.parse(pendingRaw) as AppUpdateInfo;
              if (parsed && normalizeVersionStr(parsed.version) === current) {
                notesInfo = parsed;
              }
              localStorage.removeItem(PENDING_RELEASE_NOTES_KEY);
            }
          } catch {
            // ignore storage errors
          }

          if (!notesInfo) {
            notesInfo = readCachedReleaseNotes(current);
          }

          if (!notesInfo) {
            notesInfo = await mediaDuckApi
              .getReleaseNotesForVersion(current)
              .catch(() => null);
          }

          if (cancelled) return;

          const resolved: AppUpdateInfo = notesInfo ?? {
            version: current,
            releaseNotes: '',
          };
          if (resolved.releaseNotes) {
            writeCachedReleaseNotes(resolved);
          }
          setWhatsNewInfo(resolved);
        }
      })
      .catch(() => {});

    const unsubAvailable = mediaDuckApi.onUpdateAvailable((info) => {
      setUpdateInfo(info);
      setUpdateStage('available');
      setUpdateError(null);
      setUpdatePopupVisible(true);
    });

    const unsubNotAvailable = mediaDuckApi.onUpdateNotAvailable(({ manual }) => {
      if (manual) {
        setUpdateStage('up-to-date');
        setUpdateError(null);
      }
    });

    const unsubProgress = mediaDuckApi.onDownloadProgress((progress) => {
      setUpdateStage('downloading');
      setDownloadProgress(progress);
    });

    const unsubDownloaded = mediaDuckApi.onUpdateDownloaded((info) => {
      setUpdateInfo(info);
      setUpdateStage('downloaded');
      setDownloadProgress({ percent: 100 });
      setUpdateError(null);
      setUpdatePopupVisible(true);
      try {
        localStorage.setItem(PENDING_RELEASE_NOTES_KEY, JSON.stringify(info));
      } catch {
        // ignore storage errors
      }
      if (info.releaseNotes) {
        writeCachedReleaseNotes(info);
      }
    });

    const unsubError = mediaDuckApi.onUpdateError(({ message, manual }) => {
      if (!manual) return;
      setUpdateStage('error');
      setUpdateError(message);
      pushToast('error', `Update check failed: ${message}`);
    });

    return () => {
      cancelled = true;
      unsubAvailable();
      unsubNotAvailable();
      unsubProgress();
      unsubDownloaded();
      unsubError();
    };
  }, [pushToast]);

  const handleCheckForUpdates = useCallback(async () => {
    setUpdateStage('checking');
    setUpdateError(null);
    try {
      const result = await mediaDuckApi.checkForUpdates();
      if (result.currentVersion) {
        setAppVersion(normalizeVersionStr(result.currentVersion));
      }
      if (result.status === 'dev-mode') {
        setUpdateStage('dev-mode');
        pushToast(
          'info',
          `Auto-updates are only available in packaged builds (v${result.currentVersion}).`
        );
      } else if (result.status === 'available' && result.update) {
        setUpdateInfo(result.update);
        setUpdateStage((prev) => (prev === 'downloaded' ? 'downloaded' : 'available'));
        setUpdatePopupVisible(true);
      } else if (result.status === 'up-to-date') {
        setUpdateStage('up-to-date');
        pushToast('success', `MediaDuck v${result.currentVersion} is up to date.`);
      } else if (result.status === 'error') {
        const msg = result.error || 'Could not check for updates.';
        setUpdateStage('error');
        setUpdateError(msg);
      }
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not check for updates.');
      setUpdateStage('error');
      setUpdateError(msg);
      pushToast('error', msg);
    }
  }, [pushToast]);

  const handleDownloadUpdate = useCallback(async () => {
    setUpdateStage('downloading');
    setDownloadProgress({ percent: 0 });
    setUpdateError(null);
    setUpdatePopupVisible(true);
    try {
      const res = await mediaDuckApi.downloadUpdate();
      if (!res.ok) {
        const msg = res.error || 'Failed to download update.';
        setUpdateStage('error');
        setUpdateError(msg);
        pushToast('error', msg);
      }
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to download update.');
      setUpdateStage('error');
      setUpdateError(msg);
      pushToast('error', msg);
    }
  }, [pushToast]);

  const handleInstallUpdate = useCallback(() => {
    if (updateInfo) {
      try {
        localStorage.setItem(PENDING_RELEASE_NOTES_KEY, JSON.stringify(updateInfo));
      } catch {
        // ignore storage errors
      }
    }
    void mediaDuckApi.installUpdate();
  }, [updateInfo]);

  const handleOpenWhatsNew = useCallback(async () => {
    const version = appVersion || normalizeVersionStr(await mediaDuckApi.getAppVersion());
    if (!version || version === '0.0.0') return;
    const cached = readCachedReleaseNotes(version);
    if (cached && cached.releaseNotes) {
      setWhatsNewInfo(cached);
      return;
    }
    const fetched = await mediaDuckApi
      .getReleaseNotesForVersion(version)
      .catch(() => null);
    const resolved: AppUpdateInfo = fetched ?? { version, releaseNotes: '' };
    if (resolved.releaseNotes) {
      writeCachedReleaseNotes(resolved);
    }
    setWhatsNewInfo(resolved);
  }, [appVersion]);

  // Mouse Back/Forward buttons (button 3 & 4) + Alt+Left/Right + Escape
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        goForward();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeLocalPlayer && !activeLocalPlayer.minimized) {
        return; // LocalVideoPlayer owns keyboard shortcuts while full-screen
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        goForward();
      } else if (
        e.key === 'Escape' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        if (
          activeStreamSession ||
          searchQuery ||
          currentView.kind === 'detail' ||
          currentView.kind === 'stream-detail'
        ) {
          goBack();
        }
      }
    };

    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    goBack,
    goForward,
    searchQuery,
    currentView.kind,
    activeLocalPlayer,
    activeStreamSession,
  ]);

  const handleScanLibrary = useCallback(
    async (forceMetadataRefresh = false) => {
      if (!db || db.settings.folders.length === 0) {
        pushToast('info', 'Add at least one Movies or TV Shows folder in Settings first.');
        navigate({ kind: 'tab', tab: 'settings' });
        return;
      }
      try {
        const updated = await mediaDuckApi.scanLibrary({ forceMetadataRefresh });
        setDb(updated);
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Scan failed.'));
      }
    },
    [db, navigate, pushToast]
  );

  // Native In-App Cine-Style Local Video Player handlers
  const handlePlayMovie = useCallback((movie: MovieItem, startSeconds?: number) => {
    setActiveStreamSession(null);
    const resume =
      startSeconds !== undefined
        ? startSeconds
        : !movie.progress.watched && movie.progress.positionSeconds > 5
        ? movie.progress.positionSeconds
        : 0;

    setActiveLocalPlayer({
      mediaType: 'movie',
      itemId: movie.id,
      tmdbId: movie.tmdbId,
      title: movie.title,
      subtitle: movie.year ? String(movie.year) : undefined,
      filePath: movie.filePath,
      posterPath: movie.posterPath,
      posterUrl: movie.posterUrl,
      backdropPath: movie.backdropPath,
      startSeconds: resume,
      durationSeconds: movie.progress.durationSeconds || movie.technical?.durationSeconds || 0,
      minimized: false,
    });
  }, []);

  const handlePlayEpisode = useCallback(
    (show: TvShowItem, episode: EpisodeItem, startSeconds?: number) => {
      setActiveStreamSession(null);
      const resume =
        startSeconds !== undefined
          ? startSeconds
          : !episode.progress.watched && episode.progress.positionSeconds > 5
          ? episode.progress.positionSeconds
          : 0;

      const idx = show.episodes.findIndex((e) => e.id === episode.id);
      const nextEp = idx >= 0 && idx + 1 < show.episodes.length ? show.episodes[idx + 1] : undefined;
      const code = `S${String(episode.seasonNumber).padStart(2, '0')}E${String(
        episode.episodeNumber
      ).padStart(2, '0')}`;

      setActiveLocalPlayer({
        mediaType: 'episode',
        itemId: episode.id,
        showId: show.id,
        tmdbId: show.tmdbId,
        title: show.title,
        subtitle: `${code} · ${episode.title}`,
        filePath: episode.filePath,
        posterPath: show.posterPath,
        posterUrl: show.posterUrl,
        backdropPath: episode.stillPath || show.backdropPath,
        startSeconds: resume,
        durationSeconds:
          episode.progress.durationSeconds || episode.technical?.durationSeconds || 0,
        minimized: false,
        nextEpisode: nextEp ? { show, episode: nextEp } : undefined,
      });
    },
    []
  );

  const handleQuickPlayShow = useCallback(
    (show: TvShowItem) => {
      const next = getNextEpisode(show);
      if (!next) {
        pushToast('info', 'No playable episodes found for this show.');
        return;
      }
      handlePlayEpisode(show, next);
    },
    [handlePlayEpisode, pushToast]
  );

  const handlePlayContinueItem = useCallback(
    (item: ContinueWatchingItem) => {
      if (item.kind === 'stream' && item.streamRecord) {
        const rec = item.streamRecord;
        setActiveLocalPlayer(null);
        setActiveStreamSession({
          title: rec.title,
          originalTitle: rec.originalTitle,
          mediaType: rec.mediaType,
          tmdbId: rec.tmdbId,
          seasonNumber: rec.seasonNumber,
          episodeNumber: rec.episodeNumber,
          absoluteEpisodeNumber: rec.absoluteEpisodeNumber,
          episodeTitle: rec.episodeTitle,
          posterUrl: rec.posterUrl,
          source: rec.source,
          hasLocal: false,
          hasNetflix: rec.source === 'netflix',
          hasCrunchyroll: rec.source === 'crunchyroll',
          hasPrime: rec.source === 'prime',
          hasAniWorld: rec.source === 'aniworld',
        });
        void mediaDuckApi
          .recordStreamPlayback({
            tmdbId: rec.tmdbId,
            mediaType: rec.mediaType,
            title: rec.title,
            originalTitle: rec.originalTitle,
            englishTitle: rec.englishTitle,
            year: rec.year,
            genres: rec.genres,
            genreIds: rec.genreIds,
            originalLanguage: rec.originalLanguage,
            originCountries: rec.originCountries,
            posterUrl: rec.posterUrl,
            backdropUrl: rec.backdropUrl,
            source: rec.source,
            seasonNumber: rec.seasonNumber,
            episodeNumber: rec.episodeNumber,
            absoluteEpisodeNumber: rec.absoluteEpisodeNumber,
            episodeTitle: rec.episodeTitle,
          })
          .then(setDb)
          .catch(() => {});
        return;
      }
      if (item.mediaType === 'movie' && item.movie) {
        handlePlayMovie(item.movie);
      } else if (item.mediaType === 'episode' && item.show && item.episode) {
        handlePlayEpisode(item.show, item.episode);
      }
    },
    [handlePlayEpisode, handlePlayMovie]
  );

  const handleRemoveContinueItem = useCallback(
    async (item: ContinueWatchingItem) => {
      try {
        const updated = await mediaDuckApi.removeContinueWatching({
          kind: item.kind,
          itemId: item.itemId,
          showId: item.showId,
        });
        setDb(updated);
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Failed to remove item.'));
      }
    },
    [pushToast]
  );

  const handleToggleStreamWatched = useCallback(
    async (params: {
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
    }) => {
      try {
        const updated = await mediaDuckApi.toggleStreamWatched(params);
        setDb(updated);
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Failed to update watched status.'));
      }
    },
    [pushToast]
  );

  const handleOpenInExternalMpv = useCallback(
    async (currentSeconds: number) => {
      if (!activeLocalPlayer) return;
      const target = activeLocalPlayer;
      setActiveLocalPlayer(null);
      const res = await mediaDuckApi.playMedia({
        mediaType: target.mediaType,
        itemId: target.itemId,
        showId: target.showId,
        startSeconds: Math.floor(currentSeconds),
      });
      if (!res.ok && res.error) {
        pushToast('error', res.error);
      }
    },
    [activeLocalPlayer, pushToast]
  );

  // Embedded <webview> streaming launcher
  const handleLaunchStream = useCallback(
    (params: {
      details: StreamTitleDetails;
      source: Exclude<StreamSourceId, 'local'>;
      seasonNumber?: number;
      episodeNumber?: number;
      absoluteEpisodeNumber?: number;
      episodeTitle?: string;
      browseOnly?: boolean;
      hasLocal: boolean;
    }) => {
      // Stop local mini-player when launching a streaming provider
      setActiveLocalPlayer(null);
      setActiveStreamSession({
        title: params.details.title,
        originalTitle: params.details.originalTitle,
        mediaType: params.details.mediaType,
        tmdbId: params.details.tmdbId,
        seasonNumber: params.seasonNumber,
        episodeNumber: params.episodeNumber,
        absoluteEpisodeNumber: params.absoluteEpisodeNumber,
        episodeTitle: params.episodeTitle,
        browseOnly: params.browseOnly,
        posterUrl: params.details.posterUrl,
        source: params.source,
        hasLocal: params.hasLocal,
        hasNetflix: params.details.watchProviders.hasNetflix,
        hasCrunchyroll: params.details.watchProviders.hasCrunchyroll,
        hasPrime: params.details.watchProviders.hasPrime,
        hasAniWorld: params.details.aniWorldAvailable,
        aniWorldSeriesUrl: params.details.aniWorldSeriesUrl,
      });

      // Record Continue Watching history, mark watched, and trigger AniList auto-sync (when not browseOnly)
      if (!params.browseOnly) {
        void mediaDuckApi
          .recordStreamPlayback({
            tmdbId: params.details.tmdbId,
            mediaType: params.details.mediaType,
            title: params.details.title,
            originalTitle: params.details.originalTitle,
            englishTitle: params.details.englishTitle,
            year: params.details.year,
            genres: params.details.genres,
            genreIds: params.details.genreIds,
            originalLanguage: params.details.originalLanguage,
            originCountries: params.details.originCountries,
            posterUrl: params.details.posterUrl,
            backdropUrl: params.details.backdropUrl,
            source: params.source,
            seasonNumber: params.seasonNumber,
            episodeNumber: params.episodeNumber,
            absoluteEpisodeNumber: params.absoluteEpisodeNumber,
            episodeTitle: params.episodeTitle,
          })
          .then(setDb)
          .catch(() => {});
      }
    },
    []
  );

  const handleSwitchStreamToLocal = useCallback(() => {
    if (!db || !activeStreamSession) return;
    const s = activeStreamSession;
    setActiveStreamSession(null);

    if (s.mediaType === 'movie') {
      const movie = db.movies.find(
        (m) => m.tmdbId === s.tmdbId || m.title.toLowerCase() === s.title.toLowerCase()
      );
      if (movie) {
        handlePlayMovie(movie);
        return;
      }
    } else {
      const show = db.shows.find(
        (sh) => sh.tmdbId === s.tmdbId || sh.title.toLowerCase() === s.title.toLowerCase()
      );
      if (show && show.episodes.length > 0) {
        const ep =
          show.episodes.find(
            (e) =>
              e.seasonNumber === s.seasonNumber && e.episodeNumber === s.episodeNumber
          ) ??
          getNextEpisode(show) ??
          show.episodes[0];
        handlePlayEpisode(show, ep);
        return;
      }
    }
    pushToast('info', 'No matching local video file found for this episode.');
  }, [activeStreamSession, db, handlePlayEpisode, handlePlayMovie, pushToast]);

  const handleSaveSettings = useCallback(async (next: AppSettings) => {
    const saved = await mediaDuckApi.saveSettings(next);
    setDb((prev) => (prev ? { ...prev, settings: saved } : prev));
  }, []);

  const handleAddFolder = useCallback(async (folderPath: string, type: MediaType) => {
    const saved = await mediaDuckApi.addFolder(folderPath, type);
    setDb((prev) => (prev ? { ...prev, settings: saved } : prev));
  }, []);

  const handleRemoveFolder = useCallback(async (folderId: string) => {
    const saved = await mediaDuckApi.removeFolder(folderId);
    const fresh = await mediaDuckApi.getLibrary();
    setDb({ ...fresh, settings: saved });
  }, []);

  const handleToggleWatched = useCallback(
    async (params: {
      mediaType: 'movie' | 'episode' | 'show';
      itemId: string;
      showId?: string;
      watched: boolean;
    }) => {
      try {
        const updated = await mediaDuckApi.toggleWatched(params);
        setDb(updated);
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Failed to update watched state.'));
      }
    },
    [pushToast]
  );

  const handleToggleSaveStream = useCallback(
    async (item: Omit<SavedStreamItem, 'id' | 'addedAt'>) => {
      if (!db) return;
      const alreadySaved = (db.savedStreams ?? []).some(
        (s) => s.tmdbId === item.tmdbId && s.mediaType === item.mediaType
      );
      try {
        if (alreadySaved) {
          const updated = await mediaDuckApi.removeStreamItem({
            tmdbId: item.tmdbId,
            mediaType: item.mediaType,
          });
          setDb(updated);
          pushToast('info', `Removed “${item.title}” from your library.`);
        } else {
          const updated = await mediaDuckApi.saveStreamItem(item);
          setDb(updated);
          pushToast(
            'success',
            `Added “${item.title}” to ${item.mediaType === 'movie' ? 'Movies' : 'TV Shows'}.`
          );
        }
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Failed to update saved library.'));
      }
    },
    [db, pushToast]
  );

  const handleRemoveStreamItem = useCallback(
    async (item: SavedStreamItem) => {
      try {
        const updated = await mediaDuckApi.removeStreamItem({
          tmdbId: item.tmdbId,
          mediaType: item.mediaType,
        });
        setDb(updated);
        pushToast('info', `Removed “${item.title}” from your library.`);
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Failed to remove item from library.'));
      }
    },
    [pushToast]
  );

  const watchlist = useMemo(() => db?.watchlist ?? [], [db]);

  const handleToggleWatchlist = useCallback(
    async (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => {
      const wasInList = watchlist.some((w) => {
        if (w.mediaType !== item.mediaType) return false;
        if (item.tmdbId && w.tmdbId === item.tmdbId) return true;
        if (item.localItemId && w.localItemId === item.localItemId) return true;
        return false;
      });
      try {
        const updated = await mediaDuckApi.toggleWatchlist(item);
        setDb(updated);
        pushToast(
          wasInList ? 'info' : 'success',
          wasInList
            ? `Removed “${item.title}” from My Watchlist.`
            : `Added “${item.title}” to My Watchlist.`
        );
      } catch (err) {
        pushToast('error', extractErrorMessage(err, 'Failed to update My Watchlist.'));
      }
    },
    [watchlist, pushToast]
  );

  const handleSelectWatchlistItem = useCallback(
    (wl: WatchlistItem) => {
      if (db) {
        if (wl.mediaType === 'movie') {
          const localMovie = db.movies.find(
            (m) =>
              (wl.localItemId && m.id === wl.localItemId) ||
              (wl.tmdbId && m.tmdbId === wl.tmdbId)
          );
          if (localMovie) {
            navigate({ kind: 'detail', mediaType: 'movie', itemId: localMovie.id });
            return;
          }
        } else {
          const localShow = db.shows.find(
            (s) =>
              (wl.localItemId && s.id === wl.localItemId) ||
              (wl.tmdbId && s.tmdbId === wl.tmdbId)
          );
          if (localShow) {
            navigate({ kind: 'detail', mediaType: 'tv', itemId: localShow.id });
            return;
          }
        }
      }
      if (wl.tmdbId) {
        navigate({ kind: 'stream-detail', mediaType: wl.mediaType, tmdbId: wl.tmdbId });
      }
    },
    [db, navigate]
  );

  const savedStreams = useMemo(() => db?.savedStreams ?? [], [db]);
  const savedStreamMovies = useMemo(
    () => savedStreams.filter((s) => s.mediaType === 'movie'),
    [savedStreams]
  );
  const savedStreamShows = useMemo(
    () => savedStreams.filter((s) => s.mediaType === 'tv'),
    [savedStreams]
  );

  // Global live search filtering (local library + saved streaming items)
  const searchResults = useMemo(() => {
    if (!db || !searchQuery.trim()) return { local: [], saved: [] as SavedStreamItem[] };
    const q = searchQuery.trim().toLowerCase();
    const matchedMovies = db.movies.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.originalTitle ?? '').toLowerCase().includes(q) ||
        m.genres.some((g) => g.toLowerCase().includes(q)) ||
        m.cast.some((c) => c.name.toLowerCase().includes(q)) ||
        String(m.year ?? '').includes(q)
    );
    const matchedShows = db.shows.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.originalTitle ?? '').toLowerCase().includes(q) ||
        s.genres.some((g) => g.toLowerCase().includes(q)) ||
        s.cast.some((c) => c.name.toLowerCase().includes(q)) ||
        String(s.year ?? '').includes(q)
    );
    const matchedSaved = savedStreams.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.originalTitle ?? '').toLowerCase().includes(q) ||
        (s.genres ?? []).some((g) => g.toLowerCase().includes(q)) ||
        String(s.year ?? '').includes(q)
    );
    return {
      local: [...matchedMovies, ...matchedShows],
      saved: matchedSaved,
    };
  }, [db, savedStreams, searchQuery]);

  const activeDetailItem = useMemo(() => {
    if (!db || currentView.kind !== 'detail') return null;
    if (currentView.mediaType === 'movie') {
      return db.movies.find((m) => m.id === currentView.itemId) ?? null;
    }
    return db.shows.find((s) => s.id === currentView.itemId) ?? null;
  }, [db, currentView]);

  const activeSidebarTab: NavTab =
    currentView.kind === 'tab'
      ? currentView.tab
      : currentView.kind === 'stream-detail'
      ? 'stream'
      : currentView.mediaType === 'movie'
      ? 'movies'
      : 'shows';

  const prevThemeRef = useRef<string | null>(null);

  // Sync persisted theme, reduceMotion, and density to <html data-theme="..."> & localStorage
  useEffect(() => {
    const theme = db?.settings.theme ?? 'cinema-gold';
    const reduceMotion = Boolean(db?.settings.reduceMotion);
    const density = db?.settings.uiDensity ?? 'comfortable';
    const root = document.documentElement;

    const isThemeSwitch = prevThemeRef.current !== null && prevThemeRef.current !== theme;
    prevThemeRef.current = theme;

    let timer: number | null = null;
    if (isThemeSwitch && !reduceMotion) {
      root.classList.add('theme-transitioning');
      timer = window.setTimeout(() => {
        root.classList.remove('theme-transitioning');
      }, 320);
    }

    root.setAttribute('data-theme', theme);
    root.classList.toggle('dark', theme !== 'light');
    if (reduceMotion) {
      root.setAttribute('data-reduce-motion', 'true');
    } else {
      root.removeAttribute('data-reduce-motion');
    }
    root.setAttribute('data-density', density);

    try {
      localStorage.setItem('mediaduck:theme', theme);
      localStorage.setItem('mediaduck:reduceMotion', String(reduceMotion));
      localStorage.setItem('mediaduck:uiDensity', density);
    } catch {
      // ignore storage errors
    }

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        root.classList.remove('theme-transitioning');
      }
    };
  }, [db?.settings.theme, db?.settings.reduceMotion, db?.settings.uiDensity]);

  const isPlayerOverlayActive =
    Boolean(activeStreamSession) || Boolean(activeLocalPlayer && !activeLocalPlayer.minimized);

  // Keyboard (Arrow / Enter / Escape) + HTML5 Gamepad spatial navigation (auto-paused in players & inputs)
  useSpatialNavigation({
    disabled: isPlayerOverlayActive || !db,
    reduceMotion: Boolean(db?.settings.reduceMotion),
    onBack: goBack,
  });

  // Stable refs so progress ticks / DB saves NEVER re-trigger Discord RPC or reset startTimestamp
  const dbRef = useRef<LibraryDatabase | null>(db);
  dbRef.current = db;
  const playbackPosRef = useRef<number>(playbackStatus.positionSeconds);
  playbackPosRef.current = playbackStatus.positionSeconds;

  const [localRpcControl, setLocalRpcControl] = useState<{
    itemKey: string;
    paused: boolean;
    positionSeconds: number;
    seekVersion: number;
  } | null>(null);

  const discordPresenceRef = useRef<{
    mediaKey: string | null;
    paused: boolean;
    seekVersion: number;
    startedAtMs: number | null;
  }>({
    mediaKey: null,
    paused: false,
    seekVersion: 0,
    startedAtMs: null,
  });

  const handleLocalPlaybackStateChange = useCallback(
    (event: { reason: 'play' | 'pause' | 'seek'; paused: boolean; currentTime: number }) => {
      if (!activeLocalPlayer) return;
      const itemKey =
        activeLocalPlayer.mediaType === 'movie'
          ? `local:movie:${activeLocalPlayer.itemId}`
          : `local:ep:${activeLocalPlayer.showId ?? ''}:${activeLocalPlayer.itemId}`;
      setLocalRpcControl((prev) => {
        const sameItem = prev?.itemKey === itemKey;
        if (event.reason !== 'seek' && sameItem && prev.paused === event.paused) {
          return prev;
        }
        return {
          itemKey,
          paused: event.paused,
          positionSeconds: Math.max(0, Math.floor(event.currentTime)),
          seekVersion:
            event.reason === 'seek' ? (sameItem ? prev.seekVersion + 1 : 1) : sameItem ? prev.seekVersion : 0,
        };
      });
    },
    [activeLocalPlayer?.mediaType, activeLocalPlayer?.itemId, activeLocalPlayer?.showId]
  );

  // Update Discord Rich Presence ONLY when media starts/changes, play/pause toggles, user seeks, or playback stops
  const activeStreamKey = activeStreamSession
    ? `stream:${activeStreamSession.source}:${activeStreamSession.mediaType}:${activeStreamSession.tmdbId}:${activeStreamSession.seasonNumber ?? 0}:${activeStreamSession.episodeNumber ?? 0}`
    : null;
  const activeLocalKey = activeLocalPlayer
    ? activeLocalPlayer.mediaType === 'movie'
      ? `local:movie:${activeLocalPlayer.itemId}`
      : `local:ep:${activeLocalPlayer.showId ?? ''}:${activeLocalPlayer.itemId}`
    : null;
  const activeMpvKey =
    playbackStatus.active && playbackStatus.title
      ? `mpv:${playbackStatus.mediaType ?? 'unknown'}:${playbackStatus.itemId ?? playbackStatus.title}`
      : null;

  const activeMediaKey = activeStreamKey ?? activeLocalKey ?? activeMpvKey;
  const isLocalPaused =
    Boolean(activeLocalKey) && localRpcControl?.itemKey === activeLocalKey
      ? localRpcControl.paused
      : false;
  const localSeekVersion =
    Boolean(activeLocalKey) && localRpcControl?.itemKey === activeLocalKey
      ? localRpcControl.seekVersion
      : 0;

  useEffect(() => {
    if (!db?.settings.discordRpcEnabled) {
      if (discordPresenceRef.current.mediaKey !== null) {
        discordPresenceRef.current = {
          mediaKey: null,
          paused: false,
          seekVersion: 0,
          startedAtMs: null,
        };
        void mediaDuckApi.setDiscordActivity(null).catch(() => {});
      }
      return;
    }

    if (!activeMediaKey) {
      if (discordPresenceRef.current.mediaKey !== null) {
        discordPresenceRef.current = {
          mediaKey: null,
          paused: false,
          seekVersion: 0,
          startedAtMs: null,
        };
        void mediaDuckApi.setDiscordActivity(null).catch(() => {});
      }
      return;
    }

    const prev = discordPresenceRef.current;
    const isNewMedia = prev.mediaKey !== activeMediaKey;
    const pauseChanged = prev.paused !== isLocalPaused;
    const seekChanged = prev.seekVersion !== localSeekVersion;

    // Ignore unrelated re-renders (e.g. player minimize/restore, progress saves)
    if (!isNewMedia && !pauseChanged && !seekChanged) {
      return;
    }

    const currentDb = dbRef.current;

    if (activeStreamSession && activeMediaKey === activeStreamKey) {
      const sourceNames: Record<Exclude<StreamSourceId, 'local'>, string> = {
        netflix: 'Watching on Netflix',
        crunchyroll: 'Watching on Crunchyroll',
        prime: 'Watching on Prime Video',
        aniworld: 'Watching Anime',
      };
      const epCode =
        activeStreamSession.mediaType === 'tv' &&
        activeStreamSession.seasonNumber !== undefined &&
        activeStreamSession.episodeNumber !== undefined
          ? `S${String(activeStreamSession.seasonNumber).padStart(2, '0')} E${String(
              activeStreamSession.episodeNumber
            ).padStart(2, '0')}`
          : undefined;
      const startedAtMs = isNewMedia || !prev.startedAtMs ? Date.now() : prev.startedAtMs;
      discordPresenceRef.current = {
        mediaKey: activeMediaKey,
        paused: false,
        seekVersion: 0,
        startedAtMs,
      };
      void mediaDuckApi
        .setDiscordActivity({
          title: activeStreamSession.title,
          subtitle: epCode,
          sourceLabel: sourceNames[activeStreamSession.source],
          posterUrl: activeStreamSession.posterUrl,
          tmdbId: activeStreamSession.tmdbId,
          mediaType: activeStreamSession.mediaType,
          startedAt: startedAtMs,
          paused: false,
        })
        .catch(() => {});
      return;
    }

    if (activeLocalPlayer && activeMediaKey === activeLocalKey) {
      const isMovie = activeLocalPlayer.mediaType === 'movie';
      const localMovie = isMovie
        ? currentDb?.movies.find((m) => m.id === activeLocalPlayer.itemId)
        : undefined;
      const localShow = !isMovie
        ? currentDb?.shows.find((s) => s.id === activeLocalPlayer.showId)
        : undefined;

      const posSec =
        localRpcControl?.itemKey === activeLocalKey
          ? localRpcControl.positionSeconds
          : Math.max(0, Math.floor(activeLocalPlayer.startSeconds || 0));

      // Compute startTimestamp ONCE on new media, resume from pause, or explicit seek
      const startedAtMs = isLocalPaused
        ? null
        : Date.now() - Math.floor(posSec) * 1000;

      discordPresenceRef.current = {
        mediaKey: activeMediaKey,
        paused: isLocalPaused,
        seekVersion: localSeekVersion,
        startedAtMs,
      };

      void mediaDuckApi
        .setDiscordActivity({
          title: activeLocalPlayer.title,
          subtitle: activeLocalPlayer.subtitle,
          sourceLabel: 'Watching Locally',
          posterUrl: activeLocalPlayer.posterUrl ?? localMovie?.posterUrl ?? localShow?.posterUrl,
          tmdbId: activeLocalPlayer.tmdbId ?? localMovie?.tmdbId ?? localShow?.tmdbId,
          mediaType: isMovie ? 'movie' : 'tv',
          itemId: isMovie ? activeLocalPlayer.itemId : activeLocalPlayer.showId,
          startedAt: startedAtMs ?? undefined,
          paused: isLocalPaused,
        })
        .catch(() => {});
      return;
    }

    if (playbackStatus.active && playbackStatus.title && activeMediaKey === activeMpvKey) {
      const isMovie = playbackStatus.mediaType === 'movie';
      const mpvMovie = isMovie
        ? currentDb?.movies.find((m) => m.id === playbackStatus.itemId)
        : undefined;
      const mpvShow =
        playbackStatus.mediaType === 'episode' && playbackStatus.showId
          ? currentDb?.shows.find((s) => s.id === playbackStatus.showId)
          : undefined;
      const startedAtMs =
        isNewMedia || !prev.startedAtMs
          ? Date.now() - Math.max(0, Math.floor(playbackPosRef.current || 0)) * 1000
          : prev.startedAtMs;

      discordPresenceRef.current = {
        mediaKey: activeMediaKey,
        paused: false,
        seekVersion: 0,
        startedAtMs,
      };

      void mediaDuckApi
        .setDiscordActivity({
          title: playbackStatus.title,
          sourceLabel: 'Watching Locally (MPV)',
          posterUrl: mpvMovie?.posterUrl ?? mpvShow?.posterUrl,
          tmdbId: mpvMovie?.tmdbId ?? mpvShow?.tmdbId,
          mediaType: mpvShow ? 'tv' : mpvMovie ? 'movie' : undefined,
          itemId: mpvMovie?.id ?? mpvShow?.id,
          startedAt: startedAtMs,
          paused: false,
        })
        .catch(() => {});
    }
  }, [
    db?.settings.discordRpcEnabled,
    activeMediaKey,
    activeStreamKey,
    activeLocalKey,
    activeMpvKey,
    isLocalPaused,
    localSeekVersion,
  ]);

  if (!db) {
    return (
      <div className="md-app-shell h-screen w-screen flex items-center justify-center text-zinc-400 text-sm">
        Loading MediaDuck...
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion={db.settings.reduceMotion ? 'always' : 'user'}>
      <div
        className="md-app-shell h-screen w-screen flex overflow-hidden"
        data-player-active={isPlayerOverlayActive ? 'true' : undefined}
      >
        {/* Lightweight SVG filter for hand-drawn Sketchbook border pseudo-elements (never blurs text/posters) */}
        <svg aria-hidden="true" className="sr-only" width="0" height="0">
          <defs>
            <filter id="md-sketch-edge" x="-6%" y="-6%" width="112%" height="112%">
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.024"
                numOctaves="3"
                seed="7"
                result="noise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="noise"
                scale="2.4"
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>

        {/* Left Navigation Sidebar */}
      <Sidebar
        activeTab={activeSidebarTab}
        onSelectTab={(tab) => navigate({ kind: 'tab', tab })}
        movieCount={db.movies.length + savedStreamMovies.length}
        showCount={db.shows.length + savedStreamShows.length}
        scanProgress={scanProgress}
        onScan={() => void handleScanLibrary(false)}
        playbackStatus={playbackStatus}
        onStopPlayback={() => void mediaDuckApi.stopPlayback()}
      />

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        <TopBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          canGoBack={historyIdx > 0 || Boolean(searchQuery)}
          onGoBack={goBack}
          title={
            searchQuery
              ? `Search: “${searchQuery}”`
              : activeDetailItem
              ? activeDetailItem.title
              : currentView.kind === 'stream-detail'
              ? 'Stream Hub'
              : undefined
          }
        />

        <main
          ref={scrollContainerRef}
          className="md-main-scroll flex-1 overflow-y-auto px-6 lg:px-8 pt-6"
        >
          <AnimatePresence mode="wait">
            {searchQuery.trim() ? (
              <motion.div
                key="search-view"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="space-y-6 pb-12"
              >
                <div>
                  <h1 className="text-2xl font-bold text-white">
                    Search Results for “{searchQuery.trim()}”
                  </h1>
                  <p className="text-xs text-zinc-500 mt-1">
                    {searchResults.local.length + searchResults.saved.length} matching title
                    {searchResults.local.length + searchResults.saved.length !== 1 ? 's' : ''}
                  </p>
                </div>

                {searchResults.local.length + searchResults.saved.length === 0 ? (
                  <div className="py-20 text-center text-sm text-zinc-500">
                    Nothing matched your library. Try searching in the{' '}
                    <button
                      type="button"
                      onClick={() => navigate({ kind: 'tab', tab: 'stream' })}
                      className="text-amber-400 hover:underline cursor-pointer"
                    >
                      Stream
                    </button>{' '}
                    tab.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
                    {searchResults.local.map((item) => (
                      <MediaCard
                        key={item.id}
                        item={item}
                        onSelect={() =>
                          navigate({
                            kind: 'detail',
                            mediaType: item.type,
                            itemId: item.id,
                          })
                        }
                        onQuickPlay={() =>
                          item.type === 'movie'
                            ? handlePlayMovie(item)
                            : handleQuickPlayShow(item)
                        }
                      />
                    ))}
                    {searchResults.saved.map((item) => (
                      <SavedStreamCard
                        key={item.id}
                        item={item}
                        onSelect={() =>
                          navigate({
                            kind: 'stream-detail',
                            mediaType: item.mediaType,
                            tmdbId: item.tmdbId,
                          })
                        }
                        onRemove={() => void handleRemoveStreamItem(item)}
                      />
                    ))}
                  </div>
                )}
              </motion.div>
            ) : currentView.kind === 'detail' && activeDetailItem ? (
              <DetailView
                key={`detail-${activeDetailItem.id}`}
                item={activeDetailItem}
                hasApiKey={Boolean(db.settings.tmdbApiKey.trim())}
                isInWatchlist={watchlist.some(
                  (w) =>
                    w.mediaType === activeDetailItem.type &&
                    ((activeDetailItem.tmdbId && w.tmdbId === activeDetailItem.tmdbId) ||
                      w.localItemId === activeDetailItem.id)
                )}
                onToggleWatchlist={(item) => void handleToggleWatchlist(item)}
                onPlayMovie={(movie, start) => handlePlayMovie(movie, start)}
                onPlayEpisode={(show, ep, start) => handlePlayEpisode(show, ep, start)}
                onToggleWatched={handleToggleWatched}
                onGoToSettings={() => navigate({ kind: 'tab', tab: 'settings' })}
                onNotify={pushToast}
              />
            ) : currentView.kind === 'stream-detail' ? (
              <StreamDetailView
                key={`stream-detail-${currentView.mediaType}-${currentView.tmdbId}`}
                tmdbId={currentView.tmdbId}
                mediaType={currentView.mediaType}
                localMovies={db.movies}
                localShows={db.shows}
                cachedProviderLink={
                  db.providerLinks[`${currentView.mediaType}:${currentView.tmdbId}`] ?? null
                }
                streamWatchedState={
                  db.streamWatched?.[`${currentView.mediaType}:${currentView.tmdbId}`] ?? null
                }
                isSavedInLibrary={savedStreams.some(
                  (s) =>
                    s.tmdbId === currentView.tmdbId && s.mediaType === currentView.mediaType
                )}
                isInWatchlist={watchlist.some(
                  (w) =>
                    w.tmdbId === currentView.tmdbId && w.mediaType === currentView.mediaType
                )}
                onToggleSaveStream={(item) => void handleToggleSaveStream(item)}
                onToggleWatchlist={(item) => void handleToggleWatchlist(item)}
                onToggleStreamWatched={handleToggleStreamWatched}
                onPlayLocalMovie={(m) => handlePlayMovie(m)}
                onPlayLocalEpisode={(s, e) => handlePlayEpisode(s, e)}
                onLaunchStream={handleLaunchStream}
                onNotify={pushToast}
              />
            ) : currentView.kind === 'tab' && currentView.tab === 'movies' ? (
              <MoviesPage
                key="tab-movies"
                movies={db.movies}
                savedStreamMovies={savedStreamMovies}
                watchlist={watchlist}
                onToggleWatchlist={(item) => void handleToggleWatchlist(item)}
                onSelectMovie={(m) =>
                  navigate({ kind: 'detail', mediaType: 'movie', itemId: m.id })
                }
                onQuickPlayMovie={(m) => handlePlayMovie(m)}
                onSelectStreamMovie={(item) =>
                  navigate({
                    kind: 'stream-detail',
                    mediaType: 'movie',
                    tmdbId: item.tmdbId,
                  })
                }
                onRemoveStreamMovie={(item) => void handleRemoveStreamItem(item)}
                onOpenSettings={() => navigate({ kind: 'tab', tab: 'settings' })}
                onOpenStreamTab={() => navigate({ kind: 'tab', tab: 'stream' })}
              />
            ) : currentView.kind === 'tab' && currentView.tab === 'shows' ? (
              <TvShowsPage
                key="tab-shows"
                shows={db.shows}
                savedStreamShows={savedStreamShows}
                watchlist={watchlist}
                onToggleWatchlist={(item) => void handleToggleWatchlist(item)}
                onSelectShow={(s) =>
                  navigate({ kind: 'detail', mediaType: 'tv', itemId: s.id })
                }
                onQuickPlayShow={(s) => handleQuickPlayShow(s)}
                onSelectStreamShow={(item) =>
                  navigate({
                    kind: 'stream-detail',
                    mediaType: 'tv',
                    tmdbId: item.tmdbId,
                  })
                }
                onRemoveStreamShow={(item) => void handleRemoveStreamItem(item)}
                onOpenSettings={() => navigate({ kind: 'tab', tab: 'settings' })}
                onOpenStreamTab={() => navigate({ kind: 'tab', tab: 'stream' })}
              />
            ) : currentView.kind === 'tab' && currentView.tab === 'stream' ? (
              <StreamPage
                key="tab-stream"
                hasApiKey={Boolean(db.settings.tmdbApiKey.trim())}
                localMovies={db.movies}
                localShows={db.shows}
                savedStreams={savedStreams}
                watchlist={watchlist}
                onSelectTitle={(tmdbId, mediaType) =>
                  navigate({ kind: 'stream-detail', tmdbId, mediaType })
                }
                onToggleSaveStream={(item) => void handleToggleSaveStream(item)}
                onToggleWatchlist={(item) => void handleToggleWatchlist(item)}
                onGoToSettings={() => navigate({ kind: 'tab', tab: 'settings' })}
                onNotify={pushToast}
              />
            ) : currentView.kind === 'tab' && currentView.tab === 'settings' ? (
              <SettingsPage
                key="tab-settings"
                settings={db.settings}
                lastScanAt={db.lastScanAt}
                scanProgress={scanProgress}
                appVersion={appVersion}
                updateStage={updateStage}
                updateInfo={updateInfo}
                downloadProgress={downloadProgress}
                updateError={updateError}
                onCheckForUpdates={handleCheckForUpdates}
                onDownloadUpdate={handleDownloadUpdate}
                onInstallUpdate={handleInstallUpdate}
                onOpenWhatsNew={handleOpenWhatsNew}
                onSaveSettings={handleSaveSettings}
                onAddFolder={handleAddFolder}
                onRemoveFolder={handleRemoveFolder}
                onScanLibrary={handleScanLibrary}
                onNotify={pushToast}
              />
            ) : (
              <HomePage
                key="tab-home"
                movies={db.movies}
                shows={db.shows}
                savedStreams={savedStreams}
                watchlist={watchlist}
                streamWatchHistory={db.streamWatchHistory ?? []}
                streamWatched={db.streamWatched ?? {}}
                settings={db.settings}
                scanning={scanProgress.scanning}
                onSelectMovie={(m) =>
                  navigate({ kind: 'detail', mediaType: 'movie', itemId: m.id })
                }
                onSelectShow={(s) =>
                  navigate({ kind: 'detail', mediaType: 'tv', itemId: s.id })
                }
                onSelectStreamItem={(item) =>
                  navigate({
                    kind: 'stream-detail',
                    mediaType: item.mediaType,
                    tmdbId: item.tmdbId,
                  })
                }
                onSelectStreamTitle={(tmdbId, mediaType) =>
                  navigate({ kind: 'stream-detail', mediaType, tmdbId })
                }
                onSelectWatchlistItem={handleSelectWatchlistItem}
                onToggleWatchlist={(item) => void handleToggleWatchlist(item)}
                onRemoveStreamItem={(item) => void handleRemoveStreamItem(item)}
                onQuickPlayMovie={(m) => handlePlayMovie(m)}
                onQuickPlayShow={(s) => handleQuickPlayShow(s)}
                onPlayContinueItem={(cw) => handlePlayContinueItem(cw)}
                onRemoveContinueItem={(cw) => void handleRemoveContinueItem(cw)}
                onAddFolder={handleAddFolder}
                onSaveApiKey={async (key) => {
                  await handleSaveSettings({ ...db.settings, tmdbApiKey: key });
                  pushToast('success', 'TMDB API key saved.');
                }}
                onScanNow={() => handleScanLibrary(false)}
                onNotify={pushToast}
                onGoToMovies={() => navigate({ kind: 'tab', tab: 'movies' })}
                onGoToShows={() => navigate({ kind: 'tab', tab: 'shows' })}
                onGoToStream={() => navigate({ kind: 'tab', tab: 'stream' })}
                onGoToSettings={() => navigate({ kind: 'tab', tab: 'settings' })}
              />
            )}
          </AnimatePresence>
        </main>
      </div>

      {/* Native In-App Cine-Style Video Player & Floating Mini-Player */}
      <AnimatePresence>
        {activeLocalPlayer && (
          <LocalVideoPlayer
            playback={activeLocalPlayer}
            defaultAudioLanguage={db.settings.defaultAudioLanguage}
            defaultSubtitleLanguage={db.settings.defaultSubtitleLanguage}
            onToggleMinimize={(minimized) =>
              setActiveLocalPlayer((prev) => (prev ? { ...prev, minimized } : null))
            }
            onClose={() => setActiveLocalPlayer(null)}
            onPlayNextEpisode={
              activeLocalPlayer.nextEpisode
                ? () =>
                    handlePlayEpisode(
                      activeLocalPlayer.nextEpisode!.show,
                      activeLocalPlayer.nextEpisode!.episode,
                      0
                    )
                : undefined
            }
            onOpenInExternalMpv={(secs) => void handleOpenInExternalMpv(secs)}
            onNotify={pushToast}
            onPlaybackStateChange={handleLocalPlaybackStateChange}
          />
        )}
      </AnimatePresence>

      {/* Embedded Streaming Webview Player (Netflix / Crunchyroll / Prime Video / AniWorld) */}
      <AnimatePresence>
        {activeStreamSession && (
          <WebviewPlayer
            session={activeStreamSession}
            adblockEnabled={db.settings.adblockEnabled}
            onBack={() => setActiveStreamSession(null)}
            onSwitchToLocal={handleSwitchStreamToLocal}
            onChangeSource={(source) =>
              setActiveStreamSession((prev) => (prev ? { ...prev, source } : null))
            }
          />
        )}
      </AnimatePresence>

      <UpdateModal
        visible={updatePopupVisible}
        stage={
          updateStage === 'available' ||
          updateStage === 'downloading' ||
          updateStage === 'downloaded'
            ? (updateStage as UpdatePopupStage)
            : null
        }
        updateInfo={updateInfo}
        progress={downloadProgress}
        whatsNewInfo={whatsNewInfo}
        suppressAutoPopup={isPlayerOverlayActive}
        onDownload={() => void handleDownloadUpdate()}
        onInstall={handleInstallUpdate}
        onDismissUpdate={() => setUpdatePopupVisible(false)}
        onDismissWhatsNew={() => setWhatsNewInfo(null)}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
      </div>
    </MotionConfig>
  );
}

export default App;
