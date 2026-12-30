import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { DiscordRpcStatus } from '../../src/types/media';

export interface DiscordPresencePayload {
  title: string;
  subtitle?: string;
  sourceLabel: string;
  posterUrl?: string;
  startedAt?: number;
  paused?: boolean;
}

const PLACEHOLDER_DISCORD_CLIENT_ID = '1349012345678901234';
const RETRY_INTERVAL_MS = 15_000;

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

function encodeIpcFrame(opcode: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), 'utf-8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(opcode, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

function getCandidateSocketPaths(): { dirs: string[]; sockets: string[] } {
  if (process.platform === 'win32') {
    const sockets = Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
    return { dirs: ['\\\\?\\pipe'], sockets };
  }

  const baseDirs = new Set<string>();
  const xdg = process.env.XDG_RUNTIME_DIR?.trim();
  if (xdg) {
    baseDirs.add(xdg);
  } else if (typeof process.getuid === 'function') {
    baseDirs.add(`/run/user/${process.getuid()}`);
  }
  if (process.env.TMPDIR?.trim()) baseDirs.add(process.env.TMPDIR.trim());
  if (process.env.TMP?.trim()) baseDirs.add(process.env.TMP.trim());
  if (process.env.TEMP?.trim()) baseDirs.add(process.env.TEMP.trim());
  baseDirs.add('/tmp');

  const searchDirs = new Set<string>();
  for (const base of baseDirs) {
    searchDirs.add(base);
    searchDirs.add(path.join(base, 'app', 'dev.vencord.Vesktop'));
    searchDirs.add(path.join(base, 'app', 'com.discordapp.Discord'));
    searchDirs.add(path.join(base, 'app', 'com.discordapp.DiscordCanary'));
    searchDirs.add(path.join(base, 'app', 'com.discordapp.DiscordPTB'));
    searchDirs.add(path.join(base, 'app', 'io.github.spacingbat3.webcord'));
    searchDirs.add(path.join(base, 'app', 'xyz.armcord.ArmCord'));
    searchDirs.add(path.join(base, 'snap.discord'));
    searchDirs.add(path.join(base, 'snap.discord-canary'));
  }

  const dirs = Array.from(searchDirs);
  const sockets: string[] = [];
  for (const dir of dirs) {
    for (let i = 0; i <= 9; i++) {
      sockets.push(path.join(dir, `discord-ipc-${i}`));
    }
  }
  return { dirs, sockets };
}

export class DiscordRpcService {
  private enabled = false;
  private clientId = '';
  private socket: net.Socket | null = null;
  private ready = false;
  private connecting = false;
  private connectedPath: string | null = null;
  private lastError: string | null = null;
  private lastCheckedAt = 0;
  private currentActivity: DiscordPresencePayload | null = null;
  private recvBuffer: Buffer = Buffer.alloc(0);
  private retryTimer: NodeJS.Timeout | null = null;

  private getEffectiveClientId(): { id: string; isPlaceholder: boolean } {
    const cleaned = this.clientId.trim();
    if (/^\d{17,22}$/.test(cleaned) && cleaned !== PLACEHOLDER_DISCORD_CLIENT_ID) {
      return { id: cleaned, isPlaceholder: false };
    }
    return { id: PLACEHOLDER_DISCORD_CLIENT_ID, isPlaceholder: true };
  }

  configure(enabled: boolean, clientId?: string): void {
    const nextClientId = (clientId ?? this.clientId).trim();
    const clientIdChanged = nextClientId !== this.clientId;
    this.clientId = nextClientId;
    this.enabled = enabled;

    const { isPlaceholder } = this.getEffectiveClientId();
    if (enabled && isPlaceholder) {
      console.warn(
        '[MediaDuck RPC] Warning: Using placeholder Discord Client ID. Enter a real Discord Application ID in Settings -> Integrations.'
      );
    }

    if (!enabled) {
      this.stopRetryTimer();
      this.currentActivity = null;
      this.lastError = null;
      this.clearAndDisconnect();
      return;
    }

    if (clientIdChanged && this.socket) {
      this.clearAndDisconnect();
    }

    this.startRetryTimer();
    void this.ensureConnected().then(() => {
      if (this.enabled && this.ready && this.currentActivity) {
        this.sendActivity(this.currentActivity);
      }
    });
  }

  setEnabled(enabled: boolean): void {
    this.configure(enabled, this.clientId);
  }

  getStatus(): DiscordRpcStatus {
    const { isPlaceholder } = this.getEffectiveClientId();
    return {
      enabled: this.enabled,
      connected: this.ready && this.socket !== null,
      socketPath: this.connectedPath,
      usingPlaceholderClientId: isPlaceholder,
      lastError: this.lastError,
      lastCheckedAt: this.lastCheckedAt,
    };
  }

