import { isAnimeCandidate } from './streamingSession';

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

interface AniListGraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message?: string }>;
}

async function anilistQuery<T>(
  query: string,
  variables: Record<string, unknown>,
  token?: string
): Promise<AniListGraphQLResponse<T> | null> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (token?.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    const res = await fetch(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json()) as AniListGraphQLResponse<T>;
    return json;
  } catch {
    return null;
  }
}

export async function verifyAniListToken(token: string): Promise<{
  ok: boolean;
  username?: string;
  avatarUrl?: string;
  error?: string;
}> {
  const clean = token.trim();
  if (!clean) {
    return { ok: false, error: 'Please enter an AniList access token.' };
  }

  const res = await anilistQuery<{
    Viewer?: { id: number; name: string; avatar?: { medium?: string } };
  }>(
    `query {
      Viewer {
        id
        name
        avatar { medium }
      }
    }`,
    {},
    clean
  );

  if (res?.data?.Viewer?.name) {
    return {
      ok: true,
      username: res.data.Viewer.name,
      avatarUrl: res.data.Viewer.avatar?.medium,
    };
  }

  const errMsg = res?.errors?.[0]?.message || 'Invalid or expired AniList token.';
  return { ok: false, error: errMsg };
}

function normTitle(s?: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normUnicode(s?: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface AniListSearchMedia {
  id: number;
  episodes?: number | null;
  seasonYear?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  };
}

export async function matchAniListAnimeId(params: {
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  year?: number;
  token?: string;
}): Promise<number | null> {
  const queries = Array.from(
    new Set(
      [params.englishTitle, params.title, params.originalTitle]
        .filter((s): s is string => Boolean(s && s.trim()))
    )
  ).slice(0, 3);

  const latinTargets = queries.map(normTitle).filter(Boolean);
  const uniTargets = queries.map(normUnicode).filter(Boolean);

  for (const search of queries) {
    const res = await anilistQuery<{ Page?: { media?: AniListSearchMedia[] } }>(
      `query ($search: String) {
        Page(perPage: 6) {
          media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
            id
            episodes
            seasonYear
            title {
              romaji
              english
              native
            }
          }
        }
      }`,
      { search },
      params.token
    );

    const mediaList = res?.data?.Page?.media ?? [];
    let bestId: number | null = null;
    let bestScore = -1;

    for (const m of mediaList) {
      const mTitles = [m.title?.english, m.title?.romaji, m.title?.native].filter(
        (x): x is string => Boolean(x)
      );
      let score = 0;
      for (const mt of mTitles) {
        const nl = normTitle(mt);
        const nu = normUnicode(mt);
        if (nl && latinTargets.includes(nl)) score = Math.max(score, 200);
        else if (nu && uniTargets.includes(nu)) score = Math.max(score, 200);
        else if (nl && latinTargets.some((t) => nl.includes(t) || t.includes(nl))) {
          score = Math.max(score, 110);
        }
      }
      if (score <= 0) continue;

      if (params.year && m.seasonYear) {
        const diff = Math.abs(m.seasonYear - params.year);
        if (diff === 0) score += 40;
        else if (diff === 1) score += 20;
        else if (diff >= 5) score -= 25;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = m.id;
      }
    }

    if (bestId !== null && bestScore >= 100) {
      return bestId;
    }
  }

  return null;
}

export async function syncAniListProgress(params: {
  token: string;
  cachedAniListId?: number;
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  year?: number;
  episodeProgress: number;
  genres?: string[];
  genreIds?: number[];
  originalLanguage?: string;
  originCountries?: string[];
}): Promise<{ synced: boolean; anilistId?: number; progress?: number }> {
  const token = params.token.trim();
  if (!token || params.episodeProgress <= 0) {
    return { synced: false };
  }

  // Strictly limit AniList sync to Japanese animation (TMDB genre 16 + ja/JP)
  if (
    !isAnimeCandidate({
      genres: params.genres,
      genreIds: params.genreIds,
      originalLanguage: params.originalLanguage,
      originCountries: params.originCountries,
    })
  ) {
    return { synced: false };
  }

  const anilistId =
    params.cachedAniListId ??
    (await matchAniListAnimeId({
      title: params.title,
      originalTitle: params.originalTitle,
      englishTitle: params.englishTitle,
      year: params.year,
      token,
    }));

  if (!anilistId) {
    return { synced: false };
  }

  // Check current AniList progress first so we NEVER downgrade user progress
  const currentRes = await anilistQuery<{
    Media?: {
      id: number;
      episodes?: number | null;
      mediaListEntry?: { id: number; progress?: number | null; status?: string | null } | null;
    };
  }>(
    `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        episodes
        mediaListEntry {
          id
          progress
          status
        }
      }
    }`,
    { id: anilistId },
    token
  );

  const media = currentRes?.data?.Media;
  if (!media) {
    return { synced: false, anilistId };
  }

  const currentProgress = Number(media.mediaListEntry?.progress ?? 0);
  const totalEpisodes = Number(media.episodes ?? 0);
  const targetProgress =
    totalEpisodes > 0 ? Math.min(params.episodeProgress, totalEpisodes) : params.episodeProgress;

  if (targetProgress <= currentProgress) {
    return { synced: false, anilistId, progress: currentProgress };
  }

  const nextStatus =
    totalEpisodes > 0 && targetProgress >= totalEpisodes ? 'COMPLETED' : 'CURRENT';

  const saveRes = await anilistQuery<{
    SaveMediaListEntry?: { id: number; progress: number; status: string };
  }>(
    `mutation ($mediaId: Int, $progress: Int, $status: MediaListStatus) {
      SaveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status) {
        id
        progress
        status
      }
    }`,
    {
      mediaId: anilistId,
      progress: targetProgress,
      status: nextStatus,
    },
    token
  );

  if (saveRes?.data?.SaveMediaListEntry) {
    console.log(
      `[MediaDuck AniList] Synced "${params.title}" (AniList #${anilistId}) -> Ep ${targetProgress} (${nextStatus})`
    );
    return { synced: true, anilistId, progress: targetProgress };
  }

  return { synced: false, anilistId };
}
