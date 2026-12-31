import type {
  CastMember,
  MediaType,
  SeasonWatchProvidersSummary,
  StreamEpisodeInfo,
  StreamSeasonSummary,
  StreamTitleDetails,
  StreamWatchProviders,
  TmdbSearchResult,
  WatchProviderInfo,
} from '../../src/types/media';

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
export const TMDB_IMG_POSTER = 'https://image.tmdb.org/t/p/w500';
export const TMDB_IMG_BACKDROP = 'https://image.tmdb.org/t/p/w1280';
export const TMDB_IMG_STILL = 'https://image.tmdb.org/t/p/w500';
export const TMDB_IMG_PROFILE = 'https://image.tmdb.org/t/p/w185';
export const TMDB_IMG_LOGO = 'https://image.tmdb.org/t/p/w92';

function buildHeaders(apiKey: string): Record<string, string> {
  const trimmed = apiKey.trim();
  // Support both TMDB v3 API Key (32 hex chars) and v4 Bearer Read Access Token (JWT)
  if (trimmed.length > 48 && trimmed.includes('.')) {
    return {
      Authorization: `Bearer ${trimmed}`,
      Accept: 'application/json',
    };
  }
  return {
    Accept: 'application/json',
  };
}

function buildUrl(
  endpoint: string,
  apiKey: string,
  params: Record<string, string | number | undefined> = {}
): string {
  const url = new URL(`${TMDB_API_BASE}${endpoint}`);
  const trimmed = apiKey.trim();
  if (!(trimmed.length > 48 && trimmed.includes('.'))) {
    url.searchParams.set('api_key', trimmed);
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function tmdbFetch<T>(
  endpoint: string,
  apiKey: string,
  params: Record<string, string | number | undefined> = {}
): Promise<T | null> {
  if (!apiKey.trim()) return null;
  try {
    const res = await fetch(buildUrl(endpoint, apiKey, params), {
      headers: buildHeaders(apiKey),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface TmdbRawSearchMovie {
  id: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  overview?: string;
  vote_average?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
}

interface TmdbRawSearchTv {
  id: number;
  name?: string;
  original_name?: string;
  first_air_date?: string;
  overview?: string;
  vote_average?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
}

interface TmdbRawDetails {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  tagline?: string;
  vote_average?: number;
  runtime?: number;
  episode_run_time?: number[];
  status?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: Array<{ id: number; name: string }>;
  credits?: {
    cast?: Array<{
      id: number;
      name: string;
      character?: string;
      profile_path?: string | null;
    }>;
  };
}

interface TmdbRawSeason {
  season_number: number;
  episodes?: Array<{
    episode_number: number;
    name?: string;
    overview?: string;
    air_date?: string;
    runtime?: number;
    vote_average?: number;
    still_path?: string | null;
  }>;
}

export interface TmdbHydratedMetadata {
  tmdbId: number;
  title: string;
  originalTitle?: string;
  year?: number;
  overview?: string;
  tagline?: string;
  genres: string[];
  rating?: number;
  runtimeMinutes?: number;
  status?: string;
  posterUrl?: string;
  backdropUrl?: string;
  cast: Array<CastMember & { profileUrl?: string }>;
}

export interface TmdbEpisodeMeta {
  episodeNumber: number;
  title: string;
  overview?: string;
  airDate?: string;
  runtimeMinutes?: number;
  rating?: number;
  stillUrl?: string;
}

export async function searchTmdb(
  apiKey: string,
  query: string,
  mediaType: MediaType,
  language: 'de-DE' | 'en-US',
  year?: number
): Promise<TmdbSearchResult[]> {
  if (!apiKey.trim() || !query.trim()) return [];

  if (mediaType === 'movie') {
    const data = await tmdbFetch<{ results?: TmdbRawSearchMovie[] }>(
      '/search/movie',
      apiKey,
      {
        query: query.trim(),
        language,
        year,
        include_adult: 'false',
      }
    );
    return (data?.results ?? []).slice(0, 12).map((r) => ({
      tmdbId: r.id,
      mediaType: 'movie' as const,
      title: r.title || r.original_title || query,
      originalTitle: r.original_title,
      year: r.release_date ? Number(r.release_date.slice(0, 4)) || undefined : undefined,
      overview: r.overview || undefined,
      rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : undefined,
      posterUrl: r.poster_path ? `${TMDB_IMG_POSTER}${r.poster_path}` : undefined,
      backdropUrl: r.backdrop_path ? `${TMDB_IMG_BACKDROP}${r.backdrop_path}` : undefined,
    }));
  }

  const data = await tmdbFetch<{ results?: TmdbRawSearchTv[] }>('/search/tv', apiKey, {
    query: query.trim(),
    language,
    first_air_date_year: year,
    include_adult: 'false',
  });
  return (data?.results ?? []).slice(0, 12).map((r) => ({
    tmdbId: r.id,
    mediaType: 'tv' as const,
    title: r.name || r.original_name || query,
    originalTitle: r.original_name,
    year: r.first_air_date ? Number(r.first_air_date.slice(0, 4)) || undefined : undefined,
    overview: r.overview || undefined,
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : undefined,
    posterUrl: r.poster_path ? `${TMDB_IMG_POSTER}${r.poster_path}` : undefined,
    backdropUrl: r.backdrop_path ? `${TMDB_IMG_BACKDROP}${r.backdrop_path}` : undefined,
  }));
}

export async function fetchTmdbDetails(
  apiKey: string,
  tmdbId: number,
  mediaType: MediaType,
  language: 'de-DE' | 'en-US'
): Promise<TmdbHydratedMetadata | null> {
  if (!apiKey.trim()) return null;

  const endpoint = mediaType === 'movie' ? `/movie/${tmdbId}` : `/tv/${tmdbId}`;
  const data = await tmdbFetch<TmdbRawDetails>(endpoint, apiKey, {
    language,
    append_to_response: 'credits',
  });
  if (!data) return null;

  // Fallback to en-US if overview is missing in de-DE
  let fallbackEn: TmdbRawDetails | null = null;
  if (language !== 'en-US' && (!data.overview || !data.tagline)) {
    fallbackEn = await tmdbFetch<TmdbRawDetails>(endpoint, apiKey, {
      language: 'en-US',
    });
  }

  const dateStr = data.release_date || data.first_air_date;
  const year = dateStr ? Number(dateStr.slice(0, 4)) || undefined : undefined;
  const cast = (data.credits?.cast ?? []).slice(0, 12).map((c) => ({
    id: c.id,
    name: c.name,
    character: c.character || '',
    profileUrl: c.profile_path ? `${TMDB_IMG_PROFILE}${c.profile_path}` : undefined,
  }));

  return {
    tmdbId: data.id,
    title: data.title || data.name || data.original_title || data.original_name || 'Untitled',
    originalTitle: data.original_title || data.original_name,
    year,
    overview: data.overview || fallbackEn?.overview || undefined,
    tagline: data.tagline || fallbackEn?.tagline || undefined,
    genres: (data.genres ?? []).map((g) => g.name),
    rating: data.vote_average ? Math.round(data.vote_average * 10) / 10 : undefined,
    runtimeMinutes: data.runtime || data.episode_run_time?.[0] || undefined,
    status: data.status,
    posterUrl: data.poster_path ? `${TMDB_IMG_POSTER}${data.poster_path}` : undefined,
    backdropUrl: data.backdrop_path ? `${TMDB_IMG_BACKDROP}${data.backdrop_path}` : undefined,
    cast,
  };
}

export async function fetchTmdbSeason(
  apiKey: string,
  showTmdbId: number,
  seasonNumber: number,
  language: 'de-DE' | 'en-US'
): Promise<Map<number, TmdbEpisodeMeta>> {
  const map = new Map<number, TmdbEpisodeMeta>();
  if (!apiKey.trim()) return map;

  const data = await tmdbFetch<TmdbRawSeason>(
    `/tv/${showTmdbId}/season/${seasonNumber}`,
    apiKey,
    { language }
  );

  // Fallback to en-US when localized season metadata (especially Season 0 Specials) is sparse or missing
  const needsEnFallback =
    language !== 'en-US' &&
    (!data?.episodes ||
      data.episodes.length === 0 ||
      data.episodes.some((ep) => !ep.name || !ep.overview));

  const fallbackEn = needsEnFallback
    ? await tmdbFetch<TmdbRawSeason>(`/tv/${showTmdbId}/season/${seasonNumber}`, apiKey, {
        language: 'en-US',
      })
    : null;

  const enByNum = new Map<number, NonNullable<TmdbRawSeason['episodes']>[number]>();
  for (const ep of fallbackEn?.episodes ?? []) {
    enByNum.set(ep.episode_number, ep);
  }

  const primaryList = data?.episodes?.length ? data.episodes : fallbackEn?.episodes ?? [];
  for (const ep of primaryList) {
    const enEp = enByNum.get(ep.episode_number);
    const fallbackTitle =
      seasonNumber === 0 ? `Special ${ep.episode_number}` : `Episode ${ep.episode_number}`;
    map.set(ep.episode_number, {
      episodeNumber: ep.episode_number,
      title: ep.name || enEp?.name || fallbackTitle,
      overview: ep.overview || enEp?.overview || undefined,
      airDate: ep.air_date || enEp?.air_date || undefined,
      runtimeMinutes: ep.runtime || enEp?.runtime || undefined,
      rating: ep.vote_average
        ? Math.round(ep.vote_average * 10) / 10
        : enEp?.vote_average
        ? Math.round(enEp.vote_average * 10) / 10
        : undefined,
      stillUrl: ep.still_path
        ? `${TMDB_IMG_STILL}${ep.still_path}`
        : enEp?.still_path
        ? `${TMDB_IMG_STILL}${enEp.still_path}`
        : undefined,
    });
  }
  return map;
}

interface TmdbRawMultiItem {
  id: number;
  media_type?: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  vote_average?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
}

interface TmdbRawProviderEntry {
  provider_id: number;
  provider_name: string;
  logo_path?: string | null;
}

interface TmdbRawWatchProvidersRegion {
  link?: string;
  flatrate?: TmdbRawProviderEntry[];
  ads?: TmdbRawProviderEntry[];
  free?: TmdbRawProviderEntry[];
  rent?: TmdbRawProviderEntry[];
  buy?: TmdbRawProviderEntry[];
}

interface TmdbRawStreamDetails extends TmdbRawDetails {
  original_language?: string;
  origin_country?: string[];
  production_countries?: Array<{ iso_3166_1?: string }>;
  seasons?: Array<{
    season_number: number;
    name?: string;
    episode_count?: number;
    air_date?: string;
    poster_path?: string | null;
  }>;
  'watch/providers'?: {
    results?: Record<string, TmdbRawWatchProvidersRegion>;
  };
  translations?: {
    translations?: Array<{
      iso_639_1?: string;
      iso_3166_1?: string;
      data?: {
        title?: string;
        name?: string;
      };
    }>;
  };
}

function mapMultiItem(
  r: TmdbRawMultiItem,
  forcedType?: MediaType
): TmdbSearchResult | null {
  const mediaType =
    forcedType ?? (r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : null);
  if (!mediaType) return null;
  const dateStr = r.release_date || r.first_air_date;
  return {
    tmdbId: r.id,
    mediaType,
    title: r.title || r.name || r.original_title || r.original_name || 'Untitled',
    originalTitle: r.original_title || r.original_name,
    year: dateStr ? Number(dateStr.slice(0, 4)) || undefined : undefined,
    overview: r.overview || undefined,
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : undefined,
    posterUrl: r.poster_path ? `${TMDB_IMG_POSTER}${r.poster_path}` : undefined,
    backdropUrl: r.backdrop_path ? `${TMDB_IMG_BACKDROP}${r.backdrop_path}` : undefined,
    genreIds: r.genre_ids,
    originalLanguage: r.original_language,
    originCountries: r.origin_country,
  };
}

export async function searchStreamCatalog(
  apiKey: string,
  query: string,
  language: 'de-DE' | 'en-US',
  filter: 'all' | 'movie' | 'tv' | 'anime' = 'all'
): Promise<TmdbSearchResult[]> {
  if (!apiKey.trim() || !query.trim()) return [];

  if (filter === 'movie') {
    const data = await tmdbFetch<{ results?: TmdbRawMultiItem[] }>('/search/movie', apiKey, {
      query: query.trim(),
      language,
      include_adult: 'false',
    });
    return (data?.results ?? [])
      .map((r) => mapMultiItem(r, 'movie'))
      .filter((x): x is TmdbSearchResult => x !== null)
      .slice(0, 24);
  }

  if (filter === 'tv') {
    const data = await tmdbFetch<{ results?: TmdbRawMultiItem[] }>('/search/tv', apiKey, {
      query: query.trim(),
      language,
      include_adult: 'false',
    });
    return (data?.results ?? [])
      .map((r) => mapMultiItem(r, 'tv'))
      .filter((x): x is TmdbSearchResult => x !== null)
      .slice(0, 24);
  }

  const data = await tmdbFetch<{ results?: TmdbRawMultiItem[] }>('/search/multi', apiKey, {
    query: query.trim(),
    language,
    include_adult: 'false',
  });
  let items = (data?.results ?? [])
    .map((r) => mapMultiItem(r))
    .filter((x): x is TmdbSearchResult => x !== null);

  if (filter === 'anime') {
    // Prioritize Animation genre (16) or Japanese titles, while keeping fallback matches
    items = items.sort((a, b) => {
      const score = (x: TmdbSearchResult) =>
        (x.genreIds?.includes(16) ? 2 : 0) + (x.originalLanguage === 'ja' ? 2 : 0);
      return score(b) - score(a);
    });
  }

  return items.slice(0, 24);
}

interface TmdbRawDiscoverItem extends TmdbRawMultiItem {
  popularity?: number;
}

const providerCache = new Map<
  string,
  { hasNetflix: boolean; hasCrunchyroll: boolean; hasPrime: boolean; checkedAt: number }
>();
const seasonProviderCache = new Map<
  string,
  { summary: SeasonWatchProvidersSummary; checkedAt: number }
>();
const PROVIDER_CACHE_TTL_MS = 30 * 60 * 1000;

function isPrimeVideoProvider(providerId: number, providerName: string): boolean {
  const lower = providerName.toLowerCase();
  return (
    providerId === 9 ||
    providerId === 119 ||
    lower.includes('amazon prime video') ||
    lower === 'prime video'
  );
}

export async function fetchSeasonWatchProvidersDE(
  apiKey: string,
  showTmdbId: number,
  seasonNumber: number,
  region = 'DE'
): Promise<SeasonWatchProvidersSummary> {
  const normRegion = (region || 'DE').toUpperCase();
  const empty: SeasonWatchProvidersSummary = {
    seasonNumber,
    hasData: false,
    hasDeProviders: false,
    hasNetflix: false,
    hasCrunchyroll: false,
    hasPrime: false,
  };
  if (!apiKey.trim()) return empty;

  const key = `${normRegion}:${showTmdbId}:s${seasonNumber}`;
  const cached = seasonProviderCache.get(key);
  if (cached && Date.now() - cached.checkedAt < PROVIDER_CACHE_TTL_MS) {
    return cached.summary;
  }

  const data = await tmdbFetch<{ results?: Record<string, TmdbRawWatchProvidersRegion> }>(
    `/tv/${showTmdbId}/season/${seasonNumber}/watch/providers`,
    apiKey
  );

  const de = data?.results?.[normRegion];
  const hasAnyRegionData = Boolean(data?.results && Object.keys(data.results).length > 0);

  if (!de && !hasAnyRegionData) {
    seasonProviderCache.set(key, { summary: empty, checkedAt: Date.now() });
    return empty;
  }

  const allDeProviders = [
    ...(de?.flatrate ?? []),
    ...(de?.free ?? []),
    ...(de?.ads ?? []),
    ...(de?.rent ?? []),
    ...(de?.buy ?? []),
  ];
  const hasDeProviders = allDeProviders.length > 0;

  const flatrateOnly = de?.flatrate ?? [];
  const streamable = [
    ...flatrateOnly,
    ...(de?.free ?? []),
    ...(de?.ads ?? []),
  ];

  const hasNetflix = streamable.some(
    (p) =>
      p.provider_id === 8 ||
      p.provider_id === 1796 ||
      p.provider_name.toLowerCase().includes('netflix')
  );
  const hasCrunchyroll = streamable.some(
    (p) =>
      p.provider_id === 283 ||
      p.provider_id === 1968 ||
      p.provider_name.toLowerCase().includes('crunchyroll')
  );
  // Strictly check flatrate for Amazon Prime Video (exclude rent/buy-only offers)
  const hasPrime = flatrateOnly.some((p) =>
    isPrimeVideoProvider(p.provider_id, p.provider_name)
  );

  const summary: SeasonWatchProvidersSummary = {
    seasonNumber,
    hasData: true,
    hasDeProviders,
    hasNetflix,
    hasCrunchyroll,
    hasPrime,
  };
  seasonProviderCache.set(key, { summary, checkedAt: Date.now() });
  return summary;
}

export async function fetchWatchProvidersSummaryDE(
  apiKey: string,
  tmdbId: number,
  mediaType: MediaType,
  region = 'DE'
): Promise<{ hasNetflix: boolean; hasCrunchyroll: boolean; hasPrime: boolean }> {
  if (!apiKey.trim()) return { hasNetflix: false, hasCrunchyroll: false, hasPrime: false };
  const normRegion = (region || 'DE').toUpperCase();
  const key = `${normRegion}:${mediaType}:${tmdbId}`;
  const cached = providerCache.get(key);
  if (cached && Date.now() - cached.checkedAt < PROVIDER_CACHE_TTL_MS) {
    return {
      hasNetflix: cached.hasNetflix,
      hasCrunchyroll: cached.hasCrunchyroll,
      hasPrime: cached.hasPrime,
    };
  }

  const endpoint =
    mediaType === 'movie'
      ? `/movie/${tmdbId}/watch/providers`
      : `/tv/${tmdbId}/watch/providers`;

  const data = await tmdbFetch<{ results?: Record<string, TmdbRawWatchProvidersRegion> }>(
    endpoint,
    apiKey
  );
  const parsed = parseWatchProviders(data?.results?.[normRegion], normRegion);
  const result = {
    hasNetflix: parsed.hasNetflix,
    hasCrunchyroll: parsed.hasCrunchyroll,
    hasPrime: parsed.hasPrime,
  };
  providerCache.set(key, { ...result, checkedAt: Date.now() });
  return result;
}

export async function fetchStreamTrending(
  apiKey: string,
  language: 'de-DE' | 'en-US',
  category: 'all' | 'movie' | 'tv' | 'anime' = 'all',
  region = 'DE'
): Promise<TmdbSearchResult[]> {
  if (!apiKey.trim()) return [];
  const normRegion = (region || 'DE').toUpperCase();

  // Use TMDB /discover with watch_region and Netflix (8) | Crunchyroll (283) | Prime Video (9, 119) flatrate
  // so unreleased theatrical releases and unavailable titles never appear in browse feeds.
  const baseDiscoverParams = {
    language,
    watch_region: normRegion,
    with_watch_providers: '8|283|9|119',
    with_watch_monetization_types: 'flatrate',
    sort_by: 'popularity.desc',
    include_adult: 'false',
  };

  if (category === 'anime') {
    const data = await tmdbFetch<{ results?: TmdbRawDiscoverItem[] }>('/discover/tv', apiKey, {
      ...baseDiscoverParams,
      with_genres: '16',
      with_original_language: 'ja',
    });
    return (data?.results ?? [])
      .map((r) => mapMultiItem(r, 'tv'))
      .filter((x): x is TmdbSearchResult => x !== null)
      .slice(0, 20);
  }

  if (category === 'movie') {
    const data = await tmdbFetch<{ results?: TmdbRawDiscoverItem[] }>(
      '/discover/movie',
      apiKey,
      baseDiscoverParams
    );
    return (data?.results ?? [])
      .map((r) => mapMultiItem(r, 'movie'))
      .filter((x): x is TmdbSearchResult => x !== null)
      .slice(0, 20);
  }

  if (category === 'tv') {
    const data = await tmdbFetch<{ results?: TmdbRawDiscoverItem[] }>(
      '/discover/tv',
      apiKey,
      baseDiscoverParams
    );
    return (data?.results ?? [])
      .map((r) => mapMultiItem(r, 'tv'))
      .filter((x): x is TmdbSearchResult => x !== null)
      .slice(0, 20);
  }

  // 'all': fetch both DE Netflix/Crunchyroll movies and shows and merge by popularity
  const [moviesData, tvData] = await Promise.all([
    tmdbFetch<{ results?: TmdbRawDiscoverItem[] }>('/discover/movie', apiKey, baseDiscoverParams),
    tmdbFetch<{ results?: TmdbRawDiscoverItem[] }>('/discover/tv', apiKey, baseDiscoverParams),
  ]);

  const combined: Array<{ item: TmdbSearchResult; popularity: number }> = [];
  for (const r of moviesData?.results ?? []) {
    const mapped = mapMultiItem(r, 'movie');
    if (mapped) combined.push({ item: mapped, popularity: r.popularity ?? 0 });
  }
  for (const r of tvData?.results ?? []) {
    const mapped = mapMultiItem(r, 'tv');
    if (mapped) combined.push({ item: mapped, popularity: r.popularity ?? 0 });
  }

  return combined
    .sort((a, b) => b.popularity - a.popularity)
    .map((entry) => entry.item)
    .slice(0, 24);
}

function parseWatchProviders(
  regionData?: TmdbRawWatchProvidersRegion,
  region = 'DE'
): StreamWatchProviders {
  const providers: WatchProviderInfo[] = [];
  const seen = new Set<string>();

  const collect = (
    list: TmdbRawProviderEntry[] | undefined,
    category: WatchProviderInfo['category']
  ) => {
    for (const p of list ?? []) {
      const key = `${p.provider_id}-${category}`;
      if (seen.has(key)) continue;
      seen.add(key);
      providers.push({
        providerId: p.provider_id,
        providerName: p.provider_name,
        logoUrl: p.logo_path ? `${TMDB_IMG_LOGO}${p.logo_path}` : undefined,
        category,
      });
    }
  };

  collect(regionData?.flatrate, 'flatrate');
  collect(regionData?.ads, 'ads');
  collect(regionData?.free, 'free');
  collect(regionData?.rent, 'rent');
  collect(regionData?.buy, 'buy');

  // Strictly verify subscription inclusion via DE flatrate watch providers
  const flatrate = providers.filter((p) => p.category === 'flatrate');

  const hasNetflix = flatrate.some(
    (p) =>
      p.providerId === 8 ||
      p.providerId === 1796 ||
      p.providerName.toLowerCase().includes('netflix')
  );
  const hasCrunchyroll = flatrate.some(
    (p) =>
      p.providerId === 283 ||
      p.providerId === 1968 ||
      p.providerName.toLowerCase().includes('crunchyroll')
  );
  const hasPrime = flatrate.some((p) => isPrimeVideoProvider(p.providerId, p.providerName));

  return {
    region,
    link: regionData?.link,
    hasNetflix,
    hasCrunchyroll,
    hasPrime,
    providers,
  };
}

interface TmdbRawEpisodeGroupSummary {
  id: string;
  name?: string;
  type?: number; // 6 = TV / Broadcast Seasons
  group_count?: number;
  episode_count?: number;
}

interface TmdbRawEpisodeGroupDetail {
  id: string;
  name?: string;
  type?: number;
  groups?: Array<{
    id: string;
    name?: string;
    order?: number;
    episodes?: Array<{
      episode_number: number;
      season_number?: number;
      order?: number;
      name?: string;
      overview?: string;
      air_date?: string;
      runtime?: number;
      vote_average?: number;
      still_path?: string | null;
    }>;
  }>;
}

// Cache grouped broadcast seasons (from TMDB Episode Groups) per show so season tab clicks are instant
const episodeGroupCache = new Map<
  string,
  { seasons: Map<number, StreamEpisodeInfo[]>; cachedAt: number }
>();
const EPISODE_GROUP_CACHE_TTL_MS = 60 * 60 * 1000;

async function resolveAnimeEpisodeGroupSeasons(
  apiKey: string,
  showTmdbId: number,
  language: 'de-DE' | 'en-US'
): Promise<{
  seasons: StreamSeasonSummary[];
  episodesBySeason: Map<number, StreamEpisodeInfo[]>;
} | null> {
  const listData = await tmdbFetch<{ results?: TmdbRawEpisodeGroupSummary[] }>(
    `/tv/${showTmdbId}/episode_groups`,
    apiKey
  );
  const candidates = (listData?.results ?? []).filter((g) => (g.group_count ?? 0) >= 2);
  if (candidates.length === 0) return null;

  // Prefer type 6 (TV / Broadcast Seasons); otherwise pick best multi-season group (excluding Absolute type 2)
  const sorted = [...candidates].sort((a, b) => {
    const score = (g: TmdbRawEpisodeGroupSummary) => {
      let s = 0;
      if (g.type === 6) s += 1000;
      else if (g.type === 1 || g.type === 3 || g.type === 4) s += 300;
      else if (g.type === 7) s += 200;
      else if (g.type === 2) s -= 500;
      const name = (g.name ?? '').toLowerCase();
      if (name.includes('season') || name.includes('staffel') || name.includes('broadcast')) {
        s += 150;
      }
      if (name.includes('arc') || name.includes('saga')) {
        s -= 80;
      }
      s += Math.min(g.episode_count ?? 0, 500) * 0.2;
      return s;
    };
    return score(b) - score(a);
  });

  const chosen = sorted[0];
  if (!chosen || chosen.type === 2) return null;

  const detail = await tmdbFetch<TmdbRawEpisodeGroupDetail>(
    `/tv/episode_group/${chosen.id}`,
    apiKey,
    { language }
  );
  if (!detail?.groups || detail.groups.length < 2) return null;

  // Also fetch en-US fallback if German episode names/overviews are sparse
  let fallbackEn: TmdbRawEpisodeGroupDetail | null = null;
  const rawGroups = [...detail.groups]
    .filter((g) => (g.episodes?.length ?? 0) > 0)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  if (rawGroups.length < 2) return null;

  const hasMissingOverview = rawGroups.some((g) =>
    (g.episodes ?? []).some((e) => !e.overview)
  );
  if (language !== 'en-US' && hasMissingOverview) {
    fallbackEn = await tmdbFetch<TmdbRawEpisodeGroupDetail>(
      `/tv/episode_group/${chosen.id}`,
      apiKey,
      { language: 'en-US' }
    );
  }

  const fallbackEpMap = new Map<string, { name?: string; overview?: string }>();
  for (const fg of fallbackEn?.groups ?? []) {
    for (const fe of fg.episodes ?? []) {
      fallbackEpMap.set(`${fg.order ?? 0}:${fe.order ?? fe.episode_number}`, {
        name: fe.name,
        overview: fe.overview,
      });
    }
  }

  const seasons: StreamSeasonSummary[] = [];
  const episodesBySeason = new Map<number, StreamEpisodeInfo[]>();
  let regularSeasonCounter = 0;
  let runningAbsolute = 0;

  for (const grp of rawGroups) {
    const grpName = (grp.name ?? '').trim();
    const isSpecials = /^(?:specials?|ovas?|extras?|filme|movies?)$/i.test(grpName);
    const seasonNumber = isSpecials ? 0 : ++regularSeasonCounter;

    const sortedEps = [...(grp.episodes ?? [])].sort(
      (a, b) => (a.order ?? a.episode_number) - (b.order ?? b.episode_number)
    );

    const mappedEps: StreamEpisodeInfo[] = sortedEps.map((ep, idx) => {
      const relNum = idx + 1;
      if (!isSpecials) runningAbsolute++;
      const absNum = !isSpecials
        ? ep.episode_number > relNum
          ? ep.episode_number
          : runningAbsolute
        : ep.episode_number;
      const fb = fallbackEpMap.get(`${grp.order ?? 0}:${ep.order ?? ep.episode_number}`);
      return {
        episodeNumber: relNum,
        seasonNumber,
        absoluteEpisodeNumber: absNum,
        title: ep.name || fb?.name || `Episode ${relNum}`,
        overview: ep.overview || fb?.overview || undefined,
        airDate: ep.air_date || undefined,
        runtimeMinutes: ep.runtime || undefined,
        rating: ep.vote_average ? Math.round(ep.vote_average * 10) / 10 : undefined,
        stillUrl: ep.still_path ? `${TMDB_IMG_STILL}${ep.still_path}` : undefined,
      };
    });

    const existing = episodesBySeason.get(seasonNumber);
    if (existing) {
      existing.push(...mappedEps);
    } else {
      episodesBySeason.set(seasonNumber, mappedEps);
      seasons.push({
        seasonNumber,
        name: grpName || (seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}`),
        episodeCount: mappedEps.length,
        airDate: mappedEps[0]?.airDate,
      });
    }
  }

  if (regularSeasonCounter < 2) return null;

  episodeGroupCache.set(`${showTmdbId}:${language}`, {
    seasons: episodesBySeason,
    cachedAt: Date.now(),
  });

  return { seasons, episodesBySeason };
}

const englishTitleCache = new Map<string, { title?: string; checkedAt: number }>();

export async function fetchTmdbEnglishTitle(
  apiKey: string,
  tmdbId: number,
  mediaType: MediaType
): Promise<string | undefined> {
  if (!apiKey.trim()) return undefined;
  const key = `${mediaType}:${tmdbId}`;
  const cached = englishTitleCache.get(key);
  if (cached && Date.now() - cached.checkedAt < PROVIDER_CACHE_TTL_MS) {
    return cached.title;
  }

  const endpoint = mediaType === 'movie' ? `/movie/${tmdbId}` : `/tv/${tmdbId}`;
  const data = await tmdbFetch<{ title?: string; name?: string }>(endpoint, apiKey, {
    language: 'en-US',
  });
  const enTitle = (data?.title || data?.name || '').trim() || undefined;
  englishTitleCache.set(key, { title: enTitle, checkedAt: Date.now() });
  return enTitle;
}

export async function fetchStreamTitleDetails(
  apiKey: string,
  tmdbId: number,
  mediaType: MediaType,
  language: 'de-DE' | 'en-US',
  region = 'DE'
): Promise<StreamTitleDetails | null> {
  if (!apiKey.trim()) return null;

  const endpoint = mediaType === 'movie' ? `/movie/${tmdbId}` : `/tv/${tmdbId}`;
  const data = await tmdbFetch<TmdbRawStreamDetails>(endpoint, apiKey, {
    language,
    append_to_response: 'credits,watch/providers,translations',
  });
  if (!data) return null;

  let fallbackEn: TmdbRawStreamDetails | null = null;
  if (language !== 'en-US' && (!data.overview || !data.tagline)) {
    fallbackEn = await tmdbFetch<TmdbRawStreamDetails>(endpoint, apiKey, {
      language: 'en-US',
    });
  }

  const translationsList = data.translations?.translations ?? [];
  const enUsTrans = translationsList.find(
    (t) => t.iso_639_1 === 'en' && t.iso_3166_1 === 'US' && (t.data?.title || t.data?.name)
  );
  const anyEnTrans = translationsList.find(
    (t) => t.iso_639_1 === 'en' && (t.data?.title || t.data?.name)
  );
  const englishTitle =
    language === 'en-US'
      ? data.title || data.name || undefined
      : fallbackEn?.title ||
        fallbackEn?.name ||
        enUsTrans?.data?.title ||
        enUsTrans?.data?.name ||
        anyEnTrans?.data?.title ||
        anyEnTrans?.data?.name ||
        undefined;

  const dateStr = data.release_date || data.first_air_date;
  const year = dateStr ? Number(dateStr.slice(0, 4)) || undefined : undefined;
  const cast = (data.credits?.cast ?? []).slice(0, 12).map((c) => ({
    id: c.id,
    name: c.name,
    character: c.character || '',
    profileUrl: c.profile_path ? `${TMDB_IMG_PROFILE}${c.profile_path}` : undefined,
  }));

  let seasons: StreamSeasonSummary[] = (data.seasons ?? [])
    .filter((s) => (s.episode_count ?? 0) > 0)
    .map((s) => ({
      seasonNumber: s.season_number,
      name: s.name || (s.season_number === 0 ? 'Specials' : `Season ${s.season_number}`),
      episodeCount: s.episode_count ?? 0,
      airDate: s.air_date || undefined,
      posterUrl: s.poster_path ? `${TMDB_IMG_POSTER}${s.poster_path}` : undefined,
    }));

  const genreNames = (data.genres ?? []).map((g) => g.name);
  const genreIds = (data.genres ?? []).map((g) => g.id);
  const isAnimation = genreIds.includes(16) || genreNames.some((g) => /anim/i.test(g));
  const regularSeasons = seasons.filter((s) => s.seasonNumber >= 1);

  // For anime/animation shows where TMDB lumps all episodes into a single Season 1 (>26 eps),
  // fetch TMDB Episode Groups (Broadcast/Seasons type 6) to split into real seasons (e.g. JJK S1 1-24, S2 1-23).
  if (
    mediaType === 'tv' &&
    isAnimation &&
    regularSeasons.length === 1 &&
    regularSeasons[0].episodeCount > 26
  ) {
    const grouped = await resolveAnimeEpisodeGroupSeasons(apiKey, data.id, language);
    if (grouped) {
      const existingSpecials = seasons.find((s) => s.seasonNumber === 0);
      const hasGroupedSpecials = grouped.seasons.some((s) => s.seasonNumber === 0);
      seasons =
        existingSpecials && !hasGroupedSpecials
          ? [...grouped.seasons, existingSpecials]
          : grouped.seasons;
    }
  } else if (mediaType === 'tv') {
    episodeGroupCache.delete(`${data.id}:${language}`);
  }

  const normRegion = (region || 'DE').toUpperCase();
  const watchProviders = parseWatchProviders(data['watch/providers']?.results?.[normRegion], normRegion);

  const originCountries = Array.from(
    new Set([
      ...(data.origin_country ?? []),
      ...(data.production_countries ?? [])
        .map((c) => c.iso_3166_1)
        .filter((x): x is string => Boolean(x)),
    ])
  );

  return {
    tmdbId: data.id,
    mediaType,
    title: data.title || data.name || data.original_title || data.original_name || 'Untitled',
    originalTitle: data.original_title || data.original_name,
    englishTitle,
    year,
    overview: data.overview || fallbackEn?.overview || undefined,
    tagline: data.tagline || fallbackEn?.tagline || undefined,
    genres: genreNames,
    genreIds,
    rating: data.vote_average ? Math.round(data.vote_average * 10) / 10 : undefined,
    runtimeMinutes: data.runtime || data.episode_run_time?.[0] || undefined,
    status: data.status,
    originalLanguage: data.original_language,
    originCountries,
    posterUrl: data.poster_path ? `${TMDB_IMG_POSTER}${data.poster_path}` : undefined,
    backdropUrl: data.backdrop_path ? `${TMDB_IMG_BACKDROP}${data.backdrop_path}` : undefined,
    cast,
    seasons,
    watchProviders,
    aniWorldAvailable: false,
  };
}

export async function fetchStreamSeasonEpisodes(
  apiKey: string,
  showTmdbId: number,
  seasonNumber: number,
  language: 'de-DE' | 'en-US'
): Promise<StreamEpisodeInfo[]> {
  if (!apiKey.trim()) return [];

  // Serve from cached TMDB Episode Group split if available for this anime
  const cachedGroup = episodeGroupCache.get(`${showTmdbId}:${language}`);
  if (
    cachedGroup &&
    Date.now() - cachedGroup.cachedAt < EPISODE_GROUP_CACHE_TTL_MS &&
    cachedGroup.seasons.has(seasonNumber)
  ) {
    return cachedGroup.seasons.get(seasonNumber) ?? [];
  }

  const data = await tmdbFetch<TmdbRawSeason>(
    `/tv/${showTmdbId}/season/${seasonNumber}`,
    apiKey,
    { language }
  );
  if (!data?.episodes) return [];

  return data.episodes.map((ep) => ({
    episodeNumber: ep.episode_number,
    seasonNumber,
    absoluteEpisodeNumber: seasonNumber === 1 ? ep.episode_number : undefined,
    title: ep.name || `Episode ${ep.episode_number}`,
    overview: ep.overview || undefined,
    airDate: ep.air_date || undefined,
    runtimeMinutes: ep.runtime || undefined,
    rating: ep.vote_average ? Math.round(ep.vote_average * 10) / 10 : undefined,
    stillUrl: ep.still_path ? `${TMDB_IMG_STILL}${ep.still_path}` : undefined,
  }));
}
