import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CastMember,
  EpisodeItem,
  LibraryDatabase,
  MovieItem,
  ScanProgressEvent,
  TvShowItem,
} from '../../src/types/media';
import type { LocalDatabase } from './database';
import { probeMediaFile } from './ffprobe';
import {
  isVideoFile,
  normalizeGroupKey,
  parseEpisodeFilename,
  parseMovieFilename,
} from './filenameParser';
import type { ImageCacheService } from './imageCache';
import { fetchTmdbDetails, fetchTmdbSeason, searchTmdb } from './tmdb';

function stableId(seed: string): string {
  return crypto.createHash('sha1').update(seed).digest('hex').slice(0, 16);
}

function walkVideoFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  const walk = (current: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        // Skip common extras/sample folders
        if (/^(sample|extras|featurettes|behind the scenes|deleted scenes)$/i.test(entry.name)) {
          continue;
        }
        walk(fullPath);
      } else if (entry.isFile() && isVideoFile(fullPath)) {
        // Skip tiny sample clips (< 5 MB)
        try {
          const stat = fs.statSync(fullPath);
          if (stat.size < 5 * 1024 * 1024 && /\bsample\b/i.test(entry.name)) {
            continue;
          }
        } catch {
          // ignore
        }
        results.push(fullPath);
      }
    }
  };

  walk(dir);
  return results;
}

export class LibraryScanner {
  private scanning = false;

  constructor(
    private db: LocalDatabase,
    private imageCache: ImageCacheService,
    private onProgress: (ev: ScanProgressEvent) => void
  ) {}

  isScanning(): boolean {
    return this.scanning;
  }

  private emit(ev: ScanProgressEvent): void {
    this.onProgress(ev);
  }

  private async hydrateCast(
    castInput: Array<CastMember & { profileUrl?: string }>
  ): Promise<CastMember[]> {
    const out: CastMember[] = [];
    for (const c of castInput.slice(0, 8)) {
      const cachedProfile = await this.imageCache.cacheRemoteImage(c.profileUrl, 'profiles');
      out.push({
        id: c.id,
        name: c.name,
        character: c.character,
        profilePath: cachedProfile,
      });
    }
    return out;
  }

