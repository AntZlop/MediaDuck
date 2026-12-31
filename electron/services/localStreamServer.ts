import { type ChildProcess, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type {
  AudioTrackInfo,
  LocalStreamSessionInfo,
  SubtitleTrackInfo,
} from '../../src/types/media';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LANGUAGE_NAMES: Record<string, string> = {
  de: 'Deutsch',
  deu: 'Deutsch',
  ger: 'Deutsch',
  en: 'Englisch',
  eng: 'Englisch',
  ja: 'Japanisch',
  jpn: 'Japanisch',
  fr: 'Französisch',
  fra: 'Französisch',
  fre: 'Französisch',
  es: 'Spanisch',
  spa: 'Spanisch',
  it: 'Italienisch',
  ita: 'Italienisch',
  pt: 'Portugiesisch',
  por: 'Portugiesisch',
  ru: 'Russisch',
  rus: 'Russisch',
  ko: 'Koreanisch',
  kor: 'Koreanisch',
  zh: 'Chinesisch',
  zho: 'Chinesisch',
  chi: 'Chinesisch',
  nl: 'Niederländisch',
  nld: 'Niederländisch',
  dut: 'Niederländisch',
  pl: 'Polnisch',
  pol: 'Polnisch',
  tr: 'Türkisch',
  tur: 'Türkisch',
  ar: 'Arabisch',
  ara: 'Arabisch',
  sv: 'Schwedisch',
  swe: 'Schwedisch',
  da: 'Dänisch',
  dan: 'Dänisch',
  no: 'Norwegisch',
  nor: 'Norwegisch',
  fi: 'Finnisch',
  fin: 'Finnisch',
  cs: 'Tschechisch',
  ces: 'Tschechisch',
  cze: 'Tschechisch',
  hu: 'Ungarisch',
  hun: 'Ungarisch',
  und: 'Unbekannt',
};

const TEXT_SUBTITLE_CODECS = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
  'utf8',
]);

const ASS_SUBTITLE_CODECS = new Set(['ass', 'ssa']);

const FONT_ATTACHMENT_CODECS = new Set(['ttf', 'otf', 'ttc', 'woff', 'woff2']);
const FONT_ATTACHMENT_EXTS = new Set(['.ttf', '.otf', '.ttc', '.woff', '.woff2']);

const JASSUB_ASSET_MIME: Record<string, string> = {
  'worker.js': 'text/javascript; charset=utf-8',
  'jassub-worker-modern.js': 'text/javascript; charset=utf-8',
  'jassub-worker.js': 'text/javascript; charset=utf-8',
  'jassub-worker-modern.wasm': 'application/wasm',
  'jassub-worker.wasm': 'application/wasm',
  'default.woff2': 'font/woff2',
};

function isFontAttachmentStream(stream: FfprobeRawStream): boolean {
  if (stream.codec_type !== 'attachment') return false;
  const codec = (stream.codec_name ?? '').toLowerCase();
  if (FONT_ATTACHMENT_CODECS.has(codec)) return true;
  const mimetype = (getTagValue(stream.tags, ['mimetype']) ?? '').toLowerCase();
  if (
    mimetype.includes('font') ||
    mimetype.includes('truetype') ||
    mimetype.includes('opentype')
  ) {
    return true;
  }
  const filename = (getTagValue(stream.tags, ['filename']) ?? '').toLowerCase();
  return FONT_ATTACHMENT_EXTS.has(path.extname(filename));
}

function getFontMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.otf') return 'font/otf';
  if (ext === '.woff2') return 'font/woff2';
  if (ext === '.woff') return 'font/woff';
  if (ext === '.ttc') return 'font/collection';
  return 'font/ttf';
}

function getVideoTempCacheDir(filePath: string): string {
  let fingerprint = filePath;
  try {
    const stat = fs.statSync(filePath);
    fingerprint = `${filePath}|${stat.size}|${Math.floor(stat.mtimeMs)}`;
  } catch {
    // ignore stat errors
  }
  const hash = crypto.createHash('sha1').update(fingerprint).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), 'mediaduck-ass-cache', hash);
}

interface FontAttachmentMeta {
  streamIndex: number;
  filename: string;
  ext: string;
}

const BITMAP_SUBTITLE_CODECS = new Set([
  'hdmv_pgs_subtitle',
  'pgssub',
  'dvd_subtitle',
  'dvb_subtitle',
  'xsub',
]);

const STANDARD_8BIT_PIX_FMTS = new Set(['yuv420p', 'yuvj420p']);
const CHROMIUM_DIRECT_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const DIRECT_PLAY_CONTAINERS = new Set(['.mp4', '.m4v', '.webm']);

function isStandard8BitH264(codec: string, pixFmt?: string): boolean {
  const c = codec.toLowerCase();
  const p = (pixFmt ?? '').toLowerCase();
  return (c === 'h264' || c === 'avc') && STANDARD_8BIT_PIX_FMTS.has(p);
}

function isDirectPlayVideoCompatible(ext: string, codec: string, pixFmt?: string): boolean {
  if (ext === '.webm') {
    const c = codec.toLowerCase();
    const p = (pixFmt ?? '').toLowerCase();
    return (c === 'vp8' || c === 'vp9') && (!p || STANDARD_8BIT_PIX_FMTS.has(p));
  }
  return isStandard8BitH264(codec, pixFmt);
}

interface FfprobeRawStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  has_b_frames?: number;
  start_time?: string;
  channels?: number;
  channel_layout?: string;
  disposition?: {
    default?: number;
    forced?: number;
  };
  tags?: Record<string, string>;
}

interface FfprobeRawResult {
  streams?: FfprobeRawStream[];
  format?: {
    duration?: string;
    start_time?: string;
    format_name?: string;
  };
}

interface RegisteredStreamSession {
  id: string;
  filePath: string;
  cacheDir: string;
  durationSeconds: number;
  videoCodec: string;
  videoPixelFormat?: string;
  videoStartTime: number;
  videoHasBFrames: number;
  requiresVideoTranscode: boolean;
  canDirectPlay: boolean;
  audioTracks: AudioTrackInfo[];
  subtitleTracks: SubtitleTrackInfo[];
  fontAttachments: FontAttachmentMeta[];
  extractedFontsPromise: Promise<string[]> | null;
  sidecarSubtitles: Map<string, string>;
  subtitleCache: Map<string, string>;
  assCache: Map<string, string>;
  activeFfmpeg: Set<ChildProcess>;
  createdAt: number;
}

