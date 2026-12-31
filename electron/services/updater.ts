import { app, net } from 'electron';
import electronUpdater from 'electron-updater';
import type { ProgressInfo, UpdateInfo } from 'electron-updater';
import type {
  AppUpdateInfo,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdateErrorEvent,
} from '../../src/types/media';

const { autoUpdater } = electronUpdater;

const GITHUB_OWNER = 'AntZlop';
const GITHUB_REPO = 'MediaDuck';

export interface UpdaterCallbacks {
  onUpdateAvailable: (info: AppUpdateInfo) => void;
  onUpdateNotAvailable: (info: { version: string; manual: boolean }) => void;
  onDownloadProgress: (progress: UpdateDownloadProgress) => void;
  onUpdateDownloaded: (info: AppUpdateInfo) => void;
  onUpdateError: (event: UpdateErrorEvent) => void;
}

function normalizeReleaseNotes(raw: UpdateInfo['releaseNotes']): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => {
        const note = typeof entry?.note === 'string' ? entry.note.trim() : '';
        if (!note) return '';
        return entry.version ? `### v${entry.version}\n${note}` : note;
      })
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}

function toAppUpdateInfo(info: UpdateInfo): AppUpdateInfo {
  return {
    version: info.version,
    releaseNotes: normalizeReleaseNotes(info.releaseNotes),
    releaseDate: typeof info.releaseDate === 'string' ? info.releaseDate : undefined,
    releaseName: typeof info.releaseName === 'string' ? info.releaseName : undefined,
  };
}

export class AppUpdaterService {
  private callbacks: UpdaterCallbacks;
  private startupTimer: NodeJS.Timeout | null = null;
  private lastCheckWasManual = false;
  private checking = false;
  private downloading = false;
  private downloadedInfo: AppUpdateInfo | null = null;

  constructor(callbacks: UpdaterCallbacks) {
    this.callbacks = callbacks;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      const normalized = toAppUpdateInfo(info);
      console.log(`[Updater] Update available: v${normalized.version}`);
      this.callbacks.onUpdateAvailable(normalized);
    });

    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      const manual = this.lastCheckWasManual;
      console.log(`[Updater] Already up to date (latest: v${info.version})`);
      this.callbacks.onUpdateNotAvailable({ version: info.version, manual });
    });

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      this.callbacks.onDownloadProgress({
        percent: Math.min(100, Math.max(0, Math.round(progress.percent))),
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total,
      });
    });

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      this.downloading = false;
      const normalized = toAppUpdateInfo(info);
      this.downloadedInfo = normalized;
      console.log(`[Updater] Update downloaded: v${normalized.version}`);
      this.callbacks.onUpdateDownloaded(normalized);
    });

    autoUpdater.on('error', (err: Error) => {
      this.downloading = false;
      const manual = this.lastCheckWasManual;
      const message = err?.message || 'Failed to check for updates.';
      if (manual) {
        console.error('[Updater] Manual update error:', message);
      } else {
        console.warn('[Updater] Silent background update check failed:', message);
      }
      this.callbacks.onUpdateError({ message, manual });
    });
  }

  getCurrentVersion(): string {
    return app.getVersion();
  }

  scheduleStartupCheck(delayMs = 5000): void {
    if (!app.isPackaged) {
      console.log('[Updater] Skipping automatic update check in development mode.');
      return;
    }

    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
    }

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void this.checkForUpdates(false);
    }, delayMs);
  }

  async checkForUpdates(manual = true): Promise<UpdateCheckResult> {
    const currentVersion = this.getCurrentVersion();

    if (!app.isPackaged) {
      return {
        ok: true,
        status: 'dev-mode',
        currentVersion,
      };
    }

    if (this.downloadedInfo) {
      this.callbacks.onUpdateDownloaded(this.downloadedInfo);
      return {
        ok: true,
        status: 'available',
        currentVersion,
        update: this.downloadedInfo,
      };
    }

    if (this.checking) {
      return {
        ok: true,
        status: 'up-to-date',
        currentVersion,
      };
    }

    this.checking = true;
    this.lastCheckWasManual = manual;

    try {
      const result = await autoUpdater.checkForUpdates();
      const updateInfo = result?.updateInfo ? toAppUpdateInfo(result.updateInfo) : undefined;
      const isNewer = Boolean(result?.isUpdateAvailable && updateInfo);

      return {
        ok: true,
        status: isNewer ? 'available' : 'up-to-date',
        currentVersion,
        update: isNewer ? updateInfo : undefined,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to reach GitHub Releases.';
      return {
        ok: false,
        status: 'error',
        currentVersion,
        error: message,
      };
    } finally {
      this.checking = false;
    }
  }

  async downloadUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (!app.isPackaged) {
      return { ok: false, error: 'Downloads are only available in packaged builds.' };
    }
    if (this.downloading) {
      return { ok: true };
    }
    if (this.downloadedInfo) {
      this.callbacks.onUpdateDownloaded(this.downloadedInfo);
      return { ok: true };
    }

    this.downloading = true;
    this.lastCheckWasManual = true;

    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      this.downloading = false;
      const message = err instanceof Error ? err.message : 'Failed to download update.';
      return { ok: false, error: message };
    }
  }

  installUpdate(): void {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(false, true);
  }

  async fetchReleaseNotesForVersion(version: string): Promise<AppUpdateInfo | null> {
    const clean = version.replace(/^v/i, '').trim();
    if (!clean) return null;

    const urls = [
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/v${encodeURIComponent(clean)}`,
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/${encodeURIComponent(clean)}`,
    ];

    for (const url of urls) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        const res = await net.fetch(url, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `MediaDuck/${this.getCurrentVersion()}`,
          },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (!res.ok) continue;
        const data = (await res.json()) as {
          tag_name?: string;
          name?: string;
          body?: string;
          published_at?: string;
        };
        const body = typeof data.body === 'string' ? data.body.trim() : '';
        return {
          version: clean,
          releaseNotes: body,
          releaseDate: data.published_at,
          releaseName: data.name || data.tag_name || `v${clean}`,
        };
      } catch {
        // Ignore network/offline errors gracefully
      }
    }

    return null;
  }

  dispose(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }
}
