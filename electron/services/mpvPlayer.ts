import { type ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { promisify } from 'node:util';
import type {
  MpvSettings,
  PlaybackStatusEvent,
  PlayMediaRequest,
} from '../../src/types/media';
import type { LocalDatabase } from './database';

const execFileAsync = promisify(execFile);

export const MPV_SOCKET_PATH = '/tmp/mediaduck-mpv.sock';

function splitCommandArgs(raw: string): string[] {
  const args: string[] = [];
  const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    args.push(match[1] ?? match[2] ?? match[0]);
  }
  return args;
}

export async function checkMpvAvailable(executablePath = 'mpv'): Promise<boolean> {
  const parts = splitCommandArgs(executablePath.trim() || 'mpv');
  const bin = parts[0] || 'mpv';
  try {
    await execFileAsync(bin, [...parts.slice(1), '--version'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

interface ActivePlaybackSession {
  process: ChildProcess;
  mediaType: 'movie' | 'episode';
  itemId: string;
  showId?: string;
  title: string;
  positionSeconds: number;
  durationSeconds: number;
  watched: boolean;
  pollTimer: NodeJS.Timeout | null;
}

export class MpvPlayerService {
  private session: ActivePlaybackSession | null = null;

  constructor(
    private db: LocalDatabase,
    private onStatus: (event: PlaybackStatusEvent) => void,
    private onDbChanged: () => void
  ) {}

  private buildMpvFlags(settings: MpvSettings, startSeconds?: number): string[] {
    const flags: string[] = [`--input-ipc-server=${MPV_SOCKET_PATH}`];

    if (settings.fullscreen) {
      flags.push('--fs');
    }
    if (settings.highQuality) {
      flags.push('--profile=high-quality');
    }
    if (settings.hwdec) {
      flags.push('--hwdec=auto-safe');
    }
    if (settings.waylandHdr) {
      flags.push('--vo=gpu-next', '--target-colorspace-hint', '--gpu-context=waylandvk');
    }
    if (startSeconds && startSeconds > 5) {
      flags.push(`--start=${Math.floor(startSeconds)}`);
    }
    if (settings.customFlags.trim()) {
      flags.push(...splitCommandArgs(settings.customFlags));
    }

    return flags;
  }

  private queryMpvProperty(property: string): Promise<number | null> {
    return new Promise((resolve) => {
      if (!fs.existsSync(MPV_SOCKET_PATH)) {
        resolve(null);
        return;
      }

      const client = net.createConnection(MPV_SOCKET_PATH);
      let settled = false;
      let buffer = '';

      const finish = (value: number | null) => {
        if (settled) return;
        settled = true;
        try {
          client.destroy();
        } catch {
          // ignore
        }
        resolve(value);
      };

      const timeout = setTimeout(() => finish(null), 900);

      client.on('connect', () => {
        const payload = JSON.stringify({ command: ['get_property', property] }) + '\n';
        client.write(payload);
      });

      client.on('data', (chunk) => {
        buffer += chunk.toString('utf-8');
        const lines = buffer.split('\n');
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line) as { error?: string; data?: unknown };
            if ('error' in parsed) {
              clearTimeout(timeout);
              if (parsed.error === 'success' && typeof parsed.data === 'number' && Number.isFinite(parsed.data)) {
                finish(parsed.data);
              } else {
                finish(null);
              }
              return;
            }
          } catch {
            // wait for more data
          }
        }
      });

      client.on('error', () => {
        clearTimeout(timeout);
        finish(null);
      });
    });
  }

  private persistProgress(
    session: ActivePlaybackSession,
    immediate = false
  ): void {
    const duration = Math.max(session.durationSeconds, 0);
    const position = Math.max(session.positionSeconds, 0);
    const ratio = duration > 0 ? position / duration : 0;
    const isWatched = session.watched || ratio >= 0.9;
    session.watched = isWatched;

    const savedPos = isWatched && ratio >= 0.9 ? 0 : Math.floor(position);

    this.db.mutate((db) => {
      if (session.mediaType === 'movie') {
        const movie = db.movies.find((m) => m.id === session.itemId);
        if (movie) {
          movie.progress = {
            positionSeconds: savedPos,
            durationSeconds: duration > 0 ? Math.floor(duration) : movie.progress.durationSeconds,
            watched: isWatched,
            lastWatchedAt: Date.now(),
          };
        }
      } else if (session.showId) {
        const show = db.shows.find((s) => s.id === session.showId);
        const ep = show?.episodes.find((e) => e.id === session.itemId);
        if (ep) {
          ep.progress = {
            positionSeconds: savedPos,
            durationSeconds: duration > 0 ? Math.floor(duration) : ep.progress.durationSeconds,
            watched: isWatched,
            lastWatchedAt: Date.now(),
          };
        }
      }
    }, immediate);

    this.onDbChanged();
  }

  private startPolling(session: ActivePlaybackSession): void {
    session.pollTimer = setInterval(async () => {
      if (this.session !== session) return;

      const [timePos, duration] = await Promise.all([
        this.queryMpvProperty('time-pos'),
        this.queryMpvProperty('duration'),
      ]);

      let changed = false;
      if (timePos !== null && timePos >= 0) {
        session.positionSeconds = timePos;
        changed = true;
      }
      if (duration !== null && duration > 0) {
        session.durationSeconds = duration;
        changed = true;
      }

      if (changed) {
        this.persistProgress(session, false);
        this.onStatus({
          active: true,
          mediaType: session.mediaType,
          itemId: session.itemId,
          showId: session.showId,
          title: session.title,
          positionSeconds: Math.floor(session.positionSeconds),
          durationSeconds: Math.floor(session.durationSeconds),
          watched: session.watched,
        });
      }
    }, 1500);
  }

  async play(req: PlayMediaRequest): Promise<{ ok: boolean; error?: string }> {
    await this.stop();

    const data = this.db.getData();
    let filePath = '';
    let title = '';
    let initialDuration = 0;
    let resumeFrom = req.startSeconds;

    if (req.mediaType === 'movie') {
      const movie = data.movies.find((m) => m.id === req.itemId);
      if (!movie) return { ok: false, error: 'Movie not found in library.' };
      filePath = movie.filePath;
      title = movie.title;
      initialDuration = movie.progress.durationSeconds || movie.technical?.durationSeconds || 0;
      if (resumeFrom === undefined && !movie.progress.watched && movie.progress.positionSeconds > 5) {
        resumeFrom = movie.progress.positionSeconds;
      }
    } else {
      const show = data.shows.find((s) => s.id === req.showId);
      const ep = show?.episodes.find((e) => e.id === req.itemId);
      if (!show || !ep) return { ok: false, error: 'Episode not found in library.' };
      filePath = ep.filePath;
      title = `${show.title} · S${String(ep.seasonNumber).padStart(2, '0')}E${String(
        ep.episodeNumber
      ).padStart(2, '0')} — ${ep.title}`;
      initialDuration = ep.progress.durationSeconds || ep.technical?.durationSeconds || 0;
      if (resumeFrom === undefined && !ep.progress.watched && ep.progress.positionSeconds > 5) {
        resumeFrom = ep.progress.positionSeconds;
      }
    }

    if (!fs.existsSync(filePath)) {
      return {
        ok: false,
        error: `Media file not accessible: ${filePath}`,
      };
    }

    // Remove stale IPC socket if present
    try {
      if (fs.existsSync(MPV_SOCKET_PATH)) {
        fs.unlinkSync(MPV_SOCKET_PATH);
      }
    } catch {
      // ignore
    }

    const mpvCfg = data.settings.mpv;
    const execParts = splitCommandArgs(mpvCfg.executablePath.trim() || 'mpv');
    const binary = execParts[0] || 'mpv';
    const prefixArgs = execParts.slice(1);
    const mpvFlags = this.buildMpvFlags(mpvCfg, resumeFrom);
    const finalArgs = [...prefixArgs, ...mpvFlags, `--force-media-title=${title}`, filePath];

    return new Promise((resolve) => {
      let resolved = false;
      const child = spawn(binary, finalArgs, {
        stdio: 'ignore',
        detached: false,
      });

      const session: ActivePlaybackSession = {
        process: child,
        mediaType: req.mediaType,
        itemId: req.itemId,
        showId: req.showId,
        title,
        positionSeconds: resumeFrom ?? 0,
        durationSeconds: initialDuration,
        watched: false,
        pollTimer: null,
      };

      child.on('error', (err: NodeJS.ErrnoException) => {
        if (session.pollTimer) clearInterval(session.pollTimer);
        if (this.session === session) this.session = null;
        const msg =
          err.code === 'ENOENT'
            ? `MPV executable "${binary}" was not found. Install MPV (e.g. flatpak/brew/rpm-ostree) or set its path in Settings.`
            : `Failed to launch MPV: ${err.message}`;
        this.onStatus({
          active: false,
          positionSeconds: 0,
          durationSeconds: 0,
          error: msg,
        });
        if (!resolved) {
          resolved = true;
          resolve({ ok: false, error: msg });
        }
      });

      child.on('spawn', () => {
        this.session = session;
        this.startPolling(session);
        this.onStatus({
          active: true,
          mediaType: session.mediaType,
          itemId: session.itemId,
          showId: session.showId,
          title: session.title,
          positionSeconds: Math.floor(session.positionSeconds),
          durationSeconds: Math.floor(session.durationSeconds),
        });
        if (!resolved) {
          resolved = true;
          resolve({ ok: true });
        }
      });

      child.on('exit', () => {
        if (session.pollTimer) clearInterval(session.pollTimer);
        this.persistProgress(session, true);
        if (this.session === session) {
          this.session = null;
        }
        try {
          if (fs.existsSync(MPV_SOCKET_PATH)) {
            fs.unlinkSync(MPV_SOCKET_PATH);
          }
        } catch {
          // ignore
        }
        this.onStatus({
          active: false,
          mediaType: session.mediaType,
          itemId: session.itemId,
          showId: session.showId,
          title: session.title,
          positionSeconds: Math.floor(session.positionSeconds),
          durationSeconds: Math.floor(session.durationSeconds),
          watched: session.watched,
        });
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.session) return;
    const active = this.session;
    if (active.pollTimer) clearInterval(active.pollTimer);
    this.persistProgress(active, true);
    try {
      active.process.kill('SIGTERM');
    } catch {
      // ignore
    }
    this.session = null;
  }
}
