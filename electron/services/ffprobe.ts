import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import type { TechnicalMeta } from '../../src/types/media';

const execFileAsync = promisify(execFile);

let cachedFfprobeAvailable: boolean | null = null;

export async function checkFfprobeAvailable(): Promise<boolean> {
  if (cachedFfprobeAvailable !== null) return cachedFfprobeAvailable;
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 3000 });
    cachedFfprobeAvailable = true;
  } catch {
    cachedFfprobeAvailable = false;
  }
  return cachedFfprobeAvailable;
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  color_transfer?: string;
  color_primaries?: string;
  channels?: number;
  channel_layout?: string;
  side_data_list?: Array<{ side_data_type?: string }>;
  tags?: Record<string, string>;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: {
    duration?: string;
    size?: string;
  };
}

function formatResolution(width?: number, height?: number): string | undefined {
  if (!width && !height) return undefined;
  const w = width ?? 0;
  const h = height ?? 0;
  if (w >= 3600 || h >= 2000) return '4K UHD';
  if (w >= 2400 || h >= 1350) return '1440p';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 680) return '720p';
  return 'SD';
}

function formatVideoCodec(codec?: string): string | undefined {
  if (!codec) return undefined;
  const c = codec.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'HEVC';
  if (c === 'h264' || c === 'avc') return 'H.264';
  if (c === 'av1') return 'AV1';
  if (c === 'vp9') return 'VP9';
  if (c === 'mpeg2video') return 'MPEG-2';
  return codec.toUpperCase();
}

function detectHdr(stream: FfprobeStream): string | undefined {
  const sideData = stream.side_data_list ?? [];
  const hasDovi = sideData.some((sd) =>
    (sd.side_data_type ?? '').toLowerCase().includes('dovi') ||
    (sd.side_data_type ?? '').toLowerCase().includes('dolby vision')
  );
  const hasHdr10Plus = sideData.some((sd) =>
    (sd.side_data_type ?? '').toLowerCase().includes('hdr dynamic metadata')
  );

  const transfer = (stream.color_transfer ?? '').toLowerCase();
  const isPq = transfer === 'smpte2084';
  const isHlg = transfer === 'arib-std-b67';

  if (hasDovi && isPq) return 'DV / HDR10';
  if (hasDovi) return 'Dolby Vision';
  if (hasHdr10Plus) return 'HDR10+';
  if (isPq) return 'HDR10';
  if (isHlg) return 'HLG';
  return undefined;
}

function formatAudioBadge(stream: FfprobeStream): string | undefined {
  const codec = (stream.codec_name ?? '').toLowerCase();
  const profile = (stream.profile ?? '').toLowerCase();
  const titleTag = (stream.tags?.title ?? '').toLowerCase();
  const channels = stream.channels ?? 0;

  const isAtmos =
    profile.includes('atmos') ||
    titleTag.includes('atmos') ||
    profile.includes('joc');

  const chSuffix =
    channels >= 8 ? ' 7.1' : channels >= 6 ? ' 5.1' : channels === 2 ? ' 2.0' : '';

  if (codec === 'truehd') {
    return isAtmos ? 'TrueHD Atmos' : `TrueHD${chSuffix}`;
  }
  if (codec === 'eac3') {
    return isAtmos ? 'DD+ Atmos' : `DD+${chSuffix}`;
  }
  if (codec === 'dts') {
    if (profile.includes('dts:x') || titleTag.includes('dts:x') || titleTag.includes('dts-x')) {
      return 'DTS:X';
    }
    if (profile.includes('ma')) return `DTS-HD MA${chSuffix}`;
    if (profile.includes('hra')) return `DTS-HD${chSuffix}`;
    return `DTS${chSuffix}`;
  }
  if (codec === 'ac3') return `AC3${chSuffix}`;
  if (codec === 'flac') return `FLAC${chSuffix}`;
  if (codec === 'opus') return `Opus${chSuffix}`;
  if (codec === 'aac') return `AAC${chSuffix}`;
  if (codec.startsWith('pcm_')) return `PCM${chSuffix}`;
  return codec ? `${codec.toUpperCase()}${chSuffix}` : undefined;
}

export async function probeMediaFile(filePath: string): Promise<TechnicalMeta | undefined> {
  const available = await checkFfprobeAvailable();
  let fileSizeBytes: number | undefined;
  try {
    fileSizeBytes = fs.statSync(filePath).size;
  } catch {
    // ignore stat failure
  }

  if (!available) {
    return fileSizeBytes ? { fileSizeBytes } : undefined;
  }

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
      { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }
    );

    const parsed = JSON.parse(stdout) as FfprobeOutput;
    const streams = parsed.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStreams = streams.filter((s) => s.codec_type === 'audio');

    // Pick best audio stream (highest channels or lossless codec)
    const audioStream = audioStreams.sort((a, b) => {
      const score = (s: FfprobeStream) => {
        const c = (s.codec_name ?? '').toLowerCase();
        let val = (s.channels ?? 0) * 10;
        if (c === 'truehd') val += 50;
        else if (c === 'dts' && (s.profile ?? '').toLowerCase().includes('ma')) val += 45;
        else if (c === 'flac') val += 35;
        else if (c === 'eac3') val += 25;
        return val;
      };
      return score(b) - score(a);
    })[0];

    const durationRaw = parsed.format?.duration ? Number(parsed.format.duration) : undefined;
    const durationSeconds =
      durationRaw && Number.isFinite(durationRaw) && durationRaw > 0
        ? Math.round(durationRaw)
        : undefined;

    return {
      width: videoStream?.width,
      height: videoStream?.height,
      resolutionLabel: formatResolution(videoStream?.width, videoStream?.height),
      videoCodec: formatVideoCodec(videoStream?.codec_name),
      hdrFormat: videoStream ? detectHdr(videoStream) : undefined,
      audioCodec: audioStream?.codec_name,
      audioChannels: audioStream?.channels,
      audioLabel: audioStream ? formatAudioBadge(audioStream) : undefined,
      durationSeconds,
      fileSizeBytes: parsed.format?.size ? Number(parsed.format.size) : fileSizeBytes,
    };
  } catch {
    return fileSizeBytes ? { fileSizeBytes } : undefined;
  }
}
