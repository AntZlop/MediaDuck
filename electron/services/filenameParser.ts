import path from 'node:path';

export const VIDEO_EXTENSIONS = new Set(['.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v']);

export function isVideoFile(filePath: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

// MakeMKV naming artifacts: "-SEG MainFeature t00", "_t00", "MainFeature", "A1_t00", etc.
const MAKEMKV_SUFFIX_PATTERNS: RegExp[] = [
  /(?:^|[\s._-])SEG[\s._-]+Main[\s._-]?Feature(?:[\s._-]*t\d{1,3})?(?=$|[\s._-])/gi,
  /(?:^|[\s._-])Main[\s._-]?Feature(?:[\s._-]*t\d{1,3})?(?=$|[\s._-])/gi,
  /(?:^|[\s._-])[A-Za-z]\d{1,2}[\s._-]+t\d{2,3}(?=$|[\s._-])/gi,
  /(?:^|[\s._-])t\d{2,3}(?=$|[\s._-])/gi,
  /(?:^|[\s._-])title[\s._-]*t?\d{1,3}(?=$|[\s._-])/gi,
];

const DISC_VOLUME_SUFFIX_PATTERNS: RegExp[] = [
  /[\s._-]*\b(?:vol(?:ume)?\.?|disc|disk|dvd|bd|blu-?ray|cd|box)[\s._-]*\d{1,3}(?:[\s._-]*of[\s._-]*\d{1,3})?\b/gi,
  /[\s._-]*\(\s*(?:vol(?:ume)?\.?|disc|disk|dvd|bd|blu-?ray|cd)[\s._-]*\d{1,3}\s*\)/gi,
];

const RELEASE_NOISE_PATTERNS: RegExp[] = [
  /\b(2160p|1080p|720p|480p|4k|uhd|fhd|hd|sd)\b/gi,
  /\b(bluray|blu-ray|bdrip|brrip|remux|web-dl|webdl|webrip|hdtv|dvdrip|hdrip|amzn|nf|dsnp|atvp|hmax)\b/gi,
  /\b(x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|hdr10\+?|hdr|dv|dovi|dolby\.?vision|hlg|sdr)\b/gi,
  /\b(truehd|atmos|dts-?hd\.?ma|dts-?hd|dts-?x|dts|ddp5\.?1|dd5\.?1|dd\+|eac3|ac3|aac|flac|opus|mp3|5\.1|7\.1|2\.0)\b/gi,
  /\b(german|english|dl|ml|dual|multi|subbed|dubbed|uncut|unrated|extended|directors\.?cut|theatrical|proper|repack|internal|limited|imax|hybrid)\b/gi,
  /\[[^\]]*\]/g,
  /\([^)]*(?:2160p|1080p|720p|x264|x265|hevc|bluray|web|remux|hdr|atmos)[^)]*\)/gi,
];

