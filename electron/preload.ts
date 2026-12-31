import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  AppUpdateInfo,
  LibraryDatabase,
  MediaDuckAPI,
  MediaType,
  PlaybackStatusEvent,
  PlayMediaRequest,
  ScanProgressEvent,
  UpdateDownloadProgress,
  UpdateErrorEvent,
} from '../src/types/media';

const api: MediaDuckAPI = {
  getLibrary: () => ipcRenderer.invoke('library:get'),
  getCapabilities: () => ipcRenderer.invoke('system:capabilities'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  addFolder: (folderPath: string, type: MediaType) =>
    ipcRenderer.invoke('settings:addFolder', { folderPath, type }),
  removeFolder: (folderId: string) => ipcRenderer.invoke('settings:removeFolder', folderId),
  scanLibrary: (options?: { forceMetadataRefresh?: boolean }) =>
    ipcRenderer.invoke('library:scan', options),
  playMedia: (req: PlayMediaRequest) => ipcRenderer.invoke('playback:play', req),
  stopPlayback: () => ipcRenderer.invoke('playback:stop'),
  createLocalStream: (filePath: string) => ipcRenderer.invoke('stream:createLocal', filePath),
  closeLocalStream: (sessionId: string) => ipcRenderer.invoke('stream:closeLocal', sessionId),
  updatePlaybackProgress: (params) => ipcRenderer.invoke('playback:updateProgress', params),
  toggleWatched: (params) => ipcRenderer.invoke('library:toggleWatched', params),
  saveStreamItem: (item) => ipcRenderer.invoke('library:saveStreamItem', item),
  removeStreamItem: (params) => ipcRenderer.invoke('library:removeStreamItem', params),
  toggleWatchlist: (item) => ipcRenderer.invoke('library:toggleWatchlist', item),
  resetProgress: (params) => ipcRenderer.invoke('library:resetProgress', params),
  searchTmdb: (query: string, mediaType: MediaType) =>
    ipcRenderer.invoke('tmdb:search', { query, mediaType }),
  searchStreamCatalog: (query: string, filter?: 'all' | 'movie' | 'tv' | 'anime') =>
    ipcRenderer.invoke('tmdb:streamSearch', { query, filter }),
  getStreamTrending: (category?: 'all' | 'movie' | 'tv' | 'anime') =>
    ipcRenderer.invoke('tmdb:streamTrending', { category }),
  getStreamDetails: (tmdbId: number, mediaType: MediaType) =>
    ipcRenderer.invoke('tmdb:streamDetails', { tmdbId, mediaType }),
  getStreamSeasonEpisodes: (tmdbId: number, seasonNumber: number) =>
    ipcRenderer.invoke('tmdb:streamSeason', { tmdbId, seasonNumber }),
  getStreamSeasonProviders: (tmdbId: number, seasonNumber: number) =>
    ipcRenderer.invoke('tmdb:streamSeasonProviders', { tmdbId, seasonNumber }),
  resolveAniWorldUrl: (params) => ipcRenderer.invoke('streaming:resolveAniWorldUrl', params),
  getProviderLink: (mediaType, tmdbId) =>
    ipcRenderer.invoke('streaming:getProviderLink', { mediaType, tmdbId }),
  saveProviderLink: (params) => ipcRenderer.invoke('streaming:saveProviderLink', params),
  recordStreamPlayback: (record) => ipcRenderer.invoke('streaming:recordPlayback', record),
  removeContinueWatching: (params) => ipcRenderer.invoke('library:removeContinueWatching', params),
  toggleStreamWatched: (params) => ipcRenderer.invoke('streaming:toggleWatched', params),
  setDiscordActivity: (activity) => ipcRenderer.invoke('discord:setActivity', activity),
  getDiscordStatus: () => ipcRenderer.invoke('discord:getStatus'),
  verifyAniListToken: (token) => ipcRenderer.invoke('anilist:verifyToken', token),
  getStreamingUserAgent: () => ipcRenderer.invoke('streaming:userAgent'),
  fixMatch: (params) => ipcRenderer.invoke('tmdb:fixMatch', params),
  clearImageCache: () => ipcRenderer.invoke('cache:clear'),
  clearStreamingData: () => ipcRenderer.invoke('streaming:clearData'),
  revealInFileManager: (filePath: string) => ipcRenderer.invoke('system:revealFile', filePath),
  getAppVersion: () => ipcRenderer.invoke('updater:getVersion'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  getReleaseNotesForVersion: (version: string) =>
    ipcRenderer.invoke('updater:getReleaseNotes', version),

  onScanProgress: (callback: (event: ScanProgressEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: ScanProgressEvent) => callback(event);
    ipcRenderer.on('scan:progress', listener);
    return () => ipcRenderer.removeListener('scan:progress', listener);
  },

  onPlaybackStatus: (callback: (event: PlaybackStatusEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: PlaybackStatusEvent) => callback(event);
    ipcRenderer.on('playback:status', listener);
    return () => ipcRenderer.removeListener('playback:status', listener);
  },

  onLibraryUpdated: (callback: (db: LibraryDatabase) => void) => {
    const listener = (_: Electron.IpcRendererEvent, db: LibraryDatabase) => callback(db);
    ipcRenderer.on('library:updated', listener);
    return () => ipcRenderer.removeListener('library:updated', listener);
  },

  onAppNavigation: (callback: (direction: 'back' | 'forward') => void) => {
    const listener = (_: Electron.IpcRendererEvent, direction: 'back' | 'forward') =>
      callback(direction);
    ipcRenderer.on('app:navigate', listener);
    return () => ipcRenderer.removeListener('app:navigate', listener);
  },

  onUpdateAvailable: (callback: (info: AppUpdateInfo) => void) => {
    const listener = (_: Electron.IpcRendererEvent, info: AppUpdateInfo) => callback(info);
    ipcRenderer.on('update-available', listener);
    return () => ipcRenderer.removeListener('update-available', listener);
  },

  onUpdateNotAvailable: (callback: (info: { version: string; manual: boolean }) => void) => {
    const listener = (
      _: Electron.IpcRendererEvent,
      info: { version: string; manual: boolean }
    ) => callback(info);
    ipcRenderer.on('update-not-available', listener);
    return () => ipcRenderer.removeListener('update-not-available', listener);
  },

  onDownloadProgress: (callback: (progress: UpdateDownloadProgress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, progress: UpdateDownloadProgress) =>
      callback(progress);
    ipcRenderer.on('download-progress', listener);
    return () => ipcRenderer.removeListener('download-progress', listener);
  },

  onUpdateDownloaded: (callback: (info: AppUpdateInfo) => void) => {
    const listener = (_: Electron.IpcRendererEvent, info: AppUpdateInfo) => callback(info);
    ipcRenderer.on('update-downloaded', listener);
    return () => ipcRenderer.removeListener('update-downloaded', listener);
  },

  onUpdateError: (callback: (event: UpdateErrorEvent) => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: UpdateErrorEvent) => callback(event);
    ipcRenderer.on('update-error', listener);
    return () => ipcRenderer.removeListener('update-error', listener);
  },
};

contextBridge.exposeInMainWorld('mediaDuck', api);
