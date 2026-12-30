import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ImageCategory = 'posters' | 'backdrops' | 'stills' | 'profiles' | 'thumbs';

export class ImageCacheService {
  private cacheRoot: string;

  constructor(userDataDir: string) {
    this.cacheRoot = path.join(userDataDir, 'image-cache');
    for (const dir of ['posters', 'backdrops', 'stills', 'profiles', 'thumbs']) {
      fs.mkdirSync(path.join(this.cacheRoot, dir), { recursive: true });
    }
  }

  getCacheRoot(): string {
    return this.cacheRoot;
  }

  resolveProtocolPath(protocolUrl: string): string | null {
    if (!protocolUrl.startsWith('mediaduck-img://')) return null;
    const rel = protocolUrl.replace('mediaduck-img://', '').replace(/^\/+/, '');
    const normalized = path.normalize(rel);
    if (normalized.startsWith('..') || path.isAbsolute(normalized)) return null;
    const full = path.join(this.cacheRoot, normalized);
    if (!full.startsWith(this.cacheRoot)) return null;
    return full;
  }

  async cacheRemoteImage(
    remoteUrl: string | undefined,
    category: ImageCategory
  ): Promise<string | undefined> {
    if (!remoteUrl) return undefined;

    const hash = crypto.createHash('sha1').update(remoteUrl).digest('hex');
    const extMatch = remoteUrl.match(/\.(jpg|jpeg|png|webp)(?:\?|$)/i);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.jpg';
    const fileName = `${hash}${ext}`;
    const targetPath = path.join(this.cacheRoot, category, fileName);
    const protocolUri = `mediaduck-img://${category}/${fileName}`;

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
      return protocolUri;
    }

    try {
      const response = await fetch(remoteUrl, {
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) return undefined;
      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength === 0) return undefined;
      const tmp = `${targetPath}.tmp`;
      fs.writeFileSync(tmp, Buffer.from(arrayBuf));
      fs.renameSync(tmp, targetPath);
      return protocolUri;
    } catch {
      return undefined;
    }
  }

  async generateLocalThumbnail(
    videoFilePath: string,
    durationSeconds?: number
  ): Promise<string | undefined> {
    const hash = crypto.createHash('sha1').update(videoFilePath).digest('hex');
    const fileName = `${hash}.jpg`;
    const targetPath = path.join(this.cacheRoot, 'thumbs', fileName);
    const protocolUri = `mediaduck-img://thumbs/${fileName}`;

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
      return protocolUri;
    }

    const seekSeconds =
      durationSeconds && durationSeconds > 60
        ? Math.min(Math.round(durationSeconds * 0.15), 180)
        : 10;

    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          String(seekSeconds),
          '-i',
          videoFilePath,
          '-vframes',
          '1',
          '-vf',
          'scale=640:-2',
          '-q:v',
          '4',
          targetPath,
        ],
        { timeout: 12000 }
      );
      if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
        return protocolUri;
      }
    } catch {
      // ffmpeg unavailable or unreadable file — graceful fallback
    }
    return undefined;
  }

  clearAll(): number {
    let clearedBytes = 0;
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          try {
            clearedBytes += fs.statSync(full).size;
            fs.unlinkSync(full);
          } catch {
            // ignore
          }
        }
      }
    };
    walk(this.cacheRoot);
    return clearedBytes;
  }
}
