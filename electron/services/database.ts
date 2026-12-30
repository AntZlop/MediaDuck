import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, LibraryDatabase } from '../../src/types/media';

export const DEFAULT_SETTINGS: AppSettings = {
  folders: [],
  tmdbApiKey: (process.env.VITE_TMDB_API_KEY ?? '').trim(),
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

export function createEmptyDatabase(): LibraryDatabase {
  return {
    version: 1,
    movies: [],
    shows: [],
    savedStreams: [],
    watchlist: [],
    providerLinks: {},
    aniworldCache: {},
    streamWatchHistory: [],
    streamWatched: {},
    settings: structuredClone(DEFAULT_SETTINGS),
  };
}

export class LocalDatabase {
  private filePath: string;
  private data: LibraryDatabase;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.filePath = path.join(userDataDir, 'mediaduck-db.json');
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): LibraryDatabase {
    try {
      if (!fs.existsSync(this.filePath)) {
        const fresh = createEmptyDatabase();
        this.writeAtomic(fresh);
        return fresh;
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<LibraryDatabase>;
      const rawProviderLinks =
        parsed.providerLinks && typeof parsed.providerLinks === 'object'
          ? parsed.providerLinks
          : {};
      // Clear any previously cached Prime Video episode URLs (only primeTitleUrl is cached)
      let hadStalePrimeEpisodes = false;
      for (const entry of Object.values(rawProviderLinks)) {
        if (entry && entry.primeEpisodes) {
          delete entry.primeEpisodes;
          hadStalePrimeEpisodes = true;
        }
      }
      const loaded: LibraryDatabase = {
        version: parsed.version ?? 1,
        movies: Array.isArray(parsed.movies) ? parsed.movies : [],
        shows: Array.isArray(parsed.shows) ? parsed.shows : [],
        savedStreams: Array.isArray(parsed.savedStreams) ? parsed.savedStreams : [],
        watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : [],
        providerLinks: rawProviderLinks,
        aniworldCache:
          parsed.aniworldCache && typeof parsed.aniworldCache === 'object'
            ? parsed.aniworldCache
            : {},
        streamWatchHistory: Array.isArray(parsed.streamWatchHistory)
          ? parsed.streamWatchHistory
          : [],
        streamWatched:
          parsed.streamWatched && typeof parsed.streamWatched === 'object'
            ? parsed.streamWatched
            : {},
        lastScanAt: parsed.lastScanAt,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings ?? {}),
          mpv: {
            ...DEFAULT_SETTINGS.mpv,
            ...(parsed.settings?.mpv ?? {}),
          },
          folders: Array.isArray(parsed.settings?.folders) ? parsed.settings.folders : [],
        },
      };
      if (hadStalePrimeEpisodes) {
        this.writeAtomic(loaded);
      }
      return loaded;
    } catch (err) {
      console.error('[MediaDuck DB] Failed to load DB, backing up corrupt file:', err);
      try {
        if (fs.existsSync(this.filePath)) {
          fs.copyFileSync(this.filePath, `${this.filePath}.corrupt.${Date.now()}`);
        }
      } catch {
        // ignore backup failure
      }
      return createEmptyDatabase();
    }
  }

  private writeAtomic(data: LibraryDatabase): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
  }

  getData(): LibraryDatabase {
    return this.data;
  }

  setData(next: LibraryDatabase): void {
    this.data = next;
    this.flush();
  }

  mutate(mutator: (db: LibraryDatabase) => void, immediate = true): LibraryDatabase {
    mutator(this.data);
    if (immediate) {
      this.flush();
    } else {
      this.scheduleSave();
    }
    return this.data;
  }

  scheduleSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.flush();
    }, 600);
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      this.writeAtomic(this.data);
    } catch (err) {
      console.error('[MediaDuck DB] Failed to save DB:', err);
    }
  }
}