  async scan(options?: { forceMetadataRefresh?: boolean }): Promise<LibraryDatabase> {
    if (this.scanning) {
      return this.db.getData();
    }
    this.scanning = true;
    const forceRefresh = options?.forceMetadataRefresh ?? false;

    try {
      const currentDb = this.db.getData();
      const { folders, tmdbApiKey, tmdbLanguage, ffprobeEnabled, extractLocalThumbs } =
        currentDb.settings;

      this.emit({
        scanning: true,
        phase: 'discovering',
        current: 0,
        total: Math.max(folders.length, 1),
        message: 'Scanning configured library folders...',
      });

      const existingMoviesByPath = new Map(currentDb.movies.map((m) => [m.filePath, m]));
      const existingShowsByKey = new Map(
        currentDb.shows.map((s) => [`${s.folderId}::${s.rootPath.toLowerCase()}`, s])
      );
      const existingShowsByNormTitle = new Map(
        currentDb.shows.map((s) => [`${s.folderId}::${normalizeGroupKey(s.title)}`, s])
      );
      const existingEpisodesByPath = new Map<string, EpisodeItem>();
      for (const show of currentDb.shows) {
        for (const ep of show.episodes) {
          existingEpisodesByPath.set(ep.filePath, ep);
        }
      }

      const discoveredMovies: Array<{ filePath: string; folderId: string; folderRoot: string }> =
        [];
      const discoveredShowGroups = new Map<
        string,
        {
          folderId: string;
          folderRoot: string;
          rootPath: string;
          showTitle: string;
          year?: number;
          files: Array<{
            filePath: string;
            seasonNumber: number;
            episodeNumber: number;
            episodeTitle: string;
            discNumber?: number;
            fromTrackFallback?: boolean;
          }>;
        }
      >();

      for (let i = 0; i < folders.length; i++) {
        const folder = folders[i];
        this.emit({
          scanning: true,
          phase: 'discovering',
          current: i + 1,
          total: folders.length,
          message: `Inspecting ${folder.name || folder.path}...`,
        });

        const files = walkVideoFiles(folder.path);
        if (folder.type === 'movie') {
          for (const filePath of files) {
            discoveredMovies.push({
              filePath,
              folderId: folder.id,
              folderRoot: folder.path,
            });
          }
        } else {
          for (const filePath of files) {
            const parsed = parseEpisodeFilename(filePath, folder.path);
            const rel = path.relative(folder.path, filePath);
            const topSegment = rel.split(path.sep)[0];
            const showRoot =
              rel.includes(path.sep) && topSegment
                ? path.join(folder.path, topSegment)
                : path.join(folder.path, parsed.showTitle);

            // Normalize group key so multi-volume/disc folders (e.g. "Show Vol 1", "Show Vol 2")
            // merge cleanly into a single TV show entry for TMDB matching.
            const normTitle = normalizeGroupKey(parsed.showTitle);
            const groupKey = normTitle
              ? `${folder.id}::${normTitle}`
              : `${folder.id}::${showRoot.toLowerCase()}`;

            let group = discoveredShowGroups.get(groupKey);
            if (!group) {
              group = {
                folderId: folder.id,
                folderRoot: folder.path,
                rootPath: showRoot,
                showTitle: parsed.showTitle,
                year: parsed.year,
                files: [],
              };
              discoveredShowGroups.set(groupKey, group);
            } else if (!group.year && parsed.year) {
              group.year = parsed.year;
            }
            group.files.push({
              filePath,
              seasonNumber: parsed.seasonNumber,
              episodeNumber: parsed.episodeNumber,
              episodeTitle: parsed.episodeTitle || `Episode ${parsed.episodeNumber}`,
              discNumber: parsed.discNumber,
              fromTrackFallback: parsed.fromTrackFallback,
            });
          }
        }
      }

      // Cleanly re-sequence multi-disc MakeMKV track fallbacks if two discs in the same season
      // both start at t00/t01 (e.g., Disc 1 t00..t03 + Disc 2 t00..t03 -> E01..E08)
      for (const group of discoveredShowGroups.values()) {
        const bySeason = new Map<number, typeof group.files>();
        for (const f of group.files) {
          const list = bySeason.get(f.seasonNumber) ?? [];
          list.push(f);
          bySeason.set(f.seasonNumber, list);
        }
        for (const seasonFiles of bySeason.values()) {
          const hasFallback = seasonFiles.some((f) => f.fromTrackFallback);
          if (!hasFallback) continue;
          const uniqueEpNums = new Set(seasonFiles.map((f) => f.episodeNumber));
          if (uniqueEpNums.size < seasonFiles.length) {
            seasonFiles.sort((a, b) => {
              const discA = a.discNumber ?? 0;
              const discB = b.discNumber ?? 0;
              if (discA !== discB) return discA - discB;
              return a.filePath.localeCompare(b.filePath, undefined, { numeric: true });
            });
            seasonFiles.forEach((f, idx) => {
              f.episodeNumber = idx + 1;
              if (/^Episode \d+$/i.test(f.episodeTitle)) {
                f.episodeTitle = `Episode ${idx + 1}`;
              }
            });
          }
        }
      }

      const totalWork = discoveredMovies.length + discoveredShowGroups.size;
      let completedWork = 0;
      const now = Date.now();

      const nextMovies: MovieItem[] = [];
      for (const item of discoveredMovies) {
        completedWork++;
        const existing = existingMoviesByPath.get(item.filePath);
        const parsed = parseMovieFilename(item.filePath, item.folderRoot);
        const fileName = path.basename(item.filePath);

        this.emit({
          scanning: true,
          phase: 'probing',
          current: completedWork,
          total: Math.max(totalWork, 1),
          message: `Analyzing movie: ${existing?.title || parsed.title}`,
        });

        let technical = existing?.technical;
        if (ffprobeEnabled && (!technical || !technical.resolutionLabel)) {
          technical = await probeMediaFile(item.filePath);
        }

        const movie: MovieItem = existing
          ? {
              ...existing,
              folderId: item.folderId,
              technical,
              updatedAt: now,
            }
          : {
              id: stableId(`movie::${item.filePath}`),
              type: 'movie',
              filePath: item.filePath,
              fileName,
              folderId: item.folderId,
              title: parsed.title,
              year: parsed.year,
              genres: [],
              cast: [],
              technical,
              progress: {
                positionSeconds: 0,
                durationSeconds: technical?.durationSeconds ?? 0,
                watched: false,
                lastWatchedAt: 0,
              },
              addedAt: now,
              updatedAt: now,
            };

        if (technical?.durationSeconds && !movie.progress.durationSeconds) {
          movie.progress.durationSeconds = technical.durationSeconds;
        }

        // Hydrate from TMDB if API key present and not yet matched (or forceRefresh)
        const needsMetadata =
          Boolean(tmdbApiKey.trim()) && (!movie.tmdbId || forceRefresh || !movie.posterPath);

        if (needsMetadata) {
          this.emit({
            scanning: true,
            phase: 'metadata',
            current: completedWork,
            total: Math.max(totalWork, 1),
            message: `Fetching TMDB metadata: ${movie.title}`,
          });

          let targetTmdbId = movie.tmdbId;
          if (!targetTmdbId) {
            const results = await searchTmdb(
              tmdbApiKey,
              parsed.title,
              'movie',
              tmdbLanguage,
              parsed.year
            );
            if (results.length > 0) {
              targetTmdbId = results[0].tmdbId;
            } else if (parsed.year) {
              // Retry without year constraint
              const broad = await searchTmdb(tmdbApiKey, parsed.title, 'movie', tmdbLanguage);
              if (broad.length > 0) targetTmdbId = broad[0].tmdbId;
            }
          }

          if (targetTmdbId) {
            const details = await fetchTmdbDetails(
              tmdbApiKey,
              targetTmdbId,
              'movie',
              tmdbLanguage
            );
            if (details) {
              movie.tmdbId = details.tmdbId;
              movie.title = details.title;
              movie.originalTitle = details.originalTitle;
              movie.year = details.year ?? movie.year;
              movie.overview = details.overview;
              movie.tagline = details.tagline;
              movie.genres = details.genres;
              movie.rating = details.rating;
              movie.runtimeMinutes = details.runtimeMinutes;
              movie.posterUrl = details.posterUrl ?? movie.posterUrl;
              movie.posterPath =
                (await this.imageCache.cacheRemoteImage(details.posterUrl, 'posters')) ??
                movie.posterPath;
              movie.backdropPath =
                (await this.imageCache.cacheRemoteImage(details.backdropUrl, 'backdrops')) ??
                movie.backdropPath;
              movie.cast = await this.hydrateCast(details.cast);
            }
          }
        }

        nextMovies.push(movie);
      }

      const nextShows: TvShowItem[] = [];
      for (const [groupKey, group] of discoveredShowGroups.entries()) {
        completedWork++;
        const existingShow =
          existingShowsByKey.get(`${group.folderId}::${group.rootPath.toLowerCase()}`) ??
          existingShowsByNormTitle.get(groupKey);
        const showId = existingShow?.id ?? stableId(`show::${groupKey}`);

        this.emit({
          scanning: true,
          phase: 'metadata',
          current: completedWork,
          total: Math.max(totalWork, 1),
          message: `Processing series: ${existingShow?.title || group.showTitle}`,
        });

        const show: TvShowItem = existingShow
          ? {
              ...existingShow,
              folderId: group.folderId,
              rootPath: group.rootPath,
              updatedAt: now,
            }
          : {
              id: showId,
              type: 'tv',
              folderId: group.folderId,
              rootPath: group.rootPath,
              title: group.showTitle,
              year: group.year,
              genres: [],
              cast: [],
              episodes: [],
              addedAt: now,
              updatedAt: now,
            };

        const needsShowMetadata =
          Boolean(tmdbApiKey.trim()) && (!show.tmdbId || forceRefresh || !show.posterPath);

        if (needsShowMetadata) {
          let targetTmdbId = show.tmdbId;
          if (!targetTmdbId) {
            const results = await searchTmdb(
              tmdbApiKey,
              group.showTitle,
              'tv',
              tmdbLanguage,
              group.year
            );
            if (results.length > 0) {
              targetTmdbId = results[0].tmdbId;
            } else if (group.year) {
              const broad = await searchTmdb(tmdbApiKey, group.showTitle, 'tv', tmdbLanguage);
              if (broad.length > 0) targetTmdbId = broad[0].tmdbId;
            }
          }

          if (targetTmdbId) {
            const details = await fetchTmdbDetails(tmdbApiKey, targetTmdbId, 'tv', tmdbLanguage);
            if (details) {
              show.tmdbId = details.tmdbId;
              show.title = details.title;
              show.originalTitle = details.originalTitle;
              show.year = details.year ?? show.year;
              show.overview = details.overview;
              show.tagline = details.tagline;
              show.genres = details.genres;
              show.rating = details.rating;
              show.status = details.status;
              show.posterUrl = details.posterUrl ?? show.posterUrl;
              show.posterPath =
                (await this.imageCache.cacheRemoteImage(details.posterUrl, 'posters')) ??
                show.posterPath;
              show.backdropPath =
                (await this.imageCache.cacheRemoteImage(details.backdropUrl, 'backdrops')) ??
                show.backdropPath;
              show.cast = await this.hydrateCast(details.cast);
            }
          }
        }

        // Fetch TMDB season details for all discovered seasons
        const seasonNumbers = Array.from(new Set(group.files.map((f) => f.seasonNumber)));
        const seasonMetaCache = new Map<number, Awaited<ReturnType<typeof fetchTmdbSeason>>>();
        if (tmdbApiKey.trim() && show.tmdbId) {
          for (const seasonNum of seasonNumbers) {
            const meta = await fetchTmdbSeason(tmdbApiKey, show.tmdbId, seasonNum, tmdbLanguage);
            seasonMetaCache.set(seasonNum, meta);
          }
        }

        const nextEpisodes: EpisodeItem[] = [];
        for (const epFile of group.files) {
          const existingEp = existingEpisodesByPath.get(epFile.filePath);
          const epNumberingChanged = Boolean(
            existingEp &&
              (existingEp.seasonNumber !== epFile.seasonNumber ||
                existingEp.episodeNumber !== epFile.episodeNumber)
          );
          let technical = existingEp?.technical;
          if (ffprobeEnabled && (!technical || !technical.resolutionLabel)) {
            technical = await probeMediaFile(epFile.filePath);
          }

          const tmdbEp = seasonMetaCache.get(epFile.seasonNumber)?.get(epFile.episodeNumber);
          let stillPath = epNumberingChanged ? undefined : existingEp?.stillPath;

          if (tmdbEp?.stillUrl && (!stillPath || forceRefresh || stillPath.includes('/thumbs/'))) {
            stillPath =
              (await this.imageCache.cacheRemoteImage(tmdbEp.stillUrl, 'stills')) ?? stillPath;
          }

          if (!stillPath && extractLocalThumbs) {
            stillPath = await this.imageCache.generateLocalThumbnail(
              epFile.filePath,
              technical?.durationSeconds
            );
          }

          const ep: EpisodeItem = {
            id: existingEp?.id ?? stableId(`ep::${epFile.filePath}`),
            showId: show.id,
            seasonNumber: epFile.seasonNumber,
            episodeNumber: epFile.episodeNumber,
            filePath: epFile.filePath,
            fileName: path.basename(epFile.filePath),
            title:
              tmdbEp?.title ||
              (!epNumberingChanged ? existingEp?.title : undefined) ||
              epFile.episodeTitle,
            overview: tmdbEp?.overview || (!epNumberingChanged ? existingEp?.overview : undefined),
            airDate: tmdbEp?.airDate || (!epNumberingChanged ? existingEp?.airDate : undefined),
            runtimeMinutes:
              tmdbEp?.runtimeMinutes ||
              (!epNumberingChanged ? existingEp?.runtimeMinutes : undefined) ||
              (technical?.durationSeconds ? Math.round(technical.durationSeconds / 60) : undefined),
            rating: tmdbEp?.rating ?? (!epNumberingChanged ? existingEp?.rating : undefined),
            stillPath,
            technical,
            progress: existingEp?.progress ?? {
              positionSeconds: 0,
              durationSeconds: technical?.durationSeconds ?? 0,
              watched: false,
              lastWatchedAt: 0,
            },
            addedAt: existingEp?.addedAt ?? now,
          };

          if (technical?.durationSeconds && !ep.progress.durationSeconds) {
            ep.progress.durationSeconds = technical.durationSeconds;
          }
          nextEpisodes.push(ep);
        }

        // Order regular seasons (1, 2, ...) first, with Season 0 (Specials) after regular seasons
        nextEpisodes.sort((a, b) => {
          if (a.seasonNumber !== b.seasonNumber) {
            if (a.seasonNumber === 0) return 1;
            if (b.seasonNumber === 0) return -1;
            return a.seasonNumber - b.seasonNumber;
          }
          return a.episodeNumber - b.episodeNumber;
        });
        show.episodes = nextEpisodes;
        nextShows.push(show);
      }

      const updated = this.db.mutate((db) => {
        db.movies = nextMovies;
        db.shows = nextShows;
        db.lastScanAt = Date.now();
      }, true);

      this.emit({
        scanning: false,
        phase: 'done',
        current: totalWork,
        total: Math.max(totalWork, 1),
        message: `Scan complete — ${nextMovies.length} movies, ${nextShows.length} shows.`,
      });

      return updated;
    } catch (err) {
      this.emit({
        scanning: false,
        phase: 'error',
        current: 0,
        total: 1,
        message: err instanceof Error ? err.message : 'Library scan failed.',
      });
      throw err;
    } finally {
      this.scanning = false;
    }
  }