export function stripMakeMkvSuffixes(raw: string): string {
  let out = raw;
  for (const rx of MAKEMKV_SUFFIX_PATTERNS) {
    out = out.replace(rx, ' ');
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function stripDiscVolumeSuffixes(raw: string): string {
  let out = raw;
  for (const rx of DISC_VOLUME_SUFFIX_PATTERNS) {
    out = out.replace(rx, ' ');
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function normalizeGroupKey(title: string): string {
  return cleanRawTitle(stripDiscVolumeSuffixes(stripMakeMkvSuffixes(title)))
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ')
    .trim();
}

function cleanRawTitle(raw: string): string {
  let cleaned = stripMakeMkvSuffixes(raw);
  cleaned = stripDiscVolumeSuffixes(cleaned);
  for (const rx of RELEASE_NOISE_PATTERNS) {
    cleaned = cleaned.replace(rx, ' ');
  }
  cleaned = cleaned
    .replace(/[._]+/g, ' ')
    .replace(/\s*-\s*$/g, '')
    .replace(/^\s*-\s*/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Strip trailing dangling hyphens or scene group tags (e.g., " - SPARKS")
  cleaned = cleaned.replace(/\s+-\s*[A-Za-z0-9]+$/, '').trim();
  return cleaned;
}

export interface ParsedMovieFilename {
  title: string;
  year?: number;
}

const IGNORABLE_MOVIE_DIR_RX =
  /^(?:disc|disk|vol(?:ume)?|cd|dvd|bd|blu-?ray|bdmv|stream|video_ts|part)[\s._-]*\d*$/i;

const GENERIC_MOVIE_NAME_RX =
  /^(?:movie|film|video|feature|main|mainfeature|seg|title|track|disc|disk|vol|volume)?[\s._-]*(?:t?\d{1,3})?$/i;

export function parseMovieFilename(filePath: string, folderRoot: string): ParsedMovieFilename {
  const rawBaseName = path.basename(filePath, path.extname(filePath));
  const strippedBase = stripMakeMkvSuffixes(rawBaseName);

  const relDir = path.relative(folderRoot, path.dirname(filePath));
  const dirSegments =
    relDir && relDir !== '.' ? relDir.split(path.sep).filter(Boolean) : [];

  // Walk up from nearest parent directory, skipping Disc/Volume/BDMV folders
  let meaningfulParent = '';
  for (let i = dirSegments.length - 1; i >= 0; i--) {
    const seg = dirSegments[i].trim();
    if (seg && !IGNORABLE_MOVIE_DIR_RX.test(seg)) {
      meaningfulParent = seg;
      break;
    }
  }

  const isGenericName =
    !strippedBase ||
    strippedBase.length < 2 ||
    GENERIC_MOVIE_NAME_RX.test(strippedBase.trim());

  const sourceName = isGenericName && meaningfulParent ? meaningfulParent : strippedBase;

  // Match year like (2023) or .2023. or 2023
  const yearMatch = sourceName.match(/(?:^|[\s._(\[-])((?:19|20)\d{2})(?:[\s._)\]-]|$)/);
  let year: number | undefined;
  let titlePart = sourceName;

  if (yearMatch && yearMatch.index !== undefined) {
    const candidateYear = Number(yearMatch[1]);
    const currentYear = new Date().getFullYear() + 2;
    if (candidateYear >= 1900 && candidateYear <= currentYear) {
      year = candidateYear;
      const beforeYear = sourceName.slice(0, yearMatch.index).trim();
      if (beforeYear.length >= 2) {
        titlePart = beforeYear;
      } else {
        titlePart = sourceName.replace(yearMatch[0], ' ');
      }
    }
  }

  // Also try extracting year from parent folder if filename didn't have one
  if (!year && meaningfulParent && sourceName !== meaningfulParent) {
    const parentYearMatch = meaningfulParent.match(
      /(?:^|[\s._(\[-])((?:19|20)\d{2})(?:[\s._)\]-]|$)/
    );
    if (parentYearMatch) {
      const candidate = Number(parentYearMatch[1]);
      if (candidate >= 1900 && candidate <= new Date().getFullYear() + 2) {
        year = candidate;
      }
    }
  }

  let title = cleanRawTitle(titlePart);
  if (!title && meaningfulParent) {
    title = cleanRawTitle(meaningfulParent);
  }
  if (!title) {
    title = rawBaseName.replace(/[._]+/g, ' ').trim();
  }

  return { title, year };
}

export interface ParsedEpisodeFilename {
  showTitle: string;
  year?: number;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle?: string;
  discNumber?: number;
  fromTrackFallback?: boolean;
}

const SEASON_FOLDER_RX =
  /^(?:season|staffel|s)[\s._-]*(\d{1,3})(?:[\s._-]*(?:vol(?:ume)?\.?|disc|disk|part|bd|dvd)[\s._-]*(\d{1,3}))?$/i;
const SPECIALS_FOLDER_RX =
  /^(?:specials?|ovas?|spin[\s._-]*offs?|extras|season[\s._-]*0+|staffel[\s._-]*0+|s0+)$/i;
const DISC_VOLUME_FOLDER_RX =
  /^(?:disc|disk|vol(?:ume)?\.?|cd|dvd|bd|blu-?ray|part|box)[\s._-]*(\d{1,3})$/i;
const EMBEDDED_SEASON_RX =
  /[\s._-]+(?:season|staffel|s)[\s._-]*(\d{1,3})(?:[\s._-]*(?:vol(?:ume)?\.?|disc|disk|part|bd|dvd)[\s._-]*(\d{1,3}))?$/i;

export function parseEpisodeFilename(
  filePath: string,
  folderRoot: string
): ParsedEpisodeFilename {
  const rawBaseName = path.basename(filePath, path.extname(filePath));
  const relPath = path.relative(folderRoot, filePath);
  const segments = relPath.split(path.sep).filter(Boolean);
  const dirSegments = segments.slice(0, -1);

  let seasonFromDir: number | undefined;
  let isSpecialsDir = false;
  let discFromDir: number | undefined;
  let showFromDir: string | undefined;

  // Walk directory segments from leaf to root, peeling off Disc/Vol, Season, and Specials folders
  const remainingDirs = [...dirSegments];
  while (remainingDirs.length > 0) {
    const tail = remainingDirs[remainingDirs.length - 1].trim();
    const discMatch = tail.match(DISC_VOLUME_FOLDER_RX);
    if (discMatch) {
      discFromDir = discFromDir ?? Number(discMatch[1]);
      remainingDirs.pop();
      continue;
    }
    if (SPECIALS_FOLDER_RX.test(tail)) {
      seasonFromDir = 0;
      isSpecialsDir = true;
      remainingDirs.pop();
      continue;
    }
    const seasonMatch = tail.match(SEASON_FOLDER_RX);
    if (seasonMatch) {
      const parsedSeason = Number(seasonMatch[1]);
      seasonFromDir = parsedSeason;
      if (parsedSeason === 0) isSpecialsDir = true;
      if (seasonMatch[2]) discFromDir = discFromDir ?? Number(seasonMatch[2]);
      remainingDirs.pop();
      continue;
    }
    break;
  }

  // Also detect nested Specials/OVA/Spin-Off/Season 0 subfolders (e.g., Show/Specials/Bonus/ep1.mkv)
  if (!isSpecialsDir && remainingDirs.length > 1) {
    for (let i = 1; i < remainingDirs.length; i++) {
      const seg = remainingDirs[i].trim();
      if (SPECIALS_FOLDER_RX.test(seg)) {
        seasonFromDir = 0;
        isSpecialsDir = true;
        break;
      }
    }
  }

  if (remainingDirs.length > 0) {
    // Prefer top-level show folder (or nearest remaining show folder)
    let candidateDir = remainingDirs[0];
    // Handle folders like "Attack on Titan Staffel 2 Vol 1" or "Naruto Vol 3"
    const embeddedDisc = candidateDir.match(
      /[\s._-]+\b(?:vol(?:ume)?\.?|disc|disk|bd|dvd)[\s._-]*(\d{1,3})\b/i
    );
    if (embeddedDisc) {
      discFromDir = discFromDir ?? Number(embeddedDisc[1]);
      candidateDir = stripDiscVolumeSuffixes(candidateDir);
    }
    const embeddedSeason = candidateDir.match(EMBEDDED_SEASON_RX);
    if (embeddedSeason && embeddedSeason.index !== undefined) {
      if (seasonFromDir === undefined) {
        seasonFromDir = Number(embeddedSeason[1]);
        if (seasonFromDir === 0) isSpecialsDir = true;
      }
      if (embeddedSeason[2]) {
        discFromDir = discFromDir ?? Number(embeddedSeason[2]);
      }
      const beforeSeason = candidateDir.slice(0, embeddedSeason.index).trim();
      if (beforeSeason.length >= 2) {
        candidateDir = beforeSeason;
      }
    }
    showFromDir = candidateDir;
  }

  // Capture MakeMKV track number (e.g. _t00, -t04) before stripping MakeMKV suffixes
  const makeMkvTrackMatch = rawBaseName.match(/[\s._-]t(\d{2,3})(?=$|[\s._-])/i);
  const baseName = stripMakeMkvSuffixes(rawBaseName);

  // Pattern 1: S01E02 / S00E01 / S01.E02 / S01 E02
  let seasonNumber = seasonFromDir ?? 1;
  let episodeNumber = 1;
  let beforeToken = '';
  let afterToken = '';
  let fromTrackFallback = false;

  const seMatch = baseName.match(/[sS](\d{1,3})[\s._-]*[eE](\d{1,3})/);
  const xMatch = !seMatch
    ? baseName.match(/(?:^|[\s._-])(\d{1,2})x(\d{1,3})(?:[\s._-]|$)/i)
    : null;
  const specialEpMatch =
    !seMatch && !xMatch
      ? baseName.match(/(?:^|[\s._-])(?:sp|special|ova)[\s._-]*(\d{1,3})(?:[\s._-]|$)/i)
      : null;
  const epOnlyMatch =
    !seMatch && !xMatch && !specialEpMatch
      ? baseName.match(/(?:^|[\s._-])(?:ep?|episode|folge)[\s._-]*(\d{1,3})(?:[\s._-]|$)/i)
      : null;

  if (seMatch && seMatch.index !== undefined) {
    // Keep season 0 when explicitly placed inside a Specials/OVA/Spin-Off/Season 0 folder
    // so files like Specials/Show - S01E01.mkv don't merge into Season 1 as duplicates.
    seasonNumber = isSpecialsDir ? 0 : Number(seMatch[1]);
    episodeNumber = Number(seMatch[2]);
    beforeToken = baseName.slice(0, seMatch.index);
    afterToken = baseName.slice(seMatch.index + seMatch[0].length);
  } else if (xMatch && xMatch.index !== undefined) {
    seasonNumber = isSpecialsDir ? 0 : Number(xMatch[1]);
    episodeNumber = Number(xMatch[2]);
    beforeToken = baseName.slice(0, xMatch.index);
    afterToken = baseName.slice(xMatch.index + xMatch[0].length);
  } else if (specialEpMatch && specialEpMatch.index !== undefined) {
    seasonNumber = 0;
    episodeNumber = Number(specialEpMatch[1]);
    beforeToken = baseName.slice(0, specialEpMatch.index);
    afterToken = baseName.slice(specialEpMatch.index + specialEpMatch[0].length);
  } else if (epOnlyMatch && epOnlyMatch.index !== undefined) {
    episodeNumber = Number(epOnlyMatch[1]);
    beforeToken = baseName.slice(0, epOnlyMatch.index);
    afterToken = baseName.slice(epOnlyMatch.index + epOnlyMatch[0].length);
  } else {
    // Fallback: look for leading number like "01 - Pilot", trailing number like "Show - 04", or bare number "04"
    const leadingNum = baseName.match(/^(\d{1,3})[\s._-]+(.+)$/);
    const trailingNum = !leadingNum ? baseName.match(/^(.+?)[\s._-]+(\d{1,3})$/) : null;
    const bareNum = !leadingNum && !trailingNum ? baseName.match(/^(\d{1,3})$/) : null;
    if (leadingNum) {
      episodeNumber = Number(leadingNum[1]);
      afterToken = leadingNum[2];
    } else if (trailingNum && Number(trailingNum[2]) < 1900) {
      beforeToken = trailingNum[1];
      episodeNumber = Number(trailingNum[2]);
    } else if (bareNum && Number(bareNum[1]) > 0) {
      episodeNumber = Number(bareNum[1]);
    } else if (makeMkvTrackMatch) {
      episodeNumber = Number(makeMkvTrackMatch[1]) + 1;
      fromTrackFallback = true;
    }
  }

  const rawShowName = showFromDir || beforeToken || baseName;
  const yearMatch = rawShowName.match(/(?:^|[\s._(\[-])((?:19|20)\d{2})(?:[\s._)\]-]|$)/);
  let year: number | undefined;
  let showTitleRaw = rawShowName;

  if (yearMatch && yearMatch.index !== undefined) {
    const candidateYear = Number(yearMatch[1]);
    if (candidateYear >= 1950 && candidateYear <= new Date().getFullYear() + 2) {
      year = candidateYear;
      const before = rawShowName.slice(0, yearMatch.index).trim();
      if (before.length >= 2) {
        showTitleRaw = before;
      }
    }
  }

  const showTitle =
    cleanRawTitle(showTitleRaw) ||
    stripDiscVolumeSuffixes(stripMakeMkvSuffixes(rawShowName)).replace(/[._]+/g, ' ').trim();

  // Extract optional episode title from afterToken
  let episodeTitle = cleanRawTitle(afterToken.replace(/^[\s._-]+/, ''));
  if (!episodeTitle || episodeTitle.length < 2) {
    episodeTitle = `Episode ${episodeNumber}`;
  }

  return {
    showTitle,
    year,
    seasonNumber,
    episodeNumber,
    episodeTitle,
    discNumber: discFromDir,
    fromTrackFallback,
  };
}