function parseStartTime(raw?: string): number {
  if (!raw) return 0;
  const val = Number(raw);
  return Number.isFinite(val) ? val : 0;
}

function hasStreamTimestampOffset(videoStart: number, audioStart?: number): boolean {
  const aStart = audioStart ?? 0;
  return (
    Math.abs(videoStart) > 0.015 ||
    Math.abs(aStart) > 0.015 ||
    Math.abs(videoStart - aStart) > 0.015
  );
}

function getTagValue(tags: Record<string, string> | undefined, keys: string[]): string | undefined {
  if (!tags) return undefined;
  for (const key of keys) {
    if (tags[key]) return tags[key];
  }
  const lowerEntries = Object.entries(tags).map(([k, v]) => [k.toLowerCase(), v] as const);
  for (const key of keys) {
    const lk = key.toLowerCase();
    const hit = lowerEntries.find(([k]) => k === lk);
    if (hit?.[1]) return hit[1];
  }
  return undefined;
}

function formatLanguage(code?: string): string {
  if (!code || !code.trim()) return 'Unbekannt';
  const normalized = code.trim().toLowerCase().split(/[-_]/)[0];
  return LANGUAGE_NAMES[normalized] ?? normalized.toUpperCase();
}

function formatChannelsReadable(channels?: number, layout?: string): string {
  if (channels) {
    if (channels >= 8) return '7.1';
    if (channels >= 6) return '5.1';
    if (channels === 2) return 'Stereo';
    if (channels === 1) return 'Mono';
    return `${channels}ch`;
  }
  const lower = (layout ?? '').toLowerCase();
  if (lower.includes('7.1')) return '7.1';
  if (lower.includes('5.1')) return '5.1';
  if (lower.includes('stereo')) return 'Stereo';
  if (lower.includes('mono')) return 'Mono';
  return '';
}

function formatAudioCodecName(codec: string, profile?: string): string {
  const c = codec.toLowerCase();
  const p = (profile ?? '').toLowerCase();
  if (c === 'truehd') return p.includes('atmos') ? 'TrueHD Atmos' : 'TrueHD';
  if (c === 'eac3') return p.includes('atmos') || p.includes('joc') ? 'DD+ Atmos' : 'DD+';
  if (c === 'ac3') return 'AC3';
  if (c === 'dts') {
    if (p.includes('ma')) return 'DTS-HD MA';
    if (p.includes('hra')) return 'DTS-HD';
    return 'DTS';
  }
  if (c === 'flac') return 'FLAC';
  if (c === 'aac') return 'AAC';
  if (c === 'opus') return 'Opus';
  if (c === 'mp3') return 'MP3';
  if (c.startsWith('pcm_')) return 'PCM';
  return c.toUpperCase();
}

function formatSubtitleCodecName(codec: string): string {
  const c = codec.toLowerCase();
  if (c === 'hdmv_pgs_subtitle' || c === 'pgssub') return 'PGS';
  if (c === 'dvd_subtitle') return 'VobSub';
  if (c === 'dvb_subtitle') return 'DVB';
  if (c === 'subrip' || c === 'srt') return 'SRT';
  if (c === 'ass') return 'ASS';
  if (c === 'ssa') return 'SSA';
  if (c === 'webvtt' || c === 'vtt') return 'VTT';
  if (c === 'mov_text') return 'TX3G';
  return c.toUpperCase();
}

function isRedundantAudioTitle(title: string): boolean {
  const t = title.trim().toLowerCase();
  if (!t) return true;
  // Common MakeMKV / Blu-ray generic channel/codec titles that don't identify language
  return /^(?:surround\s*)?(?:7\.1|5\.1|2\.0|stereo|mono|dts(?:-?hd)?(?:\s*ma)?|truehd|ac3|eac3|dd\+?|aac|flac|pcm|lpcm|audio\s*\d*)[\s\d.]*$/i.test(
    t
  );
}

function buildAudioLabel(
  codec: string,
  profile?: string,
  channels?: number,
  channelLayout?: string,
  language?: string,
  title?: string
): string {
  const langName = formatLanguage(language);
  const ch = formatChannelsReadable(channels, channelLayout);
  const codecName = formatAudioCodecName(codec, profile);

  const techPart = ch ? `${ch} (${codecName})` : `(${codecName})`;
  let label = `${langName} · ${techPart}`;

  if (title && title.trim() && !isRedundantAudioTitle(title)) {
    const cleanTitle = title.trim();
    if (
      cleanTitle.toLowerCase() !== langName.toLowerCase() &&
      !label.toLowerCase().includes(cleanTitle.toLowerCase())
    ) {
      label = `${label} — ${cleanTitle}`;
    }
  }
  return label;
}

function buildSubtitleLabel(
  formatLabel: string,
  language?: string,
  title?: string,
  isForced?: boolean,
  isExternal?: boolean
): string {
  const langName = formatLanguage(language);
  let base = langName;

  if (title && title.trim()) {
    const clean = title.trim();
    if (
      clean.toLowerCase() !== langName.toLowerCase() &&
      !/^(?:forced|full|sdh|subtitles?|track\s*\d*)$/i.test(clean)
    ) {
      base = `${langName} · ${clean}`;
    }
  }

  const tags: string[] = [];
  if (isForced && !base.toLowerCase().includes('forced')) tags.push('Forced');
  if (isExternal) tags.push('Extern');
  tags.push(formatLabel);

  return `${base} (${tags.join(', ')})`;
}

function deduplicateLabels<T extends { label: string }>(items: T[]): T[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return items.map((item) => {
    if ((counts.get(item.label) ?? 0) <= 1) return item;
    const idx = (seen.get(item.label) ?? 0) + 1;
    seen.set(item.label, idx);
    return { ...item, label: `${item.label} #${idx}` };
  });
}