  async rematchItem(
    mediaType: 'movie' | 'tv',
    itemId: string,
    tmdbId: number
  ): Promise<LibraryDatabase> {
    const data = this.db.getData();
    const { tmdbApiKey, tmdbLanguage } = data.settings;
    if (!tmdbApiKey.trim()) {
      throw new Error('TMDB API key is required to rematch titles.');
    }

    const details = await fetchTmdbDetails(tmdbApiKey, tmdbId, mediaType, tmdbLanguage);
    if (!details) {
      throw new Error('Could not fetch details from TMDB for the selected title.');
    }

    const posterPath = await this.imageCache.cacheRemoteImage(details.posterUrl, 'posters');
    const backdropPath = await this.imageCache.cacheRemoteImage(details.backdropUrl, 'backdrops');
    const cast = await this.hydrateCast(details.cast);

    if (mediaType === 'movie') {
      return this.db.mutate((db) => {
        const movie = db.movies.find((m) => m.id === itemId);
        if (!movie) return;
        movie.tmdbId = details.tmdbId;
        movie.title = details.title;
        movie.originalTitle = details.originalTitle;
        movie.year = details.year ?? movie.year;
        movie.overview = details.overview;
        movie.tagline = details.tagline;
        movie.genres = details.genres;
        movie.rating = details.rating;
        movie.runtimeMinutes = details.runtimeMinutes;
        if (details.posterUrl) movie.posterUrl = details.posterUrl;
        if (posterPath) movie.posterPath = posterPath;
        if (backdropPath) movie.backdropPath = backdropPath;
        movie.cast = cast;
        movie.updatedAt = Date.now();
      }, true);
    }

    const show = data.shows.find((s) => s.id === itemId);
    if (!show) return data;

    // Fetch seasons for all local episodes
    const seasons = Array.from(new Set(show.episodes.map((e) => e.seasonNumber)));
    const seasonMap = new Map<number, Awaited<ReturnType<typeof fetchTmdbSeason>>>();
    for (const sNum of seasons) {
      seasonMap.set(sNum, await fetchTmdbSeason(tmdbApiKey, tmdbId, sNum, tmdbLanguage));
    }

    // Cache episode stills
    const stillUpdates = new Map<string, string>();
    for (const ep of show.episodes) {
      const tmdbEp = seasonMap.get(ep.seasonNumber)?.get(ep.episodeNumber);
      if (tmdbEp?.stillUrl) {
        const cached = await this.imageCache.cacheRemoteImage(tmdbEp.stillUrl, 'stills');
        if (cached) stillUpdates.set(ep.id, cached);
      }
    }

    return this.db.mutate((db) => {
      const target = db.shows.find((s) => s.id === itemId);
      if (!target) return;
      target.tmdbId = details.tmdbId;
      target.title = details.title;
      target.originalTitle = details.originalTitle;
      target.year = details.year ?? target.year;
      target.overview = details.overview;
      target.tagline = details.tagline;
      target.genres = details.genres;
      target.rating = details.rating;
      target.status = details.status;
      if (details.posterUrl) target.posterUrl = details.posterUrl;
      if (posterPath) target.posterPath = posterPath;
      if (backdropPath) target.backdropPath = backdropPath;
      target.cast = cast;
      target.updatedAt = Date.now();

      for (const ep of target.episodes) {
        const tmdbEp = seasonMap.get(ep.seasonNumber)?.get(ep.episodeNumber);
        if (tmdbEp) {
          ep.title = tmdbEp.title;
          ep.overview = tmdbEp.overview;
          ep.airDate = tmdbEp.airDate;
          ep.runtimeMinutes = tmdbEp.runtimeMinutes ?? ep.runtimeMinutes;
          ep.rating = tmdbEp.rating ?? ep.rating;
        }
        const still = stillUpdates.get(ep.id);
        if (still) ep.stillPath = still;
      }
    }, true);
  }
}