  setActivity(activity: DiscordPresencePayload | null): void {
    this.currentActivity = activity;
    if (!this.enabled) {
      return;
    }

    if (!activity) {
      if (this.ready) {
        this.sendClear();
      }
      return;
    }

    if (this.ready) {
      this.sendActivity(activity);
      return;
    }

    this.startRetryTimer();
    void this.ensureConnected().then(() => {
      if (this.enabled && this.ready && this.currentActivity) {
        this.sendActivity(this.currentActivity);
      }
    });
  }

  clearAndDisconnect(): void {
    this.stopRetryTimer();
    if (this.socket) {
      try {
        if (this.ready) {
          this.sendClear();
        }
        this.socket.destroy();
      } catch {
        // fail silently
      }
    }
    this.socket = null;
    this.ready = false;
    this.connecting = false;
    this.connectedPath = null;
    this.recvBuffer = Buffer.alloc(0);
  }

  private startRetryTimer(): void {
    if (this.retryTimer || !this.enabled) return;
    this.retryTimer = setInterval(() => {
      if (!this.enabled || this.ready || this.connecting) return;
      void this.ensureConnected().then(() => {
        if (this.enabled && this.ready && this.currentActivity) {
          this.sendActivity(this.currentActivity);
        }
      });
    }, RETRY_INTERVAL_MS);
  }

  private stopRetryTimer(): void {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
  }

  async ensureConnected(): Promise<boolean> {
    if (this.ready && this.socket) return true;
    if (this.connecting || !this.enabled) return false;
    this.connecting = true;
    this.lastCheckedAt = Date.now();

    try {
      const { sockets } = getCandidateSocketPaths();
      const existingSockets =
        process.platform === 'win32'
          ? sockets
          : sockets.filter((p) => {
              try {
                return fs.existsSync(p);
              } catch {
                return false;
              }
            });

      if (existingSockets.length === 0) {
        this.lastError = 'No Discord / Vesktop arRPC IPC socket found';
        return false;
      }

      for (const sockPath of existingSockets) {
        if (!this.enabled) break;
        const ok = await this.tryConnectSocket(sockPath);
        if (ok) {
          this.connectedPath = sockPath;
          this.lastError = null;
          console.log(`[MediaDuck RPC] Connected (${path.basename(sockPath)})`);
          return true;
        }
      }

      if (!this.lastError) {
        this.lastError = 'Failed handshake on discovered IPC socket(s)';
      }
      return false;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Unexpected IPC error';
      return false;
    } finally {
      this.connecting = false;
    }
  }