function findSidecarSubtitles(
  videoFilePath: string
): Array<{ filePath: string; label?: string; language?: string; ext: string }> {
  const results: Array<{ filePath: string; label?: string; language?: string; ext: string }> = [];
  const dir = path.dirname(videoFilePath);
  const videoBase = path.basename(videoFilePath, path.extname(videoFilePath));
  const subExts = new Set(['.srt', '.vtt', '.ass', '.ssa']);

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!subExts.has(ext)) continue;
      const base = path.basename(entry.name, ext);
      if (
        base === videoBase ||
        base.startsWith(`${videoBase}.`) ||
        base.startsWith(`${videoBase}_`)
      ) {
        const suffix = base.slice(videoBase.length).replace(/^[._-]+/, '').trim();
        const tokens = suffix ? suffix.split(/[._-]/).filter(Boolean) : [];
        const langCandidate = tokens[0]?.toLowerCase();
        const language =
          langCandidate && LANGUAGE_NAMES[langCandidate] ? langCandidate : undefined;
        const extraLabel =
          tokens.length > (language ? 1 : 0)
            ? tokens.slice(language ? 1 : 0).join(' ')
            : undefined;
        results.push({
          filePath: path.join(dir, entry.name),
          language,
          label: extraLabel,
          ext: ext.slice(1).toLowerCase(),
        });
      }
    }
  } catch {
    // ignore directory read errors
  }

  return results;
}

function parseVttTimeSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function formatVttTimeSec(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
    secs
  ).padStart(2, '0')}.${String(Math.min(ms, 999)).padStart(3, '0')}`;
}

function normalizeAndShiftVtt(rawVtt: string, offsetSeconds: number): string {
  const cleaned = rawVtt.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const body = cleaned.startsWith('WEBVTT') ? cleaned : `WEBVTT\n\n${cleaned}`;
  if (offsetSeconds <= 0.05) return body;

  const blocks = body.split(/\n{2,}/);
  const out: string[] = ['WEBVTT'];

  for (const block of blocks) {
    const lines = block.split('\n');
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;

    const timeLine = lines[arrowIdx];
    const [startRaw, restRaw] = timeLine.split('-->');
    if (!startRaw || !restRaw) continue;

    const restTokens = restRaw.trim().split(/\s+/);
    const endRaw = restTokens[0];
    const cueSettings = restTokens.slice(1).join(' ');

    const start = parseVttTimeSec(startRaw) - offsetSeconds;
    const end = parseVttTimeSec(endRaw) - offsetSeconds;
    if (end <= 0) continue;

    const shiftedStart = formatVttTimeSec(Math.max(0, start));
    const shiftedEnd = formatVttTimeSec(end);
    const payload = lines.slice(arrowIdx + 1).join('\n').trim();
    if (!payload) continue;

    out.push(
      `${shiftedStart} --> ${shiftedEnd}${cueSettings ? ` ${cueSettings}` : ''}\n${payload}`
    );
  }

  return `${out.join('\n\n')}\n`;
}

function safeEnd(res: http.ServerResponse, body?: string): void {
  if (res.writableEnded || res.destroyed) return;
  try {
    if (body !== undefined) {
      res.end(body);
    } else {
      res.end();
    }
  } catch {
    // ignore late stream close errors
  }
}

function safeWriteHead(
  res: http.ServerResponse,
  statusCode: number,
  headers?: http.OutgoingHttpHeaders
): boolean {
  if (res.headersSent || res.writableEnded || res.destroyed) return false;
  try {
    res.writeHead(statusCode, headers);
    return true;
  } catch {
    return false;
  }
}

export class LocalStreamServer {
  private server: http.Server | null = null;
  private port = 0;
  private token = crypto.randomBytes(16).toString('hex');
  private sessions = new Map<string, RegisteredStreamSession>();
  private nvencChecked = false;
  private nvencAvailable = false;

  private async detectNvenc(): Promise<boolean> {
    if (this.nvencChecked) return this.nvencAvailable;
    this.nvencChecked = true;
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=256x256:d=0.1',
          '-frames:v',
          '1',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'h264_nvenc',
          '-preset',
          'p4',
          '-cq',
          '20',
          '-f',
          'null',
          '-',
        ],
        { timeout: 5000 }
      );
      this.nvencAvailable = true;
      console.log('[MediaDuck Stream] Hardware encoder detected: h264_nvenc');
    } catch {
      this.nvencAvailable = false;
      console.log('[MediaDuck Stream] Using software encoder: libx264');
    }
    return this.nvencAvailable;
  }

  async start(): Promise<number> {
    if (this.server && this.port > 0) return this.port;

    this.server = http.createServer((req, res) => {
      // Prevent uncaught stream error exceptions on aborted sockets
      res.on('error', () => {});
      req.on('error', () => {});
      void this.handleRequest(req, res).catch((err) => {
        console.error('[MediaDuck Stream] Unhandled request error:', err);
        safeWriteHead(res, 500, { 'Content-Type': 'text/plain' });
        safeEnd(res, 'Internal stream error');
      });
    });

    return new Promise((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
          resolve(this.port);
        } else {
          reject(new Error('Failed to bind local media stream server.'));
        }
      });
    });
  }

  getBaseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private killAllActiveStreams(): void {
    for (const s of this.sessions.values()) {
      for (const proc of s.activeFfmpeg) {
        try {
          proc.stdout?.removeAllListeners();
          proc.stdout?.destroy();
          if (!proc.killed && proc.exitCode === null) {
            proc.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
      }
      s.activeFfmpeg.clear();
    }
  }

  async createSession(filePath: string): Promise<LocalStreamSessionInfo> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Media file not found: ${filePath}`);
    }
    await this.start();

    // Cleanly terminate any previously running playback FFmpeg processes before switching files
    this.killAllActiveStreams();

    if (this.sessions.size >= 8) {
      const oldest = Array.from(this.sessions.values()).sort(
        (a, b) => a.createdAt - b.createdAt
      )[0];
      if (oldest) this.closeSession(oldest.id);
    }

    const [probe, hasNvenc] = await Promise.all([
      this.probeTracks(filePath),
      this.detectNvenc(),
    ]);
    const id = crypto.randomBytes(10).toString('hex');
    const ext = path.extname(filePath).toLowerCase();

    const sidecars = findSidecarSubtitles(filePath);
    const sidecarMap = new Map<string, string>();
    const rawSubtitles: SubtitleTrackInfo[] = [...probe.subtitleTracks];

    sidecars.forEach((sc, idx) => {
      const trackKey = `ext-${idx}`;
      const formatLabel = formatSubtitleCodecName(sc.ext);
      sidecarMap.set(trackKey, sc.filePath);
      rawSubtitles.push({
        id: trackKey,
        streamIndex: -1,
        subIndex: -1,
        codec: sc.ext,
        formatLabel,
        language: sc.language,
        title: sc.label,
        label: buildSubtitleLabel(formatLabel, sc.language, sc.label, false, true),
        isDefault: false,
        isForced: false,
        isTextBased: true,
        isAss: ASS_SUBTITLE_CODECS.has(sc.ext.toLowerCase()),
        isBitmap: false,
        isExternal: true,
      });
    });

    const subtitleTracks = deduplicateLabels(rawSubtitles);
    const audioTracks = deduplicateLabels(probe.audioTracks);

    const firstAudio = audioTracks[0];
    const is8BitH264 = isStandard8BitH264(probe.videoCodec, probe.videoPixelFormat);
    const hasInitialTsOffset = hasStreamTimestampOffset(
      probe.videoStartTime,
      firstAudio?.startTime
    );
    const firstAudioNeedsTranscode = Boolean(
      firstAudio &&
        !(firstAudio.codec.toLowerCase() === 'aac' && (firstAudio.channels ?? 2) <= 2)
    );
    const canDirectPlay =
      DIRECT_PLAY_CONTAINERS.has(ext) &&
      !hasInitialTsOffset &&
      isDirectPlayVideoCompatible(ext, probe.videoCodec, probe.videoPixelFormat) &&
      (!firstAudio || CHROMIUM_DIRECT_AUDIO_CODECS.has(firstAudio.codec.toLowerCase()));

    // Transcode video to locked-timestamp 8-bit H.264 whenever:
    // - Video is not standard 8-bit H.264 (HEVC, 10-bit, VC-1, MPEG-2)
    // - Stream start_time values are non-zero or mismatched (split Blu-ray episodes)
    // - MKV has B-frames while audio is transcoded (prevents 83–167ms B-frame CTS drift in fMP4)
    const hasBFrameRemuxDriftRisk =
      !canDirectPlay && probe.videoHasBFrames > 0 && firstAudioNeedsTranscode;
    const requiresVideoTranscode =
      !is8BitH264 || hasInitialTsOffset || hasBFrameRemuxDriftRisk;
    const preferredVideoEncoder: 'nvenc' | 'x264' | 'copy' = requiresVideoTranscode
      ? hasNvenc
        ? 'nvenc'
        : 'x264'
      : 'copy';

    const session: RegisteredStreamSession = {
      id,
      filePath,
      cacheDir: getVideoTempCacheDir(filePath),
      durationSeconds: probe.durationSeconds,
      videoCodec: probe.videoCodec,
      videoPixelFormat: probe.videoPixelFormat,
      videoStartTime: probe.videoStartTime,
      videoHasBFrames: probe.videoHasBFrames,
      requiresVideoTranscode,
      canDirectPlay,
      audioTracks,
      subtitleTracks,
      fontAttachments: probe.fontAttachments,
      extractedFontsPromise: null,
      sidecarSubtitles: sidecarMap,
      subtitleCache: new Map(),
      assCache: new Map(),
      activeFfmpeg: new Set(),
      createdAt: Date.now(),
    };

    this.sessions.set(id, session);

    return {
      sessionId: id,
      baseUrl: this.getBaseUrl(),
      token: this.token,
      durationSeconds: probe.durationSeconds,
      videoCodec: probe.videoCodec,
      videoPixelFormat: probe.videoPixelFormat,
      requiresVideoTranscode,
      preferredVideoEncoder,
      canDirectPlay,
      hasEmbeddedFonts: probe.fontAttachments.length > 0,
      audioTracks,
      subtitleTracks,
    };
  }

  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    for (const proc of session.activeFfmpeg) {
      try {
        proc.stdout?.removeAllListeners();
        proc.stdout?.destroy();
        if (!proc.killed && proc.exitCode === null) {
          proc.kill('SIGKILL');
        }
      } catch {
        // ignore
      }
    }
    session.activeFfmpeg.clear();
    this.sessions.delete(sessionId);
  }

  stop(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.closeSession(id);
    }
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
      this.port = 0;
    }
  }

  private async probeTracks(filePath: string): Promise<{
    durationSeconds: number;
    videoCodec: string;
    videoPixelFormat?: string;
    videoStartTime: number;
    videoHasBFrames: number;
    audioTracks: AudioTrackInfo[];
    subtitleTracks: SubtitleTrackInfo[];
    fontAttachments: FontAttachmentMeta[];
  }> {
    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          filePath,
        ],
        { timeout: 12000, maxBuffer: 8 * 1024 * 1024 }
      );

      const parsed = JSON.parse(stdout) as FfprobeRawResult;
      const streams = parsed.streams ?? [];
      const videoStream = streams.find((s) => s.codec_type === 'video');
      const rawAudio = streams.filter((s) => s.codec_type === 'audio');
      const rawSubs = streams.filter((s) => s.codec_type === 'subtitle');
      const rawFonts = streams.filter((s) => isFontAttachmentStream(s));

      const durationRaw = parsed.format?.duration ? Number(parsed.format.duration) : 0;
      const durationSeconds = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0;

      const audioTracks: AudioTrackInfo[] = rawAudio.map((s, audioIndex) => {
        const codec = (s.codec_name ?? 'unknown').toLowerCase();
        const language = getTagValue(s.tags, ['language', 'lang']);
        const title = getTagValue(s.tags, ['title']);
        return {
          streamIndex: s.index,
          audioIndex,
          codec,
          language,
          title,
          channels: s.channels,
          channelLayout: s.channel_layout,
          startTime: parseStartTime(s.start_time),
          isDefault: Boolean(s.disposition?.default),
          label: buildAudioLabel(
            codec,
            s.profile,
            s.channels,
            s.channel_layout,
            language,
            title
          ),
        };
      });

      const subtitleTracks: SubtitleTrackInfo[] = rawSubs.map((s, subIndex) => {
        const codec = (s.codec_name ?? 'unknown').toLowerCase();
        const language = getTagValue(s.tags, ['language', 'lang']);
        const title = getTagValue(s.tags, ['title']);
        const isForced = Boolean(s.disposition?.forced);
        const isTextBased = TEXT_SUBTITLE_CODECS.has(codec);
        const isAss = ASS_SUBTITLE_CODECS.has(codec);
        const isBitmap = BITMAP_SUBTITLE_CODECS.has(codec);
        const formatLabel = formatSubtitleCodecName(codec);
        return {
          id: `sub-${subIndex}`,
          streamIndex: s.index,
          subIndex,
          codec,
          formatLabel,
          language,
          title,
          isDefault: Boolean(s.disposition?.default),
          isForced,
          isTextBased,
          isAss,
          isBitmap,
          isExternal: false,
          label: buildSubtitleLabel(formatLabel, language, title, isForced, false),
        };
      });

      const fontAttachments: FontAttachmentMeta[] = rawFonts.map((s, idx) => {
        const origName = getTagValue(s.tags, ['filename']) ?? `font_${idx}.ttf`;
        const rawExt = path.extname(origName).toLowerCase();
        const codec = (s.codec_name ?? '').toLowerCase();
        const ext = FONT_ATTACHMENT_EXTS.has(rawExt)
          ? rawExt
          : FONT_ATTACHMENT_CODECS.has(codec)
          ? `.${codec}`
          : '.ttf';
        const safeBase = path
          .basename(origName, rawExt)
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .slice(0, 64);
        return {
          streamIndex: s.index,
          filename: `${String(s.index).padStart(2, '0')}_${safeBase || `font_${idx}`}${ext}`,
          ext,
        };
      });

      return {
        durationSeconds,
        videoCodec: (videoStream?.codec_name ?? 'unknown').toLowerCase(),
        videoPixelFormat: videoStream?.pix_fmt?.toLowerCase(),
        videoStartTime: parseStartTime(videoStream?.start_time ?? parsed.format?.start_time),
        videoHasBFrames: videoStream?.has_b_frames ?? 0,
        audioTracks,
        subtitleTracks,
        fontAttachments,
      };
    } catch {
      return {
        durationSeconds: 0,
        videoCodec: 'unknown',
        videoPixelFormat: undefined,
        videoStartTime: 0,
        videoHasBFrames: 0,
        audioTracks: [],
        subtitleTracks: [],
        fontAttachments: [],
      };
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!res.headersSent) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
    }

    if (req.method === 'OPTIONS') {
      safeWriteHead(res, 204);
      safeEnd(res);
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    if (url.searchParams.get('token') !== this.token) {
      safeWriteHead(res, 403, { 'Content-Type': 'text/plain' });
      safeEnd(res, 'Forbidden');
      return;
    }

    const parts = url.pathname.split('/').filter(Boolean);

    // /direct/:sessionId
    if (parts[0] === 'direct' && parts[1]) {
      const session = this.sessions.get(parts[1]);
      if (!session) {
        safeWriteHead(res, 404);
        safeEnd(res, 'Session not found');
        return;
      }
      this.serveDirectFile(session, req, res);
      return;
    }

    // /stream/:sessionId?audio=0&start=120&forceTranscode=0&burnSub=0&audioDelayMs=0
    if (parts[0] === 'stream' && parts[1]) {
      const session = this.sessions.get(parts[1]);
      if (!session) {
        safeWriteHead(res, 404);
        safeEnd(res, 'Session not found');
        return;
      }
      const audioIndex = Math.max(0, Number(url.searchParams.get('audio') ?? 0) || 0);
      const startSeconds = Math.max(0, Number(url.searchParams.get('start') ?? 0) || 0);
      const forceTranscode = url.searchParams.get('forceTranscode') === '1';
      const rawDelay = Number(url.searchParams.get('audioDelayMs') ?? 0);
      const audioDelayMs = Number.isFinite(rawDelay)
        ? Math.max(-500, Math.min(500, Math.round(rawDelay)))
        : 0;
      const burnSubParam = url.searchParams.get('burnSub');
      const burnSubIndex =
        burnSubParam !== null && burnSubParam !== '' && Number.isInteger(Number(burnSubParam))
          ? Number(burnSubParam)
          : null;

      this.serveRemuxedStream(
        session,
        audioIndex,
        startSeconds,
        forceTranscode,
        burnSubIndex,
        audioDelayMs,
        req,
        res
      );
      return;
    }

    // /jassub/:assetFile
    if (parts[0] === 'jassub' && parts[1]) {
      this.serveJassubAsset(decodeURIComponent(parts[1]), res);
      return;
    }

    // /fonts/:sessionId (JSON manifest) or /fonts/:sessionId/:fontFile (binary font)
    if (parts[0] === 'fonts' && parts[1]) {
      const session = this.sessions.get(parts[1]);
      if (!session) {
        safeWriteHead(res, 404);
        safeEnd(res, 'Session not found');
        return;
      }
      if (!parts[2]) {
        await this.serveFontManifest(session, res);
      } else {
        await this.serveExtractedFont(session, decodeURIComponent(parts[2]), res);
      }
      return;
    }

    // /subtitles/:sessionId/:trackId.(vtt|ass)?start=0
    if (parts[0] === 'subtitles' && parts[1] && parts[2]) {
      const session = this.sessions.get(parts[1]);
      if (!session) {
        safeWriteHead(res, 404);
        safeEnd(res, 'Session not found');
        return;
      }
      const rawTrackParam = decodeURIComponent(parts[2]);
      if (/\.ass$/i.test(rawTrackParam)) {
        const trackId = rawTrackParam.replace(/\.ass$/i, '');
        await this.serveSubtitleAss(session, trackId, res);
        return;
      }
      const trackId = rawTrackParam.replace(/\.vtt$/i, '');
      const startSeconds = Math.max(0, Number(url.searchParams.get('start') ?? 0) || 0);
      await this.serveSubtitleVtt(session, trackId, startSeconds, res);
      return;
    }

    safeWriteHead(res, 404);
    safeEnd(res, 'Not found');
  }

  private serveDirectFile(
    session: RegisteredStreamSession,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): void {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(session.filePath);
    } catch {
      safeWriteHead(res, 404);
      safeEnd(res, 'File missing');
      return;
    }

    const ext = path.extname(session.filePath).toLowerCase();
    const contentType = ext === '.webm' ? 'video/webm' : 'video/mp4';
    const fileSize = stat.size;
    const rangeHeader = req.headers.range;

    let stream: fs.ReadStream;

    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      const start = match && match[1] ? Number(match[1]) : 0;
      const end =
        match && match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;

      if (start >= fileSize || start > end) {
        safeWriteHead(res, 416, { 'Content-Range': `bytes */${fileSize}` });
        safeEnd(res);
        return;
      }

      if (
        !safeWriteHead(res, 206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        })
      ) {
        return;
      }

      stream = fs.createReadStream(session.filePath, { start, end });
    } else {
      if (
        !safeWriteHead(res, 200, {
          'Content-Length': fileSize,
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        })
      ) {
        return;
      }
      stream = fs.createReadStream(session.filePath);
    }

    const cleanup = () => {
      stream.removeAllListeners();
      if (!stream.destroyed) stream.destroy();
    };

    stream.on('error', () => {
      cleanup();
      safeEnd(res);
    });
    stream.on('data', (chunk) => {
      if (res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        const ok = res.write(chunk);
        if (!ok) {
          stream.pause();
          res.once('drain', () => {
            if (!stream.destroyed && !res.writableEnded && !res.destroyed) {
              stream.resume();
            }
          });
        }
      } catch {
        cleanup();
      }
    });
    stream.on('end', () => {
      safeEnd(res);
    });

    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  private serveRemuxedStream(
    session: RegisteredStreamSession,
    audioIndex: number,
    startSeconds: number,
    forceTranscode: boolean,
    burnSubIndex: number | null,
    audioDelayMs: number,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): void {
    // Kill ALL active FFmpeg streams across sessions so switching episodes/seeking never collides
    this.killAllActiveStreams();

    const selectedAudio =
      session.audioTracks.find((t) => t.audioIndex === audioIndex) ?? session.audioTracks[0];

    const isBurningBitmapSub = burnSubIndex !== null && burnSubIndex >= 0;
    const hasTrackTsOffset = hasStreamTimestampOffset(
      session.videoStartTime,
      selectedAudio?.startTime
    );
    const audioNeedsTranscode = Boolean(
      selectedAudio &&
        !(
          selectedAudio.codec.toLowerCase() === 'aac' &&
          (selectedAudio.channels ?? 2) <= 2 &&
          audioDelayMs === 0
        )
    );
    const hasBFrameSyncRisk = session.videoHasBFrames > 0 && audioNeedsTranscode;

    // Only copy video losslessly when it is standard 8-bit H.264 (yuv420p), not burning subtitles,
    // no B-frame fMP4 drift risk with transcoded audio, and clean 0-aligned start_time values.
    // Split Blu-ray TV episodes automatically fall back to fast H.264 transcode (NVENC / libx264) for locked timestamps.
    const canCopyVideo =
      !isBurningBitmapSub &&
      !forceTranscode &&
      !hasTrackTsOffset &&
      !hasBFrameSyncRisk &&
      !session.requiresVideoTranscode &&
      isStandard8BitH264(session.videoCodec, session.videoPixelFormat);

    const buildAudioFilter = (): string => {
      const filters: string[] = [];
      if (audioDelayMs > 0) {
        filters.push(`adelay=${audioDelayMs}:all=1`);
      } else if (audioDelayMs < 0) {
        const trimSec = (Math.abs(audioDelayMs) / 1000).toFixed(3);
        filters.push(`atrim=start=${trimSec}`, 'asetpts=PTS-STARTPTS');
      }
      filters.push('aresample=async=1000:first_pts=0');
      return filters.join(',');
    };

    const buildArgs = (useNvenc: boolean): string[] => {
      const args: string[] = ['-hide_banner', '-loglevel', 'error'];

      if (startSeconds > 0.25) {
        args.push('-ss', startSeconds.toFixed(2));
      } else if (canCopyVideo) {
        // Preserve MKV container start offsets cleanly when remuxing from start
        args.push('-copyts', '-start_at_zero');
      }

      args.push('-i', session.filePath);

      if (isBurningBitmapSub) {
        // Scale Blu-ray PGS (1080p) or DVD VobSub (480p) to match video resolution and overlay onto video
        args.push(
          '-filter_complex',
          `[0:s:${burnSubIndex}][0:v:0]scale2ref[sub][vid];[vid][sub]overlay=eof_action=pass,format=yuv420p[v]`,
          '-map',
          '[v]'
        );
      } else {
        args.push('-map', '0:v:0');
      }

      if (selectedAudio) {
        args.push('-map', `0:a:${selectedAudio.audioIndex}?`);
      }

      if (canCopyVideo) {
        args.push('-c:v', 'copy');
      } else if (useNvenc) {
        args.push(
          '-c:v',
          'h264_nvenc',
          '-preset',
          'p4',
          '-cq',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-bf',
          '0',
          '-g',
          '48'
        );
      } else {
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-bf',
          '0',
          '-g',
          '48'
        );
      }

      if (selectedAudio) {
        const audioCodec = selectedAudio.codec.toLowerCase();
        const channels = selectedAudio.channels ?? 2;
        if (audioCodec === 'aac' && channels <= 2 && canCopyVideo && audioDelayMs === 0) {
          args.push('-c:a', 'copy');
        } else {
          args.push(
            '-c:a',
            'aac',
            '-b:a',
            '256k',
            '-ac',
            '2',
            '-ar',
            '48000',
            '-af',
            buildAudioFilter()
          );
        }
      } else {
        args.push('-an');
      }

      args.push(
        '-sn',
        '-dn',
        '-muxdelay',
        '0',
        '-muxpreload',
        '0',
        '-avoid_negative_ts',
        'make_zero',
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        'pipe:1'
      );

      return args;
    };

    if (
      !safeWriteHead(res, 200, {
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store',
        'Transfer-Encoding': 'chunked',
      })
    ) {
      return;
    }

    let cleanedUp = false;
    let currentProc: ChildProcess | null = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (currentProc) {
        session.activeFfmpeg.delete(currentProc);
        if (currentProc.stdout) {
          currentProc.stdout.removeAllListeners('data');
          currentProc.stdout.removeAllListeners('end');
          if (!currentProc.stdout.destroyed) {
            try {
              currentProc.stdout.destroy();
            } catch {
              // ignore
            }
          }
        }
        if (!currentProc.killed && currentProc.exitCode === null) {
          try {
            currentProc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
        currentProc = null;
      }
      safeEnd(res);
    };

    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    const launchFfmpeg = (useNvenc: boolean) => {
      if (cleanedUp || res.writableEnded || res.destroyed) return;
      const args = buildArgs(useNvenc);
      const ffmpeg = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      currentProc = ffmpeg;
      session.activeFfmpeg.add(ffmpeg);

      let bytesWritten = 0;
      let stderrLog = '';

      const onDrain = () => {
        if (!cleanedUp && currentProc === ffmpeg && ffmpeg.stdout && !ffmpeg.stdout.destroyed) {
          ffmpeg.stdout.resume();
        }
      };

      ffmpeg.stderr.on('error', () => {});
      ffmpeg.stderr.on('data', (chunk: Buffer) => {
        if (stderrLog.length < 2048) {
          stderrLog += chunk.toString('utf-8');
        }
      });

      ffmpeg.stdout.on('error', () => {
        if (currentProc === ffmpeg) cleanup();
      });

      ffmpeg.stdout.on('data', (chunk: Buffer) => {
        if (cleanedUp || currentProc !== ffmpeg || res.writableEnded || res.destroyed) {
          cleanup();
          return;
        }
        try {
          bytesWritten += chunk.length;
          const canContinue = res.write(chunk);
          if (!canContinue && ffmpeg.stdout && !ffmpeg.stdout.destroyed) {
            ffmpeg.stdout.pause();
            res.once('drain', onDrain);
          }
        } catch {
          cleanup();
        }
      });

      ffmpeg.stdout.on('end', () => {
        if (!cleanedUp && currentProc === ffmpeg && bytesWritten > 0) {
          safeEnd(res);
        }
      });

      ffmpeg.on('error', (err) => {
        console.error('[MediaDuck Stream] ffmpeg spawn error:', err.message);
        if (currentProc === ffmpeg) cleanup();
      });

      ffmpeg.on('exit', (code, signal) => {
        session.activeFfmpeg.delete(ffmpeg);
        if (cleanedUp || currentProc !== ffmpeg || signal === 'SIGKILL' || signal === 'SIGTERM' || ffmpeg.killed) {
          return;
        }

        // If hardware NVENC genuinely failed before writing any bytes, seamlessly fall back to libx264
        if (useNvenc && bytesWritten === 0 && code !== null && code !== 0) {
          console.warn(
            '[MediaDuck Stream] h264_nvenc failed at runtime, falling back to libx264:',
            stderrLog.trim()
          );
          this.nvencAvailable = false;
          currentProc = null;
          launchFfmpeg(false);
          return;
        }

        if (code && code !== 0 && code !== 255 && stderrLog.trim()) {
          console.warn('[MediaDuck Stream] ffmpeg exited:', code, stderrLog.trim());
        }
        cleanup();
      });
    };

    launchFfmpeg(!canCopyVideo && this.nvencAvailable);
  }

  private async serveSubtitleVtt(
    session: RegisteredStreamSession,
    trackId: string,
    startSeconds: number,
    res: http.ServerResponse
  ): Promise<void> {
    let rawVtt = session.subtitleCache.get(trackId);

    if (!rawVtt) {
      const track = session.subtitleTracks.find((t) => t.id === trackId);
      if (!track || !track.isTextBased) {
        safeWriteHead(res, 404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        safeEnd(res, 'Subtitle track unavailable or bitmap-only');
        return;
      }

      try {
        if (track.isExternal) {
          const extPath = session.sidecarSubtitles.get(trackId);
          if (!extPath || !fs.existsSync(extPath)) {
            safeWriteHead(res, 404);
            safeEnd(res, 'External subtitle file missing');
            return;
          }
          if (path.extname(extPath).toLowerCase() === '.vtt') {
            rawVtt = fs.readFileSync(extPath, 'utf-8');
          } else {
            const { stdout } = await execFileAsync(
              'ffmpeg',
              ['-hide_banner', '-loglevel', 'error', '-i', extPath, '-f', 'webvtt', 'pipe:1'],
              { timeout: 25000, maxBuffer: 32 * 1024 * 1024 }
            );
            rawVtt = stdout;
          }
        } else {
          const { stdout } = await execFileAsync(
            'ffmpeg',
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-i',
              session.filePath,
              '-vn',
              '-an',
              '-dn',
              '-map',
              `0:s:${track.subIndex}`,
              '-c:s',
              'webvtt',
              '-f',
              'webvtt',
              'pipe:1',
            ],
            { timeout: 90000, maxBuffer: 32 * 1024 * 1024 }
          );
          rawVtt = stdout;
        }

        if (!rawVtt || !rawVtt.trim()) {
          rawVtt = 'WEBVTT\n\n';
        }
        session.subtitleCache.set(trackId, rawVtt);
      } catch (err) {
        console.error('[MediaDuck Stream] Failed extracting WebVTT subtitle:', err);
        safeWriteHead(res, 500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        safeEnd(res, 'Failed to extract subtitle track');
        return;
      }
    }

    if (res.writableEnded || res.destroyed) return;
    const outputVtt = normalizeAndShiftVtt(rawVtt, startSeconds);
    if (
      safeWriteHead(res, 200, {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
      })
    ) {
      safeEnd(res, outputVtt);
    }
  }

  private resolveJassubAssetPath(fileName: string): string | null {
    if (!Object.prototype.hasOwnProperty.call(JASSUB_ASSET_MIME, fileName)) {
      return null;
    }
    const candidates = [
      path.join(__dirname, '..', 'dist', 'jassub', fileName),
      path.join(process.cwd(), 'dist', 'jassub', fileName),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  private serveJassubAsset(fileName: string, res: http.ServerResponse): void {
    const assetPath = this.resolveJassubAssetPath(fileName);
    if (!assetPath) {
      safeWriteHead(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' });
      safeEnd(res, 'JASSUB asset not found');
      return;
    }
    try {
      const data = fs.readFileSync(assetPath);
      if (
        safeWriteHead(res, 200, {
          'Content-Type': JASSUB_ASSET_MIME[fileName] || 'application/octet-stream',
          'Content-Length': data.byteLength,
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Cache-Control': 'public, max-age=86400',
        })
      ) {
        res.end(data);
      }
    } catch {
      safeWriteHead(res, 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      safeEnd(res, 'Failed to read JASSUB asset');
    }
  }

  private async ensureFontsExtracted(session: RegisteredStreamSession): Promise<string[]> {
    if (session.fontAttachments.length === 0) return [];
    if (session.extractedFontsPromise) return session.extractedFontsPromise;

    session.extractedFontsPromise = (async () => {
      const fontsDir = path.join(session.cacheDir, 'fonts');
      const manifestPath = path.join(fontsDir, 'manifest.json');

      // Reuse already-extracted fonts from temp cache if present and valid
      if (fs.existsSync(manifestPath)) {
        try {
          const cached = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as string[];
          if (
            Array.isArray(cached) &&
            cached.every((fn) => fs.existsSync(path.join(fontsDir, fn)))
          ) {
            return cached;
          }
        } catch {
          // re-extract on invalid manifest
        }
      }

      fs.mkdirSync(fontsDir, { recursive: true });

      const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y'];
      for (const att of session.fontAttachments) {
        args.push(`-dump_attachment:${att.streamIndex}`, path.join(fontsDir, att.filename));
      }
      args.push('-i', session.filePath, '-t', '0', '-f', 'null', '-');

      try {
        await execFileAsync('ffmpeg', args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
      } catch (err) {
        // ffmpeg can return non-zero if a container has zero video frames at -t 0 while still dumping attachments;
        // check extracted files on disk before giving up.
        console.warn('[MediaDuck Stream] ffmpeg font dump notice:', err instanceof Error ? err.message : err);
      }

      const extracted = session.fontAttachments
        .map((a) => a.filename)
        .filter((fn) => {
          try {
            return fs.statSync(path.join(fontsDir, fn)).size > 0;
          } catch {
            return false;
          }
        });

      try {
        fs.writeFileSync(manifestPath, JSON.stringify(extracted), 'utf-8');
      } catch {
        // ignore manifest write failure
      }
      return extracted;
    })();

    return session.extractedFontsPromise;
  }

  private async serveFontManifest(
    session: RegisteredStreamSession,
    res: http.ServerResponse
  ): Promise<void> {
    try {
      const files = await this.ensureFontsExtracted(session);
      const urls = files.map(
        (fn) =>
          `${this.getBaseUrl()}/fonts/${session.id}/${encodeURIComponent(fn)}?token=${this.token}`
      );
      const body = JSON.stringify({ fonts: urls });
      if (
        safeWriteHead(res, 200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
        })
      ) {
        safeEnd(res, body);
      }
    } catch (err) {
      console.error('[MediaDuck Stream] Failed extracting fonts:', err);
      safeWriteHead(res, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      safeEnd(res, JSON.stringify({ fonts: [] }));
    }
  }

  private async serveExtractedFont(
    session: RegisteredStreamSession,
    fontFile: string,
    res: http.ServerResponse
  ): Promise<void> {
    const safeName = path.basename(fontFile);
    if (!safeName || safeName !== fontFile) {
      safeWriteHead(res, 400);
      safeEnd(res, 'Invalid font filename');
      return;
    }

    await this.ensureFontsExtracted(session);
    const fullPath = path.join(session.cacheDir, 'fonts', safeName);
    if (!fs.existsSync(fullPath)) {
      safeWriteHead(res, 404);
      safeEnd(res, 'Font not found');
      return;
    }

    try {
      const data = fs.readFileSync(fullPath);
      if (
        safeWriteHead(res, 200, {
          'Content-Type': getFontMimeType(safeName),
          'Content-Length': data.byteLength,
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Cache-Control': 'public, max-age=86400',
        })
      ) {
        res.end(data);
      }
    } catch {
      safeWriteHead(res, 500);
      safeEnd(res, 'Failed to read font');
    }
  }

  private async serveSubtitleAss(
    session: RegisteredStreamSession,
    trackId: string,
    res: http.ServerResponse
  ): Promise<void> {
    let rawAss = session.assCache.get(trackId);

    if (!rawAss) {
      const track = session.subtitleTracks.find((t) => t.id === trackId);
      if (!track || !track.isAss) {
        safeWriteHead(res, 404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        safeEnd(res, 'ASS subtitle track unavailable');
        return;
      }

      const cachedFile = path.join(
        session.cacheDir,
        `track_${trackId.replace(/[^a-zA-Z0-9_-]/g, '_')}.ass`
      );

      try {
        if (track.isExternal) {
          const extPath = session.sidecarSubtitles.get(trackId);
          if (!extPath || !fs.existsSync(extPath)) {
            safeWriteHead(res, 404);
            safeEnd(res, 'External ASS subtitle file missing');
            return;
          }
          rawAss = fs.readFileSync(extPath, 'utf-8');
        } else if (fs.existsSync(cachedFile)) {
          rawAss = fs.readFileSync(cachedFile, 'utf-8');
        } else {
          const { stdout } = await execFileAsync(
            'ffmpeg',
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-i',
              session.filePath,
              '-vn',
              '-an',
              '-dn',
              '-map',
              `0:s:${track.subIndex}`,
              '-c:s',
              'copy',
              '-f',
              'ass',
              'pipe:1',
            ],
            { timeout: 90000, maxBuffer: 32 * 1024 * 1024 }
          );
          rawAss = stdout;
          if (rawAss && rawAss.trim()) {
            try {
              fs.mkdirSync(session.cacheDir, { recursive: true });
              fs.writeFileSync(cachedFile, rawAss, 'utf-8');
            } catch {
              // ignore temp cache write errors
            }
          }
        }

        if (!rawAss || !rawAss.trim()) {
          safeWriteHead(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' });
          safeEnd(res, 'Empty ASS subtitle track');
          return;
        }
        session.assCache.set(trackId, rawAss);
      } catch (err) {
        console.error('[MediaDuck Stream] Failed extracting raw ASS subtitle:', err);
        safeWriteHead(res, 500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        safeEnd(res, 'Failed to extract ASS subtitle track');
        return;
      }
    }

    if (res.writableEnded || res.destroyed) return;
    if (
      safeWriteHead(res, 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
      })
    ) {
      safeEnd(res, rawAss);
    }
  }
}