  private tryConnectSocket(sockPath: string): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: boolean) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(val);
        }
      };

      const timeout = setTimeout(() => {
        this.lastError = `Handshake timed out on ${path.basename(sockPath)}`;
        try {
          sock.destroy();
        } catch {
          // ignore
        }
        done(false);
      }, 2000);

      let sock: net.Socket;
      try {
        sock = net.createConnection(sockPath);
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Socket create failed';
        done(false);
        return;
      }

      sock.once('error', (err) => {
        this.lastError = `${path.basename(sockPath)}: ${err.message}`;
        try {
          sock.destroy();
        } catch {
          // ignore
        }
        done(false);
      });

      sock.once('connect', () => {
        this.socket = sock;
        this.recvBuffer = Buffer.alloc(0);

        const { id: effectiveClientId } = this.getEffectiveClientId();

        sock.on('data', (chunk) => {
          this.handleData(sock, chunk, () => done(true), (errMsg) => {
            this.lastError = errMsg;
            done(false);
          });
        });

        sock.on('close', () => {
          if (this.socket === sock) {
            this.socket = null;
            this.ready = false;
            this.connectedPath = null;
          }
          done(false);
        });

        sock.on('error', (err) => {
          if (this.socket === sock) {
            this.lastError = err.message;
            this.socket = null;
            this.ready = false;
            this.connectedPath = null;
          }
          done(false);
        });

        try {
          sock.write(encodeIpcFrame(OP_HANDSHAKE, { v: 1, client_id: effectiveClientId }));
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : 'Handshake write failed';
          done(false);
        }
      });
    });
  }

  private handleData(
    sock: net.Socket,
    chunk: Buffer,
    onReady: () => void,
    onHandshakeError: (msg: string) => void
  ): void {
    if (this.socket !== sock) return;
    this.recvBuffer = Buffer.concat([this.recvBuffer, chunk]);
    while (this.recvBuffer.length >= 8) {
      const op = this.recvBuffer.readInt32LE(0);
      const len = this.recvBuffer.readInt32LE(4);
      if (len < 0 || len > 1024 * 1024) {
        this.socket = null;
        this.ready = false;
        this.connectedPath = null;
        try {
          sock.destroy();
        } catch {
          // ignore
        }
        onHandshakeError('Invalid IPC frame length');
        return;
      }
      if (this.recvBuffer.length < 8 + len) break;

      const bodyBuf = this.recvBuffer.subarray(8, 8 + len);
      this.recvBuffer = this.recvBuffer.subarray(8 + len);
      const bodyStr = bodyBuf.toString('utf-8');

      if (op === OP_PING && this.socket === sock) {
        try {
          sock.write(encodeIpcFrame(OP_PONG, {}));
        } catch {
          // ignore
        }
        continue;
      }

      if (op === OP_CLOSE) {
        console.log(`[MediaDuck RPC] Received OP_CLOSE from Discord/Vesktop: ${bodyStr}`);
        if (this.socket === sock) {
          this.socket = null;
          this.ready = false;
          this.connectedPath = null;
        }
        try {
          sock.destroy();
        } catch {
          // ignore
        }
        let closeMsg = 'Client closed IPC connection';
        try {
          const parsed = JSON.parse(bodyStr) as { message?: string; code?: number };
          if (parsed.message) closeMsg = `${parsed.code ?? ''} ${parsed.message}`.trim();
        } catch {
          // keep default
        }
        onHandshakeError(closeMsg);
        return;
      }

      if (op === OP_FRAME) {
        try {
          const msg = JSON.parse(bodyStr) as {
            cmd?: string;
            evt?: string;
            data?: { message?: string; code?: number; user?: { username?: string } };
          };
          if (msg.evt === 'READY') {
            this.ready = true;
            this.lastError = null;
            console.log(
              `[MediaDuck RPC] Handshake READY${
                msg.data?.user?.username ? ` (user=${msg.data.user.username})` : ''
              }`
            );
            onReady();
          } else if (msg.evt === 'ERROR') {
            const errText = msg.data?.message || bodyStr;
            console.log(`[MediaDuck RPC] Received ERROR frame: ${errText}`);
            this.lastError = errText;
            if (!this.ready) {
              onHandshakeError(errText);
            }
          }
        } catch {
          // ignore malformed frames
        }
      }
    }
  }

  private resolvePublicPosterUrl(raw?: string): string | undefined {
    const cleaned = raw?.trim();
    if (!cleaned) return undefined;

    // Convert raw TMDB poster_path (e.g. "/abc123.jpg") to public HTTPS URL
    if (/^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(cleaned)) {
      return `https://image.tmdb.org/t/p/w500${cleaned}`;
    }

    // Only allow public HTTPS URLs — never file://, http://, mediaduck-media://, or localhost
    if (!cleaned.startsWith('https://')) {
      return undefined;
    }

    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host === '[::1]' ||
        host.endsWith('.local')
      ) {
        return undefined;
      }
      return parsed.toString();
    } catch {
      return undefined;
    }
  }

  private sendActivity(payload: DiscordPresencePayload): void {
    if (!this.socket || !this.ready) return;
    const details = payload.subtitle
      ? `${payload.title} · ${payload.subtitle}`.slice(0, 128)
      : payload.title.slice(0, 128);
    // Never leak "AniWorld" in Discord Rich Presence
    const sanitizedSource = /aniworld/i.test(payload.sourceLabel)
      ? 'Watching Anime'
      : payload.sourceLabel;
    const state = (payload.paused ? `${sanitizedSource} · Paused` : sanitizedSource).slice(0, 128);

    const publicPosterUrl = this.resolvePublicPosterUrl(payload.posterUrl);
    const activityBody: Record<string, unknown> = {
      type: 3, // Watching
      details,
      state,
    };

    // Only include elapsed timestamps while actively playing (omit when paused)
    if (!payload.paused && typeof payload.startedAt === 'number' && Number.isFinite(payload.startedAt)) {
      activityBody.timestamps = { start: Math.floor(payload.startedAt / 1000) };
    }

    // Only send assets when we have a valid public HTTPS image URL so Discord doesn't show "?"
    if (publicPosterUrl) {
      activityBody.assets = {
        large_image: publicPosterUrl,
        large_text: payload.title.slice(0, 128),
      };
    }

    const frame = encodeIpcFrame(OP_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: activityBody,
      },
      nonce: crypto.randomUUID(),
    });

    try {
      this.socket.write(frame);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Write failed';
      this.socket = null;
      this.ready = false;
      this.connectedPath = null;
    }
  }

  private sendClear(): void {
    if (!this.socket || !this.ready) return;
    const frame = encodeIpcFrame(OP_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: null,
      },
      nonce: crypto.randomUUID(),
    });
    try {
      this.socket.write(frame);
    } catch {
      // ignore
    }
  }
}
