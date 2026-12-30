import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  HardDrive,
  Loader2,
  Maximize,
  Minimize,
  RefreshCw,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import type { MediaType, StreamSourceId } from '../types/media';
import type { ElectronWebviewElement } from '../types/webview';
import { mediaDuckApi } from '../services/api';

export interface ActiveStreamSession {
  title: string;
  originalTitle?: string;
  mediaType: MediaType;
  tmdbId: number;
  seasonNumber?: number;
  episodeNumber?: number;
  absoluteEpisodeNumber?: number;
  episodeTitle?: string;
  browseOnly?: boolean;
  posterUrl?: string;
  source: Exclude<StreamSourceId, 'local'>;
  hasLocal: boolean;
  hasNetflix: boolean;
  hasCrunchyroll: boolean;
  hasPrime: boolean;
  hasAniWorld: boolean;
  aniWorldSeriesUrl?: string;
}

interface WebviewPlayerProps {
  session: ActiveStreamSession;
  adblockEnabled?: boolean;
  onBack: () => void;
  onSwitchToLocal: () => void;
  onChangeSource: (source: Exclude<StreamSourceId, 'local'>) => void;
}

const SOURCE_META: Record<
  StreamSourceId,
  { label: string; accent: string; dot: string }
> = {
  local: {
    label: 'Local Library',
    accent: 'text-amber-300',
    dot: 'bg-amber-400',
  },
  netflix: {
    label: 'Netflix',
    accent: 'text-red-400',
    dot: 'bg-red-500',
  },
  crunchyroll: {
    label: 'Crunchyroll',
    accent: 'text-orange-400',
    dot: 'bg-orange-500',
  },
  prime: {
    label: 'Prime Video',
    accent: 'text-[#00A8E1]',
    dot: 'bg-[#00A8E1]',
  },
  aniworld: {
    label: 'AniWorld',
    accent: 'text-sky-400',
    dot: 'bg-sky-400',
  },
};

function buildCrunchyrollSearchScript(title: string, originalTitle?: string): string {
  const targets = JSON.stringify([title, originalTitle].filter(Boolean));
  return `(async () => {
    const targets = ${targets}.map(s => String(s).toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean);
    const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    for (let attempt = 0; attempt < 14; attempt++) {
      const links = Array.from(document.querySelectorAll('a[href*="/series/"], a[href*="/watch/"]'));
      if (links.length > 0) {
        let best = null;
        let bestScore = -1;
        for (const a of links) {
          const href = a.href || '';
          if (!href.includes('/series/') && !href.includes('/watch/')) continue;
          const imgAlt = a.querySelector('img')?.getAttribute('alt') || '';
          const label = norm([a.getAttribute('aria-label'), a.getAttribute('title'), a.textContent, imgAlt, href].join(' '));
          let score = href.includes('/series/') ? 5 : 1;
          for (const t of targets) {
            if (!t) continue;
            if (label.includes(t)) score += 50;
            else {
              const words = t.split(' ').filter(w => w.length > 2);
              const hits = words.filter(w => label.includes(w)).length;
              score += hits * 10;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            best = a;
          }
        }
        if (best) {
          const href = best.href;
          best.click();
          return { clicked: true, href };
        }
      }
      await wait(450);
    }
    return { clicked: false };
  })();`;
}

function buildCrunchyrollApiResolveScript(params: {
  title: string;
  originalTitle?: string;
  mediaType: MediaType;
  seasonNumber: number;
  episodeNumber: number;
  absoluteEpisodeNumber?: number;
  episodeTitle?: string;
  cachedSeriesId?: string;
  browseOnly?: boolean;
}): string {
  const payload = JSON.stringify({
    titles: Array.from(new Set([params.title, params.originalTitle].filter(Boolean))),
    mediaType: params.mediaType,
    seasonNumber: params.seasonNumber,
    episodeNumber: params.episodeNumber,
    absoluteEpisodeNumber:
      params.absoluteEpisodeNumber ?? (params.seasonNumber === 1 ? params.episodeNumber : 0),
    episodeTitle: params.episodeTitle ?? '',
    cachedSeriesId: params.cachedSeriesId ?? '',
    browseOnly: Boolean(params.browseOnly),
  });

  return `(async () => {
    const cfg = ${payload};
    const norm = (s) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\\u0300-\\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const normTargets = cfg.titles.map(norm).filter(Boolean);
    const normEpTitle = norm(cfg.episodeTitle);

    // 1. Obtain active Crunchyroll web Bearer token using logged-in persist:streaming cookies
    const getAccessToken = async () => {
      const authHeaders = [
        'Basic bm9haWhkZXZtXzZpeWcwYThsMHE6',
        'Basic Y3Jfd2ViOg==',
        'Basic d2ViX2Fub246',
      ];
      for (const grantType of ['etp_rt_cookie', 'client_id']) {
        for (const auth of authHeaders) {
          try {
            const res = await fetch('https://www.crunchyroll.com/auth/v1/token', {
              method: 'POST',
              credentials: 'include',
              headers: {
                Authorization: auth,
                'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
                Accept: 'application/json',
              },
              body: 'grant_type=' + grantType,
            });
            if (res.ok) {
              const json = await res.json();
              if (json && typeof json.access_token === 'string' && json.access_token.length > 10) {
                return json.access_token;
              }
            }
          } catch {
            // try next client header
          }
        }
      }

      // Fallback: inspect Crunchyroll SPA storage for an existing active access token
      try {
        for (const store of [window.localStorage, window.sessionStorage]) {
          for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (!k) continue;
            const raw = store.getItem(k) || '';
            if (raw.includes('access_token')) {
              try {
                const parsed = JSON.parse(raw);
                const tok = parsed?.access_token || parsed?.token?.access_token;
                if (typeof tok === 'string' && tok.length > 10) return tok;
              } catch {}
            }
          }
        }
      } catch {}

      return null;
    };

    const token = await getAccessToken();
    if (!token) {
      return { status: 'no_auth' };
    }

    const apiGet = async (path) => {
      const res = await fetch('https://www.crunchyroll.com' + path, {
        credentials: 'include',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
        },
      });
      if (!res.ok) return null;
      return res.json();
    };

    const scoreTitle = (candidateTitle, slugTitle) => {
      const c = norm(candidateTitle);
      const sl = norm(String(slugTitle || '').replace(/-/g, ' '));
      let best = -1;
      for (const t of normTargets) {
        if (!t) continue;
        const evalOne = (cand) => {
          if (!cand) return -1;
          if (cand === t) return 300;
          if (cand.startsWith(t + ' ')) return 180 - Math.min(40, cand.length - t.length);
          if (cand.includes(t)) return 140 - Math.min(40, Math.abs(cand.length - t.length));
          const tWords = t.split(' ').filter((w) => w.length >= 2);
          const cWords = cand.split(' ').filter((w) => w.length >= 2);
          const hits = tWords.filter((w) => cWords.includes(w)).length;
          return hits > 0 ? hits * 25 - Math.max(0, cWords.length - tWords.length) * 8 : -1;
        };
        const sc = Math.max(evalOne(c), evalOne(sl));
        if (sc > best) best = sc;
      }
      return best;
    };

    // 2. Resolve series_id (cached -> current /series/<id> URL -> /content/v2/discover/search)
    let seriesId = cfg.cachedSeriesId || '';
    let seriesSlug = '';

    if (!seriesId) {
      const urlMatch = window.location.pathname.match(/\\/series\\/([^/]+)(?:\\/([^/]+))?/i);
      if (urlMatch) {
        seriesId = urlMatch[1];
        seriesSlug = urlMatch[2] || '';
      }
    }

    if (!seriesId) {
      const searchType = cfg.mediaType === 'movie' ? 'movie_listing,series' : 'series';
      for (const q of cfg.titles) {
        const searchData = await apiGet(
          '/content/v2/discover/search?q=' +
            encodeURIComponent(q) +
            '&n=10&type=' +
            encodeURIComponent(searchType) +
            '&locale=de-DE'
        );
        const groups = Array.isArray(searchData?.data) ? searchData.data : [];
        const items = [];
        for (const grp of groups) {
          if (Array.isArray(grp?.items)) items.push(...grp.items);
        }
        let bestItem = null;
        let bestScore = -1;
        for (const item of items) {
          if (!item?.id) continue;
          const isSeries = item.type === 'series';
          const baseScore = scoreTitle(item.title || '', item.slug_title || '');
          const bonus = cfg.mediaType === 'tv' && isSeries ? 15 : 0;
          if (baseScore + bonus > bestScore) {
            bestScore = baseScore + bonus;
            bestItem = item;
          }
        }
        if (bestItem && bestScore > 0) {
          seriesId = bestItem.id;
          seriesSlug = bestItem.slug_title || '';
          break;
        }
      }
    }

    if (!seriesId) {
      return { status: 'series_not_found' };
    }

    const seriesUrl =
      'https://www.crunchyroll.com/series/' +
      seriesId +
      (seriesSlug ? '/' + seriesSlug : '');

    if (cfg.mediaType === 'movie') {
      return {
        status: 'resolved',
        seriesId,
        seriesUrl,
        episodeMap: {},
        availableSeasons: [],
        targetWatchUrl: '',
      };
    }

    // 3. Fetch all real seasons via /content/v2/cms/series/<series_id>/seasons
    const seasonsData = await apiGet(
      '/content/v2/cms/series/' + encodeURIComponent(seriesId) + '/seasons?locale=de-DE'
    );
    const rawSeasons = Array.isArray(seasonsData?.data) ? seasonsData.data : [];
    if (rawSeasons.length === 0) {
      return {
        status: 'resolved',
        seriesId,
        seriesUrl,
        episodeMap: {},
        availableSeasons: [],
        targetWatchUrl: '',
      };
    }

    const nonSeasonRx = /(?:^|[^a-z0-9])(?:movie|film|ova|oad|special|recap|compilation|pv|trailer)(?:[^a-z0-9]|$)/i;
    const dubSuffixRx = /\\((?:english|french|spanish|portuguese|italian|russian|hindi|arabic|castilian|latin)[^)]*dub\\)/i;

    // Filter out foreign dub-duplicate seasons and separate regular broadcast seasons from specials/movies
    const cleanSeasons = rawSeasons.filter((s) => {
      if (!s?.id) return false;
      const t = String(s.title || '');
      if (dubSuffixRx.test(t)) return false;
      return true;
    });

    const regularCandidates = cleanSeasons.filter((s) => {
      const t = String(s.title || '');
      const num = Number(s.season_number ?? 1);
      const epCount = Number(s.number_of_episodes ?? 99);
      if (num === 0) return false;
      if (nonSeasonRx.test(t) && epCount <= 4) return false;
      if (epCount === 1 && /(?:^|\\s)0(?:\\s|$)/.test(t)) return false;
      return true;
    });

    // Deduplicate true dub-duplicate seasons (same base title + season_number) without dropping distinct arcs
    const dedupedByKey = new Map();
    for (const s of regularCandidates) {
      const baseTitle = norm(String(s.title || '').replace(/\\([^)]*dub[^)]*\\)/gi, ''));
      const key = (baseTitle || String(s.id)) + '::' + String(s.season_number ?? s.season_sequence_number ?? '');
      const existing = dedupedByKey.get(key);
      if (!existing) {
        dedupedByKey.set(key, s);
      } else {
        const scoreSeason = (x) => {
          const locales = Array.isArray(x.audio_locales) ? x.audio_locales : [];
          let sc = 0;
          if (locales.includes('de-DE')) sc += 30;
          if (locales.includes('ja-JP')) sc += 20;
          if (!/\\(.*dub\\)/i.test(String(x.title || ''))) sc += 25;
          sc += locales.length * 3;
          return sc;
        };
        if (scoreSeason(s) > scoreSeason(existing)) {
          dedupedByKey.set(key, s);
        }
      }
    }

    const regularSeasons = Array.from(dedupedByKey.values()).sort(
      (a, b) =>
        Number(a.season_sequence_number ?? a.season_number ?? 0) -
        Number(b.season_sequence_number ?? b.season_number ?? 0)
    );

    const specialsSeasons = cleanSeasons.filter(
      (s) => Number(s.season_number) === 0 || nonSeasonRx.test(String(s.title || ''))
    );

    const resolveSeasonNumber = (s, idx) => {
      const explicitNum = Number(s?.season_number);
      const firstExplicit = Number(regularSeasons[0]?.season_number);
      // If Crunchyroll starts at Season 2+ (e.g. Season 1 licensed elsewhere), preserve explicit season_number
      if (
        Number.isInteger(firstExplicit) &&
        firstExplicit > 1 &&
        Number.isInteger(explicitNum) &&
        explicitNum >= 1 &&
        explicitNum <= 50
      ) {
        return explicitNum;
      }
      return idx + 1;
    };

    const availableSeasonsSet = new Set();
    regularSeasons.forEach((s, idx) => {
      if ((s.number_of_episodes ?? 1) > 0) {
        availableSeasonsSet.add(resolveSeasonNumber(s, idx));
      }
    });
    if (specialsSeasons.some((s) => (s.number_of_episodes ?? 1) > 0)) {
      availableSeasonsSet.add(0);
    }

    if (cfg.browseOnly) {
      return {
        status: 'resolved',
        seriesId,
        seriesUrl,
        episodeMap: {},
        availableSeasons: Array.from(availableSeasonsSet).sort((a, b) => a - b),
        targetWatchUrl: '',
      };
    }

    // 4. Fetch episodes for all seasons in parallel via /content/v2/cms/seasons/<season_id>/episodes
    const seasonsToFetch =
      cfg.seasonNumber === 0 && specialsSeasons.length > 0
        ? [...regularSeasons, ...specialsSeasons]
        : regularSeasons;

    const epLists = await Promise.all(
      seasonsToFetch.map(async (s) => {
        const epData = await apiGet(
          '/content/v2/cms/seasons/' + encodeURIComponent(s.id) + '/episodes?locale=de-DE'
        );
        return {
          season: s,
          episodes: Array.isArray(epData?.data) ? epData.data : [],
        };
      })
    );

    const episodeMap = {};
    const verifiedAvailableSeasons = new Set();
    let titleMatchedWatchUrl = '';
    let cumulativeAbs = 0;
    let regularIdx = 0;

    for (const entry of epLists) {
      const isSpecial =
        Number(entry.season.season_number) === 0 ||
        (nonSeasonRx.test(String(entry.season.title || '')) && !regularSeasons.includes(entry.season));
      const logicalSeasonNum = isSpecial ? 0 : resolveSeasonNumber(entry.season, regularIdx++);

      const sortedEps = [...entry.episodes]
        .filter((e) => e && e.id && e.is_clip !== true)
        .sort(
          (a, b) =>
            Number(a.sequence_number ?? a.episode_number ?? 0) -
            Number(b.sequence_number ?? b.episode_number ?? 0)
        );

      if (sortedEps.length > 0) {
        verifiedAvailableSeasons.add(logicalSeasonNum);
      }

      sortedEps.forEach((ep, idx) => {
        const relNum = idx + 1;
        if (!isSpecial) cumulativeAbs++;
        const watchUrl =
          'https://www.crunchyroll.com/watch/' +
          ep.id +
          (ep.slug_title ? '/' + ep.slug_title : '');

        episodeMap[logicalSeasonNum + ':' + relNum] = watchUrl;

        const apiEpNum = Number(ep.episode_number);
        if (Number.isFinite(apiEpNum) && apiEpNum > 0) {
          if (!episodeMap[logicalSeasonNum + ':' + apiEpNum]) {
            episodeMap[logicalSeasonNum + ':' + apiEpNum] = watchUrl;
          }
          if (!isSpecial && !episodeMap['abs:' + apiEpNum]) {
            episodeMap['abs:' + apiEpNum] = watchUrl;
          }
        }

        if (!isSpecial && !episodeMap['abs:' + cumulativeAbs]) {
          episodeMap['abs:' + cumulativeAbs] = watchUrl;
        }

        if (
          !titleMatchedWatchUrl &&
          normEpTitle.length >= 4 &&
          norm(ep.title || '').includes(normEpTitle)
        ) {
          titleMatchedWatchUrl = watchUrl;
        }
      });
    }

    if (specialsSeasons.some((s) => (s.number_of_episodes ?? 1) > 0)) {
      verifiedAvailableSeasons.add(0);
    }

    const availableSeasons = Array.from(
      verifiedAvailableSeasons.size > 0 ? verifiedAvailableSeasons : availableSeasonsSet
    ).sort((a, b) => a - b);

    const targetWatchUrl =
      episodeMap[cfg.seasonNumber + ':' + cfg.episodeNumber] ||
      (cfg.absoluteEpisodeNumber > 0 ? episodeMap['abs:' + cfg.absoluteEpisodeNumber] : '') ||
      titleMatchedWatchUrl ||
      '';

    return {
      status: 'resolved',
      seriesId,
      seriesUrl,
      episodeMap,
      availableSeasons,
      targetWatchUrl,
    };
  })();`;
}

function buildNetflixProfileGateWaitScript(): string {
  return `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const isProfileGateVisible = () => {
      const path = window.location.pathname || '';
      if (path.startsWith('/profiles')) return true;
      const gate = document.querySelector(
        '.profiles-gate-container, [data-uia="profile-gate-container"], .choose-profile, .list-profiles'
      );
      if (!gate) return false;
      const style = window.getComputedStyle(gate);
      return style.display !== 'none' && style.visibility !== 'hidden';
    };

    const start = Date.now();
    // NEVER click anything while on /profiles or /browse — only wait for user to finish picking a profile
    while (isProfileGateVisible() && Date.now() - start < 180000) {
      await wait(400);
    }

    const path = window.location.pathname || '';
    if (isProfileGateVisible()) {
      return { status: 'still_profile_gate', pathname: path };
    }
    if (path.startsWith('/search')) {
      return { status: 'on_search', pathname: path };
    }
    if (path.startsWith('/watch/') || path.startsWith('/title/')) {
      return { status: 'on_target', pathname: path };
    }
    if (path.startsWith('/browse')) {
      return { status: 'ready_to_navigate', pathname: path };
    }
    return { status: 'other', pathname: path };
  })();`;
}

function buildNetflixSearchScript(
  title: string,
  originalTitle: string | undefined,
  mediaType: MediaType,
  browseOnly: boolean
): string {
  const targets = JSON.stringify(
    Array.from(new Set([title, originalTitle].filter((s): s is string => Boolean(s && s.trim()))))
  );
  const destPrefix = browseOnly || mediaType === 'tv'
    ? 'https://www.netflix.com/title/'
    : 'https://www.netflix.com/watch/';

  return `(async () => {
    const rawTargets = ${targets};
    const expectedType = ${JSON.stringify(mediaType === 'tv' ? 'show' : 'movie')};
    const destPrefix = ${JSON.stringify(destPrefix)};
    const norm = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/['’\`´]/g, '')
        .normalize('NFKD')
        .replace(/[\\u0300-\\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const targets = rawTargets.map(norm).filter(Boolean);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    console.log('[MediaDuck Netflix] search script start', {
      url: window.location.href,
      targets: rawTargets,
      mediaType: expectedType,
    });

    const isProfileGateVisible = () => {
      const path = window.location.pathname || '';
      if (path.startsWith('/profiles')) return true;
      const gate = document.querySelector(
        '.profiles-gate-container, [data-uia="profile-gate-container"], .choose-profile, .list-profiles'
      );
      if (!gate) return false;
      const style = window.getComputedStyle(gate);
      return style.display !== 'none' && style.visibility !== 'hidden';
    };

    const isForbiddenContainer = (el) =>
      Boolean(
        el.closest(
          'header, nav, .billboard-row, .jawBone, .jawBoneContainer, [data-uia="billboard"], [data-uia="billboard-pane"]'
        )
      );

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 10 && rect.height > 10;
    };

    const scoreTitle = (rawTitle) => {
      const cand = norm(rawTitle);
      if (!cand) return -1;
      let best = -1;
      for (const t of targets) {
        if (!t) continue;
        const tWords = t.split(' ').filter(Boolean);
        const cWords = cand.split(' ').filter(Boolean);
        const extraWords = Math.max(0, cWords.length - tWords.length);
        let score = -1;
        if (cand === t) {
          score = 300;
        } else if (cand.startsWith(t + ' ')) {
          score = 200 - extraWords * 18 - Math.min(40, cand.length - t.length);
        } else if (t.startsWith(cand + ' ')) {
          score = 180 - Math.min(40, t.length - cand.length);
        } else if (cand.includes(t)) {
          score = 150 - extraWords * 15 - Math.min(40, Math.abs(cand.length - t.length));
        } else if (t.includes(cand) && cand.length >= 4) {
          score = 120 - Math.min(40, Math.abs(t.length - cand.length));
        } else {
          const sigWords = tWords.filter((w) => w.length >= 2);
          const hits = sigWords.filter((w) => cWords.includes(w)).length;
          if (sigWords.length > 0 && hits === sigWords.length) {
            score = hits * 32 - extraWords * 10;
          } else if (sigWords.length >= 2 && hits >= Math.ceil(sigWords.length * 0.6)) {
            score = hits * 22 - extraWords * 10;
          }
        }
        if (score > best) best = score;
      }
      return best;
    };

    // Primary: zero-selector lookup in window.netflix.falcorCache.videos
    const findInFalcorCache = () => {
      try {
        const fc =
          window.netflix?.falcorCache ||
          window.netflix?.appContext?.state?.model?.falcorCache;
        const videos = fc?.videos;
        if (!videos || typeof videos !== 'object') return null;

        let best = null;
        let bestScore = -1;

        for (const [key, data] of Object.entries(videos)) {
          if (!data || typeof data !== 'object') continue;
          const summaryVal = data.summary?.value;
          const vidType = String(summaryVal?.type || '').toLowerCase();
          if (vidType === 'episode' || vidType === 'supplemental' || vidType === 'trailer') {
            continue;
          }
          const rawId = /^\\d+$/.test(String(key))
            ? String(key)
            : summaryVal?.id && /^\\d+$/.test(String(summaryVal.id))
            ? String(summaryVal.id)
            : '';
          if (!rawId) continue;

          const titleCandidates = [
            typeof data.title === 'string' ? data.title : data.title?.value,
            summaryVal?.title,
            data.jawSummary?.value?.title,
            data.contextualTitle?.value,
          ].filter((v) => typeof v === 'string' && v.trim());

          for (const candidateTitle of titleCandidates) {
            const baseScore = scoreTitle(candidateTitle);
            if (baseScore <= 0) continue;
            const typeBonus = vidType === expectedType ? 40 : 0;
            const total = baseScore + typeBonus;
            if (total > bestScore) {
              bestScore = total;
              best = { id: rawId, label: candidateTitle, score: baseScore };
            }
          }
        }

        return best;
      } catch {
        return null;
      }
    };

    const parseTrackingVideoId = (el) => {
      if (!el) return '';
      const raw = el.getAttribute('data-ui-tracking-context') || '';
      if (!raw) return '';
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {}
      const vidMatch = decoded.match(/"video_id"\\s*:\\s*(\\d+)/);
      return vidMatch ? vidMatch[1] : '';
    };

    const extractIdFromElement = (el) => {
      const container =
        el.closest('.title-card-container, [data-uia="search-gallery-video-card"], .title-card') || el;
      const links = [
        ...(el.tagName === 'A' ? [el] : []),
        ...(container !== el && container.tagName === 'A' ? [container] : []),
        ...Array.from(container.querySelectorAll('a[href]')),
      ];
      for (const a of links) {
        const href = a.getAttribute('href') || a.href || '';
        const watchOrTitle = href.match(/\\/(?:watch|title)\\/(\\d+)/);
        if (watchOrTitle) return watchOrTitle[1];
        const jbv = href.match(/[?&]jbv=(\\d+)/);
        if (jbv) return jbv[1];
      }

      const trackingNodes = [
        ...(el.hasAttribute('data-ui-tracking-context') ? [el] : []),
        ...(container !== el && container.hasAttribute('data-ui-tracking-context') ? [container] : []),
        ...Array.from(container.querySelectorAll('[data-ui-tracking-context]')),
      ];
      const parentTracked = container.closest('[data-ui-tracking-context]');
      if (parentTracked && parentTracked.querySelectorAll('a, [role="link"]').length <= 2) {
        trackingNodes.push(parentTracked);
      }
      for (const node of trackingNodes) {
        const vid = parseTrackingVideoId(node);
        if (vid) return vid;
      }
      return '';
    };

    // Simple DOM fallback inside main (excluding header, nav, .billboard-row)
    const findInDom = () => {
      const root =
        document.querySelector('main, [role="main"], .mainView, #appMountPoint') || document.body;
      const candidates = Array.from(
        root.querySelectorAll('a, [role="link"], [role="button"], .title-card-container, .title-card')
      ).filter((el) => !isForbiddenContainer(el) && isVisible(el));

      let best = null;
      let bestScore = -1;

      for (const el of candidates) {
        const labelCandidates = [
          el.getAttribute('aria-label'),
          el.querySelector('img[alt]')?.getAttribute('alt'),
          el.querySelector('.fallback-text')?.textContent,
          el.textContent,
        ];
        let elBestScore = -1;
        let elBestLabel = '';
        for (const raw of labelCandidates) {
          const trimmed = String(raw || '').trim();
          if (!trimmed || trimmed.length > 160) continue;
          const sc = scoreTitle(trimmed);
          if (sc > elBestScore) {
            elBestScore = sc;
            elBestLabel = trimmed;
          }
        }
        if (elBestScore <= 0) continue;

        const id = extractIdFromElement(el);
        const isInteractive =
          el.tagName === 'A' ||
          el.getAttribute('role') === 'link' ||
          el.getAttribute('role') === 'button';
        const total = elBestScore + (id ? 5 : 0) + (isInteractive ? 2 : 0);
        if (total > bestScore) {
          bestScore = total;
          best = { el, id, label: elBestLabel, score: elBestScore };
        }
      }

      return best;
    };

    const navigateImmediate = (videoId) => {
      const dest = destPrefix + videoId;
      setTimeout(() => {
        window.location.href = dest;
      }, 0);
      return dest;
    };

    const startTime = Date.now();

    // Poll every 300ms up to 8s on /search
    while (Date.now() - startTime < 8000) {
      const pathname = window.location.pathname || '';
      if (isProfileGateVisible()) {
        console.log('[MediaDuck Netflix] profile gate visible on', window.location.href);
        return { status: 'profile_gate', pathname };
      }
      if (
        pathname.startsWith('/browse') ||
        pathname.startsWith('/profiles') ||
        pathname.startsWith('/login')
      ) {
        console.log('[MediaDuck Netflix] redirected away from /search to', window.location.href);
        return { status: 'redirected', pathname };
      }

      if (pathname.startsWith('/search')) {
        // 1. Check falcorCache first
        const fcMatch = findInFalcorCache();
        if (fcMatch && fcMatch.id) {
          const dest = navigateImmediate(fcMatch.id);
          console.log('[MediaDuck Netflix] falcorCache matched', {
            url: window.location.href,
            matchedTitle: fcMatch.label,
            videoId: fcMatch.id,
            dest,
          });
          return {
            status: 'found',
            source: 'falcorCache',
            id: fcMatch.id,
            matchedTitle: fcMatch.label,
            dest,
          };
        }

        // 2. Simple DOM fallback
        const domMatch = findInDom();
        if (domMatch) {
          if (domMatch.id) {
            const dest = navigateImmediate(domMatch.id);
            console.log('[MediaDuck Netflix] DOM matched with ID', {
              url: window.location.href,
              matchedTitle: domMatch.label,
              videoId: domMatch.id,
              dest,
            });
            return {
              status: 'found',
              source: 'dom',
              id: domMatch.id,
              matchedTitle: domMatch.label,
              dest,
            };
          }
          const clickTarget =
            domMatch.el.querySelector('a, [role="link"], [role="button"]') || domMatch.el;
          clickTarget.scrollIntoView({ block: 'center' });
          clickTarget.click();
          console.log('[MediaDuck Netflix] DOM matched without ID, clicked element', {
            url: window.location.href,
            matchedTitle: domMatch.label,
          });
          return {
            status: 'clicked_card',
            source: 'dom',
            matchedTitle: domMatch.label,
          };
        }
      }

      await wait(300);
    }

    console.log('[MediaDuck Netflix] no match found after 8s on', window.location.href);
    return { status: 'not_found' };
  })();`;
}

function buildNetflixTitleEpisodeScript(
  seasonNumber: number,
  episodeNumber: number,
  expectedTitleId?: string
): string {
  return `(async () => {
    const season = ${seasonNumber};
    const epNum = ${episodeNumber};
    const expectedTitleId = ${JSON.stringify(expectedTitleId ?? '')};
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const norm = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/['’\`´]/g, '')
        .normalize('NFKD')
        .replace(/[\\u0300-\\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    console.log('[MediaDuck Netflix] episode script start', {
      url: window.location.href,
      season,
      epNum,
      expectedTitleId,
    });

    const isProfileGateVisible = () => {
      const path = window.location.pathname || '';
      if (path.startsWith('/profiles')) return true;
      const gate = document.querySelector(
        '.profiles-gate-container, [data-uia="profile-gate-container"], .choose-profile, .list-profiles'
      );
      if (!gate) return false;
      const style = window.getComputedStyle(gate);
      return style.display !== 'none' && style.visibility !== 'hidden';
    };

    const isForbiddenContainer = (el) =>
      Boolean(
        el.closest(
          '.billboard-row, .jawBone, .jawBoneContainer, [data-uia="billboard"], [data-uia="billboard-pane"]'
        )
      );

    const getDetectedTitleId = () => {
      const m = (window.location.pathname || '').match(/^\\/title\\/(\\d+)/);
      if (m) return m[1];
      try {
        const jbv = new URLSearchParams(window.location.search).get('jbv');
        if (jbv && /^\\d+$/.test(jbv)) return jbv;
      } catch {}
      return expectedTitleId || '';
    };

    const findEpisodeInFalcorCache = (titleId, targetCardTitle) => {
      try {
        const fc =
          window.netflix?.falcorCache ||
          window.netflix?.appContext?.state?.model?.falcorCache;
        const videos = fc?.videos;
        if (!videos || typeof videos !== 'object') return '';

        // Strategy A: traverse videos[titleId].seasonList -> seasons[sid].episodes
        if (titleId && videos[titleId]?.seasonList && fc?.seasons) {
          const seasonList = videos[titleId].seasonList;
          const seasonIds = [];
          for (const [idxKey, refObj] of Object.entries(seasonList)) {
            if (!/^\\d+$/.test(idxKey)) continue;
            const refVal = refObj?.value;
            if (Array.isArray(refVal) && refVal[0] === 'seasons' && refVal[1]) {
              seasonIds.push({ idx: Number(idxKey), seasonId: String(refVal[1]) });
            }
          }
          seasonIds.sort((a, b) => a.idx - b.idx);

          let matchedSeasonObj = null;
          for (const item of seasonIds) {
            const sObj = fc.seasons[item.seasonId];
            const seq = Number(sObj?.summary?.value?.seq ?? sObj?.seq?.value ?? NaN);
            if (seq === season) {
              matchedSeasonObj = sObj;
              break;
            }
          }
          if (!matchedSeasonObj && seasonIds.length >= season) {
            matchedSeasonObj = fc.seasons[seasonIds[season - 1].seasonId];
          }

          if (matchedSeasonObj?.episodes && typeof matchedSeasonObj.episodes === 'object') {
            const epRefs = [];
            for (const [eIdxKey, refObj] of Object.entries(matchedSeasonObj.episodes)) {
              if (!/^\\d+$/.test(eIdxKey)) continue;
              const refVal = refObj?.value;
              if (Array.isArray(refVal) && refVal[0] === 'videos' && /^\\d+$/.test(String(refVal[1]))) {
                epRefs.push({ idx: Number(eIdxKey), epId: String(refVal[1]) });
              }
            }
            epRefs.sort((a, b) => a.idx - b.idx);

            for (const ref of epRefs) {
              const epData = videos[ref.epId];
              const epSeq = Number(epData?.summary?.value?.episode ?? epData?.episode?.value ?? NaN);
              if (epSeq === epNum) return ref.epId;
            }
            if (epRefs.length >= epNum) {
              return epRefs[epNum - 1].epId;
            }
          }
        }

        // Strategy B: scan videos entries for episode matching (titleId, season, epNum) or DOM card title
        const normCardTitle = norm(targetCardTitle);
        let titleMatchedId = '';
        for (const [id, data] of Object.entries(videos)) {
          if (!/^\\d+$/.test(String(id)) || !data || typeof data !== 'object') continue;
          const summary = data.summary?.value;
          if (String(summary?.type || '').toLowerCase() !== 'episode') continue;

          const ancestorId =
            Array.isArray(data.ancestor?.value) ? String(data.ancestor.value[1] || '') : '';
          const showId = summary?.showId ? String(summary.showId) : ancestorId;
          const belongsToShow = !titleId || !showId || showId === String(titleId);
          if (!belongsToShow) continue;

          const sVal = Number(summary?.season ?? data.season?.value ?? NaN);
          const eVal = Number(summary?.episode ?? data.episode?.value ?? NaN);
          if (sVal === season && eVal === epNum) {
            return String(id);
          }

          if (normCardTitle && normCardTitle.length >= 3) {
            const epTitle = typeof data.title === 'string' ? data.title : data.title?.value || '';
            if (epTitle && norm(epTitle) === normCardTitle) {
              titleMatchedId = String(id);
            }
          }
        }
        return titleMatchedId;
      } catch {
        return '';
      }
    };

    const findEpisodeSelector = () => {
      const candidates = Array.from(
        document.querySelectorAll('.episodeSelector, [data-uia="episode-selector"]')
      );
      return candidates.find((el) => !isForbiddenContainer(el)) || null;
    };

    const getEpisodeCards = (root) =>
      Array.from(
        root.querySelectorAll('.titleCardList--container, [data-uia="episode-item"], .episode-item')
      ).filter((el) => !isForbiddenContainer(el));

    const parseTrackingVideoId = (el) => {
      if (!el) return '';
      const raw = el.getAttribute('data-ui-tracking-context') || '';
      if (!raw) return '';
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {}
      const vidMatch = decoded.match(/"video_id"\\s*:\\s*(\\d+)/);
      return vidMatch ? vidMatch[1] : '';
    };

    const extractEpisodeWatchId = (card) => {
      const links = [
        ...(card.tagName === 'A' ? [card] : []),
        ...Array.from(card.querySelectorAll('a[href*="/watch/"]')),
      ];
      for (const link of links) {
        const href = link.getAttribute('href') || link.href || '';
        const m = href.match(/\\/watch\\/(\\d+)/);
        if (m) return m[1];
      }

      const trackingNodes = [
        ...(card.hasAttribute('data-ui-tracking-context') ? [card] : []),
        ...Array.from(card.querySelectorAll('[data-ui-tracking-context]')),
      ];
      const parentTracked = card.parentElement?.closest('[data-ui-tracking-context]');
      if (
        parentTracked &&
        parentTracked.querySelectorAll('.titleCardList--container, [data-uia="episode-item"], .episode-item').length <= 1
      ) {
        trackingNodes.push(parentTracked);
      }
      for (const node of trackingNodes) {
        const vid = parseTrackingVideoId(node);
        if (vid) return vid;
      }

      const directId =
        card.getAttribute('data-video-id') ||
        card.getAttribute('data-episode-id') ||
        card.querySelector('[data-video-id]')?.getAttribute('data-video-id');
      if (directId && /^\\d+$/.test(directId.trim())) return directId.trim();
      return '';
    };

    const navigateToWatch = (epWatchId) => {
      const dest = 'https://www.netflix.com/watch/' + epWatchId;
      setTimeout(() => {
        window.location.href = dest;
      }, 0);
      return dest;
    };

    // 1. Wait (poll every 300ms, up to 8s) for falcorCache episode match OR .episodeSelector/episode items
    const startTime = Date.now();
    let epRoot = null;
    while (Date.now() - startTime < 8000) {
      if (isProfileGateVisible()) {
        return { status: 'profile_gate' };
      }

      const detectedId = getDetectedTitleId();
      const fcEpIdImmediate = findEpisodeInFalcorCache(detectedId, '');
      if (fcEpIdImmediate) {
        const dest = navigateToWatch(fcEpIdImmediate);
        console.log('[MediaDuck Netflix] falcorCache matched episode', {
          url: window.location.href,
          titleId: detectedId,
          season,
          epNum,
          videoId: fcEpIdImmediate,
          dest,
        });
        return {
          status: 'found_episode',
          source: 'falcorCache',
          watchId: fcEpIdImmediate,
          detectedTitleId: detectedId,
        };
      }

      const selectorRoot = findEpisodeSelector();
      if (selectorRoot && getEpisodeCards(selectorRoot).length > 0) {
        epRoot = selectorRoot;
        break;
      }
      const modalRoot =
        document.querySelector('.previewModal--wrapper, .detail-modal, [role="dialog"]') || document;
      const modalCards = getEpisodeCards(modalRoot);
      if (modalCards.length > 0) {
        epRoot =
          modalCards[0].closest('.episodeSelector, [data-uia="episode-selector"], .previewModal--wrapper, .detail-modal') ||
          modalRoot;
        break;
      }
      await wait(300);
    }

    if (!epRoot) {
      console.log('[MediaDuck Netflix] no episode selector found on', window.location.href);
      return { status: 'no_episode_selector', detectedTitleId: getDetectedTitleId() };
    }

    // 2. Select requested season in the season dropdown if season > 1 (or if dropdown shows a different season)
    const seasonRx = new RegExp(
      '(?:season|staffel|part|teil|kapitel|book|buch|vol\\\\.?)\\\\s*0*' + season + '(?:\\\\b|[^0-9])',
      'i'
    );
    const anySeasonNumRx = /(?:season|staffel|part|teil|kapitel|book|buch|vol\\.?)\\s*0*(\\d+)(?:\\b|[^0-9])/i;

    const nativeSelect = epRoot.querySelector('select[data-uia="season-selector"], select');
    const dropdownToggle = epRoot.querySelector(
      '[data-uia="season-selector"], .episodeSelector-dropdown button, .dropdown-toggle, [data-uia="dropdown-toggle"]'
    );

    const currentLabel = (
      nativeSelect?.options?.[nativeSelect.selectedIndex]?.textContent ||
      dropdownToggle?.textContent ||
      ''
    ).trim();
    const currentNumMatch = currentLabel.match(anySeasonNumRx);
    const currentSeasonNum = currentNumMatch ? Number(currentNumMatch[1]) : null;
    const needsSeasonSwitch =
      season > 1 || (currentSeasonNum !== null && currentSeasonNum !== season);

    if (needsSeasonSwitch) {
      const beforeSig = getEpisodeCards(epRoot)
        .slice(0, 3)
        .map((c) => (c.textContent || '').trim().slice(0, 40))
        .join('|');

      let switched = false;

      if (nativeSelect && nativeSelect.options.length >= 1) {
        const opts = Array.from(nativeSelect.options);
        const byRegex = opts.find((o) => seasonRx.test(o.textContent || ''));
        const targetOpt = byRegex || (opts.length >= season ? opts[season - 1] : null);
        if (targetOpt) {
          nativeSelect.value = targetOpt.value;
          nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
          switched = true;
        }
      } else if (dropdownToggle) {
        dropdownToggle.click();
        await wait(400);
        let menuItems = [];
        for (let i = 0; i < 6; i++) {
          menuItems = Array.from(
            document.querySelectorAll(
              '[data-uia="dropdown-menu"] li, [data-uia="season-selector-menu"] li, [data-uia*="season-selector"] li, .episodeSelector-dropdown ul li, .dropdown-menu li, [role="menuitem"], [role="option"]'
            )
          ).filter((el) => !isForbiddenContainer(el));
          if (menuItems.length > 0) break;
          await wait(250);
        }

        if (menuItems.length > 0) {
          const byRegex = menuItems.find((el) => seasonRx.test(el.textContent || ''));
          const targetItem = byRegex || (menuItems.length >= season ? menuItems[season - 1] : null);
          if (targetItem) {
            targetItem.click();
            switched = true;
          } else {
            dropdownToggle.click();
          }
        }
      }

      if (switched) {
        await wait(1000);
        for (let i = 0; i < 8; i++) {
          epRoot = findEpisodeSelector() || epRoot;
          const afterSig = getEpisodeCards(epRoot)
            .slice(0, 3)
            .map((c) => (c.textContent || '').trim().slice(0, 40))
            .join('|');
          if (afterSig && afterSig !== beforeSig) {
            break;
          }
          await wait(300);
        }
      }
    }

    // 3. Expand collapsed episode list if requested episode is beyond initially visible cards
    let epCards = getEpisodeCards(epRoot);
    if (epNum > epCards.length) {
      const expandBtn = epRoot.querySelector(
        '.section-divider button, [data-uia="section-divider-button"], button.section-divider, button[aria-label*="more" i], button[aria-label*="mehr" i]'
      );
      if (expandBtn) {
        expandBtn.click();
        await wait(600);
        epCards = getEpisodeCards(epRoot);
      }
    }

    if (epCards.length === 0) {
      return { status: 'no_episodes', detectedTitleId: getDetectedTitleId() };
    }

    // 4. Find requested episode card by episode number (.titleCard-title_index or 1-based position)
    let targetCard = epCards.find((card) => {
      const idxEl = card.querySelector('.titleCard-title_index, [data-uia="episode-index"]');
      if (!idxEl) return false;
      const parsed = Number((idxEl.textContent || '').trim());
      return Number.isInteger(parsed) && parsed === epNum;
    });

    if (!targetCard && epNum >= 1 && epNum <= epCards.length) {
      targetCard = epCards[epNum - 1];
    }

    if (!targetCard) {
      return { status: 'episode_not_found', detectedTitleId: getDetectedTitleId() };
    }

    const detectedTitleId = getDetectedTitleId();
    const cardTitleText = (
      targetCard.querySelector('.titleCard-title_text, [data-uia="episode-title"]')?.textContent || ''
    ).trim();

    // 5. Extract episode ID via DOM first, then falcorCache fallback, otherwise click card directly
    const domWatchId = extractEpisodeWatchId(targetCard);
    if (domWatchId) {
      const dest = navigateToWatch(domWatchId);
      console.log('[MediaDuck Netflix] DOM matched episode', {
        url: window.location.href,
        season,
        epNum,
        videoId: domWatchId,
        dest,
      });
      return { status: 'found_episode', source: 'dom', watchId: domWatchId, detectedTitleId };
    }

    const fcWatchId = findEpisodeInFalcorCache(detectedTitleId, cardTitleText);
    if (fcWatchId) {
      const dest = navigateToWatch(fcWatchId);
      console.log('[MediaDuck Netflix] falcorCache matched episode after DOM check', {
        url: window.location.href,
        season,
        epNum,
        videoId: fcWatchId,
        dest,
      });
      return { status: 'found_episode', source: 'falcorCache', watchId: fcWatchId, detectedTitleId };
    }

    const clickable =
      targetCard.querySelector('.titleCard-imageWrapper, .titleCard-playIcon, a, button') ||
      targetCard;
    clickable.scrollIntoView({ block: 'center' });
    clickable.click();
    console.log('[MediaDuck Netflix] clicked episode card directly', {
      url: window.location.href,
      season,
      epNum,
      cardTitleText,
    });
    return { status: 'clicked_episode', source: 'dom', detectedTitleId };
  })();`;
}

function buildNetflixModalMoviePlayScript(): string {
  return `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const isForbiddenContainer = (el) =>
      Boolean(
        el.closest(
          '.billboard-row, .jawBone, .jawBoneContainer, [data-uia="billboard"], [data-uia="billboard-pane"]'
        )
      );

    const start = Date.now();
    while (Date.now() - start < 5000) {
      try {
        const jbv = new URLSearchParams(window.location.search).get('jbv');
        if (jbv && /^\\d+$/.test(jbv)) {
          return { status: 'found_id', id: jbv };
        }
      } catch {}

      const modal = document.querySelector('.previewModal--wrapper, .detail-modal, [role="dialog"]');
      if (modal && !isForbiddenContainer(modal)) {
        const watchLink = modal.querySelector('a[href*="/watch/"]');
        if (watchLink) {
          const href = watchLink.getAttribute('href') || watchLink.href || '';
          const m = href.match(/\\/watch\\/(\\d+)/);
          if (m) return { status: 'found_id', id: m[1] };
        }
        const playBtn = modal.querySelector(
          '[data-uia="play-button"], button[aria-label*="Play" i], button[aria-label*="Abspielen" i]'
        );
        if (playBtn) {
          playBtn.click();
          return { status: 'clicked_play' };
        }
      }
      await wait(300);
    }
    return { status: 'not_found' };
  })();`;
}

function buildAniWorldFallbackCheckScript(): string {
  return `(() => {
    const url = window.location.href;
    const text = (document.body?.innerText || '').toLowerCase();
    const title = (document.title || '').toLowerCase();
    // Do not interrupt Cloudflare Turnstile / verification screens
    if (
      title.includes('just a moment') ||
      title.includes('attention required') ||
      text.includes('checking your browser') ||
      text.includes('verify you are human') ||
      Boolean(document.querySelector('#challenge-running, .cf-turnstile'))
    ) {
      return { status: 'challenge', url };
    }
    const parsedPath = window.location.pathname.replace(/\\/+$/, '');
    const isNotFound =
      text.includes('nicht gefunden') ||
      text.includes('seite wurde nicht gefunden') ||
      text.includes('error 404') ||
      title.includes('404') ||
      text.includes('existiert nicht') ||
      text.includes('dieser anime wurde') ||
      parsedPath === '' ||
      parsedPath === '/animes';
    if (isNotFound) return { status: 'not_found', url };

    if (/^\\/anime\\/(?:stream\\/)?[^/]+/i.test(parsedPath)) {
      const hasContent = Boolean(
        document.querySelector('.series-title, .hosterSiteVideo, .seasonEpisodeTitle, .episode, main h1, h1')
      );
      if (!hasContent) return { status: 'not_found', url };
      const base = url
        .split('?')[0]
        .split('#')[0]
        .replace(/\\/(?:staffel-\\d+|season-\\d+|filme|episodes?).*$/i, '')
        .replace(/\\/+$/, '');
      return { status: 'ok', seriesUrl: base, url };
    }
    return { status: 'other', url };
  })();`;
}

function buildAniWorldAutoSearchScript(title: string, originalTitle?: string): string {
  const rawCandidates: string[] = [];
  const pushUnique = (s?: string) => {
    const clean = (s ?? '').trim();
    if (clean && !rawCandidates.includes(clean)) rawCandidates.push(clean);
  };
  pushUnique(title);
  if (title.includes(':')) pushUnique(title.split(':')[0]);
  pushUnique(originalTitle);
  if (originalTitle && originalTitle.includes(':')) pushUnique(originalTitle.split(':')[0]);

  const queriesJson = JSON.stringify(rawCandidates);

  return `(async () => {
    const queries = ${queriesJson};
    const pageTitle = (document.title || '').toLowerCase();
    const pageText = (document.body?.innerText || '').toLowerCase();
    if (
      pageTitle.includes('just a moment') ||
      pageTitle.includes('attention required') ||
      pageText.includes('checking your browser') ||
      pageText.includes('verify you are human') ||
      Boolean(document.querySelector('#challenge-running, .cf-turnstile'))
    ) {
      return { status: 'challenge' };
    }

    const norm = (s) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\\u0300-\\u036f]/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const normTargets = queries.map(norm).filter(Boolean);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 20 && rect.height > 10;
    };

    const isExcludedHref = (href) => {
      if (!href) return false;
      const lower = href.toLowerCase();
      if (lower.startsWith('javascript:') || lower.endsWith('#')) return true;
      return (
        /\\/(?:search|suche|episod|staffel-\\d+\\/episode-|person|actor|cast|faq|hilfe|login|register|account|genre|kalender|beliebte|neu|news|support|impressum|datenschutz)(?:\\/|\\?|$)/i.test(lower) ||
        /^https?:\\/\\/aniworld\\.to\\/?$/i.test(lower) ||
        /^https?:\\/\\/aniworld\\.to\\/animes\\/?$/i.test(lower)
      );
    };

    const extractCardTitle = (el) => {
      const titleNode = el.querySelector('h1, h2, h3, h4, h5, .title, [class*="title"], [class*="name"], strong');
      if (titleNode && titleNode.textContent?.trim()) {
        return titleNode.textContent.trim();
      }
      const imgAlt = el.querySelector('img')?.getAttribute('alt')?.trim();
      if (imgAlt && imgAlt.length >= 2) return imgAlt;
      const attr = el.getAttribute('aria-label') || el.getAttribute('title');
      if (attr && attr.trim()) return attr.trim();
      const firstLine = (el.textContent || '').split('\\n').map((l) => l.trim()).find(Boolean);
      return firstLine || '';
    };

    // Exact/closest title scoring: strongly prefers "Pokémon" over "Pokémon Horizons"
    const scoreTitleMatch = (rawCardTitle, href) => {
      const cardNorm = norm(rawCardTitle);
      const slugNorm = href
        ? norm(
            href
              .split('?')[0]
              .replace(/.*\\/anime\\/(?:stream\\/)?/i, '')
              .replace(/\\/(?:staffel-\\d+|season-\\d+|filme).*$/i, '')
              .replace(/-/g, ' ')
          )
        : '';

      if (!cardNorm && !slugNorm) return -1;

      let best = -1;
      for (const target of normTargets) {
        if (!target) continue;
        const tWords = target.split(' ').filter(Boolean);

        const evalCandidate = (cand) => {
          if (!cand) return -1;
          if (cand === target) return 300;
          const cWords = cand.split(' ').filter(Boolean);
          const extraWords = Math.max(0, cWords.length - tWords.length);

          if (cand.startsWith(target + ' ')) {
            // Penalize longer spin-offs/sequels (e.g. "Pokémon Horizons" vs "Pokémon")
            return 170 - extraWords * 22 - Math.min(40, cand.length - target.length);
          }
          if (cand.includes(target)) {
            return 130 - extraWords * 18 - Math.min(40, Math.abs(cand.length - target.length));
          }
          const matchedWords = tWords.filter((w) => w.length >= 2 && cWords.includes(w)).length;
          if (matchedWords > 0) {
            return matchedWords * 24 - extraWords * 10;
          }
          const partialWords = tWords.filter((w) => w.length >= 3 && cand.includes(w)).length;
          if (partialWords > 0) {
            return partialWords * 14 - extraWords * 8;
          }
          return -1;
        };

        const titleScore = evalCandidate(cardNorm);
        const slugScore = evalCandidate(slugNorm);
        const combined = Math.max(titleScore, slugScore);
        if (combined > best) best = combined;
      }

      if (best > 0 && href && /\\/anime\\/(?:stream\\/)?[^/]+\\/?$/i.test(href.split('?')[0])) {
        best += 10;
      }
      return best;
    };

    // Locate clickable cards specifically inside the redesigned "Animes" results section
    const findAnimesSectionCards = () => {
      const otherSectionRx = /^(?:episoden|personen|faqs?|serien|filme|ergebnisse)/i;
      const headers = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, div, span, p')).filter((el) => {
        if (!isVisible(el)) return false;
        if (el.children.length > 2) return false;
        const txt = (el.textContent || '').trim();
        return /^animes?(?:\\s*\\(\\d+\\)|\\s+\\d+)?$/i.test(txt);
      });

      for (const header of headers) {
        // 1. Check immediate sibling grid/list container right after the "Animes" heading
        let sibling = header.nextElementSibling;
        while (sibling) {
          const sibText = (sibling.textContent || '').trim();
          if (otherSectionRx.test(sibText) && sibText.length < 30) break;
          const items = Array.from(sibling.querySelectorAll('a[href], [role="link"], [data-href], article, [class*="card"]')).filter(isVisible);
          const links = items
            .map((el) => (el.tagName === 'A' ? el : el.querySelector('a[href]') || el))
            .filter((el, idx, arr) => arr.indexOf(el) === idx && !isExcludedHref(el.href || el.getAttribute('data-href') || ''));
          if (links.length > 0) return links;
          sibling = sibling.nextElementSibling;
        }

        // 2. Check enclosing section/container if it does not also wrap Episoden/Personen/FAQs
        let parent = header.parentElement;
        for (let depth = 0; depth < 3 && parent; depth++) {
          const subHeadings = Array.from(parent.querySelectorAll('h1, h2, h3, h4, h5')).map((h) => (h.textContent || '').trim());
          const wrapsOtherSections = subHeadings.some((t) => /^(?:episoden|personen|faqs?)(?:\\s*\\(\\d+\\))?$/i.test(t));
          if (!wrapsOtherSections) {
            const links = Array.from(parent.querySelectorAll('a[href]')).filter(
              (a) => isVisible(a) && !isExcludedHref(a.href)
            );
            if (links.length > 0) return links;
          }
          parent = parent.parentElement;
        }
      }

      // Fallback: visible anime links inside main content (excluding Episoden/Personen/FAQs/nav)
      const root = document.querySelector('main, #content, .content, .searchResults, #searchResults') || document.body;
      return Array.from(root.querySelectorAll('a[href*="/anime/"]')).filter(
        (a) => isVisible(a) && !isExcludedHref(a.href) && !a.closest('header, nav, footer')
      );
    };

    const pickBestAnimeCard = (ignoreHrefs) => {
      const cards = findAnimesSectionCards();
      if (cards.length === 0) return null;

      let best = null;
      let bestScore = -1;

      for (const el of cards) {
        const href = el.href || el.getAttribute('data-href') || '';
        const cleanBase = href
          ? href.split('?')[0].split('#')[0].replace(/\\/(?:staffel-\\d+|season-\\d+|filme).*$/i, '').replace(/\\/+$/, '')
          : '';
        const cardTitle = extractCardTitle(el);
        const score = scoreTitleMatch(cardTitle, href);
        if (ignoreHrefs && cleanBase && ignoreHrefs.has(cleanBase) && score < 80) continue;
        if (score > bestScore) {
          bestScore = score;
          best = { el, href, cleanBase, cardTitle, score };
        }
      }

      if (best && best.score > 0) return best;

      // If no scored match but we have fresh cards inside the dedicated Animes section, pick the first fresh one
      const firstFresh = cards.find((el) => {
        const href = el.href || el.getAttribute('data-href') || '';
        const cleanBase = href ? href.split('?')[0].split('#')[0].replace(/\\/+$/, '') : '';
        return !ignoreHrefs || !cleanBase || !ignoreHrefs.has(cleanBase);
      });
      if (firstFresh) {
        const href = firstFresh.href || firstFresh.getAttribute('data-href') || '';
        const cleanBase = href
          ? href.split('?')[0].split('#')[0].replace(/\\/(?:staffel-\\d+|season-\\d+|filme).*$/i, '').replace(/\\/+$/, '')
          : '';
        return { el: firstFresh, href, cleanBase, cardTitle: extractCardTitle(firstFresh), score: 1 };
      }
      return null;
    };

    const clickCardAndReturn = (picked) => {
      picked.el.scrollIntoView({ block: 'center' });
      picked.el.click();
      return {
        status: 'clicked',
        href: picked.href || '',
        seriesUrl: picked.cleanBase || '',
        cardTitle: picked.cardTitle || '',
      };
    };

    const findVisibleSearchInput = () => {
      const selectorGroups = [
        'input[placeholder*="Suche" i], input[placeholder*="Search" i], input[type="search"]',
        '#search, input[name="q"], input[name="keyword"], input[name="search"]',
        'main input[type="text"], form input[type="text"], input[type="text"]',
      ];
      for (const sel of selectorGroups) {
        const candidates = Array.from(document.querySelectorAll(sel)).filter((el) => !el.disabled && isVisible(el));
        if (candidates.length > 0) return candidates[0];
      }
      return null;
    };

    const setReactVueValue = (inputEl, val) => {
      inputEl.focus();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(inputEl, val);
      else inputEl.value = val;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const triggerSearchSubmit = (inputEl) => {
      const form = inputEl.closest('form');
      const scope = form || inputEl.parentElement?.parentElement || document;
      const buttons = Array.from(scope.querySelectorAll('button, input[type="submit"]')).filter(isVisible);

      const submitBtn =
        buttons.find((b) => /suchen|search/i.test((b.textContent || b.value || '').trim())) ||
        buttons.find((b) => (b.getAttribute('type') || '').toLowerCase() === 'submit');

      if (submitBtn) {
        submitBtn.click();
        return;
      }

      inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      inputEl.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      inputEl.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));

      if (form) {
        try {
          if (typeof form.requestSubmit === 'function') form.requestSubmit();
          else form.submit();
        } catch {
          // ignore if SPA intercepts submit
        }
      }
    };

    // Step 1: Check immediately if search results ("Animes" section) are ALREADY visible on this page
    const alreadyVisible = pickBestAnimeCard(null);
    if (alreadyVisible && alreadyVisible.score >= 20) {
      return clickCardAndReturn(alreadyVisible);
    }

    // Record pre-existing links so we don't confuse unrelated nav/recommendation links with search results
    const preExistingHrefs = new Set(
      findAnimesSectionCards()
        .map((el) => (el.href || el.getAttribute('data-href') || '').split('?')[0].split('#')[0].replace(/\\/+$/, ''))
        .filter(Boolean)
    );

    // Step 2: Poll every 250ms (up to 6 seconds) for the redesigned search input to mount
    let input = null;
    for (let i = 0; i < 24; i++) {
      // Also re-check in case SPA hydrated search results while waiting
      const hydrated = pickBestAnimeCard(null);
      if (hydrated && hydrated.score >= 20) {
        return clickCardAndReturn(hydrated);
      }
      input = findVisibleSearchInput();
      if (input) break;
      await wait(250);
    }

    for (const q of queries) {
      const activeInput = findVisibleSearchInput() || input;
      if (activeInput) {
        setReactVueValue(activeInput, q);
        await wait(150);
        triggerSearchSubmit(activeInput);

        // Poll every 250ms for up to 5 seconds for the "Animes" results section cards to appear
        for (let poll = 0; poll < 20; poll++) {
          await wait(250);
          const picked = pickBestAnimeCard(preExistingHrefs);
          if (picked) {
            return clickCardAndReturn(picked);
          }
        }
      }
    }

    return { status: 'not_found' };
  })();`;
}

function buildAniWorldEpisodeNavScript(
  seasonNumber: number,
  episodeNumber: number,
  seriesUrl: string
): string {
  const seriesJson = JSON.stringify(seriesUrl.replace(/\/+$/, ''));
  return `(async () => {
    const season = ${seasonNumber};
    const ep = ${episodeNumber};
    const seriesBase = ${seriesJson};
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 8 && rect.height > 8;
    };

    const currentUrl = window.location.href;
    const epHrefExactRx = season === 0
      ? new RegExp('(?:filme/film-0*' + ep + '|specials?[^/]*/episode-0*' + ep + ')(?:/|[?]|#|$)', 'i')
      : new RegExp('(?:staffel-0*' + season + '|season-0*' + season + ')/episode-0*' + ep + '(?:/|[?]|#|$)', 'i');

    const epOnlyRx = season === 0
      ? new RegExp('/film-0*' + ep + '(?:/|[?]|#|$)', 'i')
      : new RegExp('/episode-0*' + ep + '(?:/|[?]|#|$)', 'i');

    // Already on target episode page — stop cleanly
    if (epHrefExactRx.test(currentUrl)) {
      return { status: 'already_there', href: currentUrl };
    }

    // 1. Wait briefly for Staffeln / Episoden controls to hydrate
    for (let i = 0; i < 10; i++) {
      if (document.querySelector('a[href*="episode-"], a[href*="staffel-"], a[href*="film-"], table tbody tr')) break;
      await wait(250);
    }

    // Helper: find container right next to a section label like "Staffeln" or "Episoden"
    const findRowLinksByLabel = (labelRx) => {
      const labels = Array.from(document.querySelectorAll('span, strong, div, h2, h3, h4, li, p')).filter((el) => {
        if (!isVisible(el) || el.children.length > 2) return false;
        return labelRx.test((el.textContent || '').trim());
      });
      for (const lbl of labels) {
        const container = lbl.closest('ul, div, section, nav') || lbl.parentElement;
        if (!container) continue;
        const links = Array.from(container.querySelectorAll('a[href], button')).filter(isVisible);
        if (links.length > 0) return links;
        const sib = container.nextElementSibling;
        if (sib) {
          const sibLinks = Array.from(sib.querySelectorAll('a[href], button')).filter(isVisible);
          if (sibLinks.length > 0) return sibLinks;
        }
      }
      return [];
    };

    const allLinks = Array.from(document.querySelectorAll('a[href]')).filter(isVisible);

    // 2. Direct link match for exact requested season & episode
    const directEpLink = allLinks.find((a) => epHrefExactRx.test(a.href));
    if (directEpLink) {
      directEpLink.scrollIntoView({ block: 'center' });
      directEpLink.click();
      return { status: 'clicked_episode', href: directEpLink.href };
    }

    // 3. Ensure requested season is active first (check Staffeln row or URL)
    const onSeasonAlready = season === 0
      ? /\\/filme(?:\\/|[?]|#|$)/i.test(currentUrl)
      : new RegExp('/(?:staffel|season)-0*' + season + '(?:/|[?]|#|$)', 'i').test(currentUrl);

    if (!onSeasonAlready) {
      const seasonHrefRx = season === 0
        ? /\\/filme(?:\\/|[?]|#|$)/i
        : new RegExp('/(?:staffel|season)-0*' + season + '(?:/|[?]|#|$)', 'i');
      const seasonExactTextRx = season === 0
        ? /^(?:filme|movies?|specials?)$/i
        : new RegExp('^(?:staffel|season|s)?[ ]*0*' + season + '$', 'i');

      const staffelnLinks = findRowLinksByLabel(/^staffeln:?$/i);
      const seasonTarget =
        staffelnLinks.find((el) => (el.href && seasonHrefRx.test(el.href)) || seasonExactTextRx.test((el.textContent || '').trim())) ||
        allLinks.find((a) => seasonHrefRx.test(a.href)) ||
        Array.from(document.querySelectorAll('button, a, [role="tab"]')).find(
          (el) => isVisible(el) && seasonExactTextRx.test((el.textContent || '').trim())
        );

      if (seasonTarget) {
        const isNavLink =
          seasonTarget.tagName === 'A' &&
          seasonTarget.href &&
          seasonTarget.href !== currentUrl &&
          !seasonTarget.href.endsWith('#');
        seasonTarget.click();
        if (isNavLink) {
          return { status: 'clicked_season', href: seasonTarget.href };
        }
        await wait(900);
      } else {
        const seasonUrl = season === 0 ? seriesBase + '/filme' : seriesBase + '/staffel-' + season;
        window.location.href = seasonUrl;
        return { status: 'clicked_season', href: seasonUrl };
      }
    }

    // 4. Now on active season page: match exact episode href
    const refreshedLinks = Array.from(document.querySelectorAll('a[href]')).filter(isVisible);
    const epHrefMatch = refreshedLinks.find((a) => epHrefExactRx.test(a.href) || epOnlyRx.test(a.href));
    if (epHrefMatch) {
      epHrefMatch.scrollIntoView({ block: 'center' });
      epHrefMatch.click();
      return { status: 'clicked_episode', href: epHrefMatch.href };
    }

    // 5. Match exact episode number button inside the "Episoden" row
    const exactNumRx = new RegExp('^0*' + ep + '$');
    const episodenRowItems = findRowLinksByLabel(/^episoden:?$/i);
    const rowEpBtn = episodenRowItems.find((el) => exactNumRx.test((el.textContent || '').trim()));
    if (rowEpBtn) {
      rowEpBtn.scrollIntoView({ block: 'center' });
      rowEpBtn.click();
      return { status: 'clicked_episode', href: rowEpBtn.href || '' };
    }

    // 6. Match episode row in the episode table
    const tableRows = Array.from(document.querySelectorAll('table tbody tr, tr[data-episode-id], [class*="episode-row"], [class*="seasonEpisodesList"] tr')).filter(isVisible);
    const epLabelRx = new RegExp('^(?:e|ep[.]?|episode|folge)?[ ]*0*' + ep + '(?:[^0-9]|$)', 'i');
    for (const row of tableRows) {
      const firstCellText = (row.querySelector('td, th, [class*="number"]')?.textContent || row.textContent || '').trim();
      const rowDataNum = row.getAttribute('data-episode-season-id') || row.getAttribute('data-episode');
      if (rowDataNum === String(ep) || exactNumRx.test(firstCellText) || epLabelRx.test(firstCellText)) {
        const clickable = row.querySelector('a[href]') || row;
        clickable.scrollIntoView({ block: 'center' });
        clickable.click();
        return { status: 'clicked_episode', href: clickable.href || '' };
      }
    }

    // 7. If season === 1 and episode > 24 (likely TMDB absolute numbering), map across AniWorld seasons
    if (season === 1 && ep > 24) {
      return { status: 'needs_absolute_map', seriesUrl: seriesBase };
    }

    // 8. Direct URL fallback for both /anime/stream/<slug> and /anime/<slug>
    const targetUrl = season === 0
      ? seriesBase + '/filme/film-' + ep
      : seriesBase + '/staffel-' + season + '/episode-' + ep;
    window.location.href = targetUrl;
    return { status: 'navigated_url', href: targetUrl };
  })();`;
}

// Counts episodes in each AniWorld season (Staffel 1, Staffel 2, ...) to map absolute episodes (e.g. Ep 25 -> Staffel 2 Ep 1)
function buildAniWorldAbsoluteMapScript(absoluteEpisode: number, seriesUrl: string): string {
  const seriesJson = JSON.stringify(seriesUrl.replace(/\/+$/, ''));
  return `(async () => {
    const absEp = ${absoluteEpisode};
    const seriesBase = ${seriesJson};

    const countEpisodesInDoc = (doc, seasonNum) => {
      const epNums = new Set();
      const epRx = new RegExp('/(?:staffel|season)-0*' + seasonNum + '/episode-0*([0-9]+)(?:/|[?]|#|$)', 'i');
      for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
        const m = (a.getAttribute('href') || a.href || '').match(epRx);
        if (m) epNums.add(Number(m[1]));
      }
      if (epNums.size > 0) return epNums.size;

      // Fallback: count episode rows in table or Episoden row
      const rows = doc.querySelectorAll('table tbody tr[data-episode-id], table tbody tr[data-episode-season-id], [class*="seasonEpisodesList"] tbody tr');
      if (rows.length > 0) return rows.length;
      return 0;
    };

    // Discover regular seasons from links on the anime overview page
    const seasonMap = new Map();
    const seasonRx = /\\/(?:staffel|season)-0*([0-9]+)(?:\\/|[?]|#|$)/i;
    for (const a of Array.from(document.querySelectorAll('a[href]'))) {
      const href = a.href || '';
      if (!href.includes('/anime/')) continue;
      const m = href.match(seasonRx);
      if (m) {
        const num = Number(m[1]);
        if (num >= 1 && !seasonMap.has(num)) {
          const cleanSeasonUrl = href.split('?')[0].split('#')[0].replace(/\\/episode-.*$/i, '').replace(/\\/+$/, '');
          seasonMap.set(num, cleanSeasonUrl);
        }
      }
    }

    if (seasonMap.size === 0) {
      seasonMap.set(1, seriesBase + '/staffel-1');
    }

    const sortedSeasons = Array.from(seasonMap.entries()).sort((a, b) => a[0] - b[0]);
    let remaining = absEp;

    for (const [seasonNum, seasonUrl] of sortedSeasons) {
      let count = 0;
      const curNorm = window.location.href.split('?')[0].split('#')[0].replace(/\\/+$/, '');
      if (curNorm === seasonUrl || (seasonNum === 1 && curNorm === seriesBase)) {
        count = countEpisodesInDoc(document, seasonNum);
      }

      if (count === 0) {
        try {
          const res = await fetch(seasonUrl, { credentials: 'include' });
          if (res.ok) {
            const html = await res.text();
            const doc = new DOMParser().parseFromString(html, 'text/html');
            count = countEpisodesInDoc(doc, seasonNum);
          }
        } catch {
          // ignore fetch error
        }
      }

      if (count <= 0) continue;

      if (remaining <= count) {
        const target = seasonUrl + '/episode-' + remaining;
        window.location.href = target;
        return { status: 'mapped', mappedSeason: seasonNum, mappedEpisode: remaining, href: target };
      }
      remaining -= count;
    }

    return { status: 'unmapped' };
  })();`;
}

function buildAniWorldAutoStartPlayerScript(): string {
  return `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const isForbiddenChrome = (el) =>
      Boolean(el && el.closest('footer, header, nav, aside, [role="contentinfo"], [role="navigation"]'));

    const isVisible = (el) => {
      if (!el || isForbiddenChrome(el)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 12 && rect.height > 12;
    };

    const hosterIframeRx = /(?:voe|streamtape|vidoza|dood|filemoon|vidmoly|loadx|luluvdo|redirect|embed|player)/i;

    const findPlayerContainer = () => {
      const iframe = Array.from(document.querySelectorAll('iframe[src]')).find(
        (f) => isVisible(f) && (hosterIframeRx.test(f.src || '') || f.getBoundingClientRect().width >= 300)
      );
      if (iframe) return iframe;

      const video = Array.from(document.querySelectorAll('video')).find(isVisible);
      if (video) return video;

      const container = Array.from(
        document.querySelectorAll('.hosterSiteVideo, .inSiteWebStream, [class*="player"], [id*="player"], [class*="video-container"]')
      ).find((el) => isVisible(el) && el.getBoundingClientRect().height >= 160);
      return container || null;
    };

    const centerPlayer = () => {
      const target = findPlayerContainer();
      if (target) {
        try {
          target.scrollIntoView({ behavior: 'instant', block: 'center' });
        } catch {
          target.scrollIntoView({ block: 'center' });
        }
      }
      return target;
    };

    // Wait briefly for episode player / hoster container to render
    for (let i = 0; i < 12; i++) {
      if (
        findPlayerContainer() ||
        document.querySelector('.hosterSiteVideo, a.watchEpisode, a[href*="/redirect/"], li[data-link-target]')
      ) {
        break;
      }
      await wait(250);
    }

    // 1. Scroll the video player iframe / container cleanly to the center of the viewport
    const playerEl = centerPlayer();

    // 2. If a real video player or hoster iframe is already loaded, keep centered and stop
    const existingVideo = Array.from(document.querySelectorAll('video')).find(isVisible);
    if (existingVideo && (existingVideo.src || existingVideo.querySelector('source'))) {
      try {
        existingVideo.muted = false;
        await existingVideo.play();
      } catch {}
      centerPlayer();
      return { status: 'already_playing' };
    }

    const existingIframe = Array.from(document.querySelectorAll('iframe[src]')).find(
      (f) => isVisible(f) && (hosterIframeRx.test(f.src || '') || f.getBoundingClientRect().width >= 300)
    );
    if (existingIframe) {
      centerPlayer();
      return { status: 'already_playing' };
    }

    // 3. Strictly scope language/hoster controls to the episode player section (NEVER footer/header/nav)
    const playerScope =
      document.querySelector('.hosterSiteVideo, [class*="episode-player"], [class*="stream-player"], main') ||
      playerEl?.parentElement ||
      document.body;

    const langButtons = Array.from(
      playerScope.querySelectorAll('.changeLanguageBox img[data-lang-key], [data-lang-key]')
    ).filter((el) => isVisible(el) && !el.closest('footer, header, nav'));

    if (langButtons.length > 0) {
      const germanDub = langButtons.find((el) => el.getAttribute('data-lang-key') === '1');
      const germanSub = langButtons.find((el) => el.getAttribute('data-lang-key') === '3');
      const preferredLang = germanDub || germanSub;
      if (
        preferredLang &&
        !preferredLang.classList.contains('selected') &&
        !preferredLang.classList.contains('active')
      ) {
        preferredLang.click();
        await wait(300);
      }
    }

    // 4. Find visible hoster / play buttons strictly inside the player section
    const rawHosters = Array.from(
      playerScope.querySelectorAll(
        'ul.row li a.watchEpisode, a.watchEpisode, li[data-link-target], [data-link-target], a[href*="/redirect/"], .hosterSiteVideo li a, .hosterSiteVideo button'
      )
    ).filter((el) => {
      if (!isVisible(el)) return false;
      const li = el.closest('li');
      if (li && window.getComputedStyle(li).display === 'none') return false;
      return true;
    });

    if (rawHosters.length > 0) {
      const scoreHoster = (el) => {
        const ctx = [
          el.textContent,
          el.getAttribute('title'),
          el.getAttribute('aria-label'),
          el.getAttribute('href'),
          el.getAttribute('data-link-target'),
          el.closest('li')?.textContent,
        ].join(' ').toLowerCase();

        let score = 10;
        if (ctx.includes('voe')) score += 50;
        else if (ctx.includes('vidoza')) score += 40;
        else if (ctx.includes('streamtape')) score += 35;
        else if (ctx.includes('vidmoly')) score += 30;
        else if (ctx.includes('filemoon')) score += 25;
        else if (ctx.includes('dood')) score += 20;

        const langKey = el.closest('[data-lang-key]')?.getAttribute('data-lang-key');
        if (langKey === '1') score += 15;
        else if (langKey === '3') score += 10;
        return score;
      };

      rawHosters.sort((a, b) => scoreHoster(b) - scoreHoster(a));
      const best = rawHosters[0];
      const clickTarget = best.querySelector('a.watchEpisode, a, button, .icon, h4') || best;
      clickTarget.click();
      await wait(400);
      centerPlayer();
      return { status: 'clicked_hoster' };
    }

    centerPlayer();
    return { status: 'no_hoster_found' };
  })();`;
}

function buildPrimeSearchScript(title: string, originalTitle?: string): string {
  const targets = JSON.stringify(
    Array.from(new Set([title, originalTitle].filter((s): s is string => Boolean(s && s.trim()))))
  );
  return `(async () => {
    const rawTargets = ${targets};
    const norm = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/['’\`´]/g, '')
        .normalize('NFKD')
        .replace(/[\\u0300-\\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const targets = rawTargets.map(norm).filter(Boolean);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    const isVisible = (el) => {
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 12 && rect.height > 12;
    };

    const scoreTitle = (rawTitle) => {
      const cand = norm(rawTitle);
      if (!cand) return -1;
      let best = -1;
      for (const t of targets) {
        if (!t) continue;
        const tWords = t.split(' ').filter(Boolean);
        const cWords = cand.split(' ').filter(Boolean);
        const extraWords = Math.max(0, cWords.length - tWords.length);
        let sc = -1;
        if (cand === t) sc = 300;
        else if (cand.startsWith(t + ' ')) sc = 200 - extraWords * 16 - Math.min(40, cand.length - t.length);
        else if (t.startsWith(cand + ' ')) sc = 180 - Math.min(40, t.length - cand.length);
        else if (cand.includes(t)) sc = 145 - extraWords * 14;
        else {
          const sigWords = tWords.filter((w) => w.length >= 2);
          const hits = sigWords.filter((w) => cWords.includes(w)).length;
          if (sigWords.length > 0 && hits === sigWords.length) {
            sc = hits * 30 - extraWords * 10;
          }
        }
        if (sc > best) best = sc;
      }
      return best;
    };

    const paidOnlyRx = /(?:^|\\s)(?:kaufen|leihen|ab\\s+\\d|buy|rent|channel|kostenlos\\s+testen)(?:\\s|$)/i;
    const includedPrimeRx = /(?:in\\s+prime\\s+enthalten|included\\s+with\\s+prime|mit\\s+prime|prime\\s+enthalten)/i;

    const extractCanonicalPrimeUrl = (href) => {
      if (!href) return '';
      try {
        const u = new URL(href, window.location.origin);
        const mDp = u.pathname.match(/(\\/(?:gp\\/video\\/detail|detail|dp)\\/[A-Z0-9_-]{8,40})/i);
        if (mDp) return u.origin + mDp[1];
        if (u.pathname.includes('/gp/video/detail/') || u.pathname.includes('/detail/')) {
          return u.origin + u.pathname.replace(/\\/+$/, '');
        }
      } catch {}
      return '';
    };

    const start = Date.now();
    while (Date.now() - start < 8000) {
      const cards = Array.from(
        document.querySelectorAll(
          '[data-testid="card"], [data-automation-id="search-result-card"], article[data-card-title], .s-result-item[data-asin], [data-testid="grid-container"] article'
        )
      ).filter(isVisible);

      const candidates = [];
      for (const card of cards) {
        const link =
          card.querySelector('a[href*="/gp/video/detail/"], a[href*="/detail/"], a[href*="/dp/"]') ||
          (card.tagName === 'A' ? card : null);
        const href = link?.getAttribute('href') || link?.href || '';
        const canonical = extractCanonicalPrimeUrl(href);
        if (!canonical) continue;

        const titleText =
          card.getAttribute('data-card-title') ||
          link?.getAttribute('aria-label') ||
          card.querySelector('h2, h3, [data-testid="card-title"], [data-automation-id="title"]')?.textContent ||
          card.querySelector('img[alt]')?.getAttribute('alt') ||
          '';
        const score = scoreTitle(titleText);
        if (score <= 0) continue;

        const cardText = (card.innerText || card.textContent || '').trim();
        const hasPrimeBadge =
          Boolean(card.querySelector('[data-testid="entitlement-icon"], .prime-logo, [aria-label*="Prime" i]')) ||
          includedPrimeRx.test(cardText);
        const looksPaidOnly = paidOnlyRx.test(cardText) && !hasPrimeBadge;

        candidates.push({
          url: canonical,
          title: titleText.trim(),
          score: score + (hasPrimeBadge ? 35 : 0) - (looksPaidOnly ? 60 : 0),
          looksPaidOnly,
        });
      }

      // Fallback: inspect direct detail links inside main if card containers differed
      if (candidates.length === 0) {
        const root = document.querySelector('main, #a-page') || document.body;
        const links = Array.from(
          root.querySelectorAll('a[href*="/gp/video/detail/"], a[href*="/detail/"], a[href*="/dp/"]')
        ).filter((a) => isVisible(a) && !a.closest('header, nav, footer'));

        for (const a of links) {
          const canonical = extractCanonicalPrimeUrl(a.getAttribute('href') || a.href || '');
          if (!canonical) continue;
          const label =
            a.getAttribute('aria-label') ||
            a.querySelector('img[alt]')?.getAttribute('alt') ||
            a.textContent ||
            '';
          const score = scoreTitle(label);
          if (score >= 120) {
            candidates.push({ url: canonical, title: label.trim(), score, looksPaidOnly: false });
          }
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.score - a.score);
        const best = candidates[0];
        if (best && best.score > 0) {
          setTimeout(() => {
            window.location.href = best.url;
          }, 0);
          return { status: 'found', titleUrl: best.url, matchedTitle: best.title };
        }
      }

      await wait(300);
    }

    return { status: 'not_found' };
  })();`;
}

function buildPrimeAdSkipperScript(enabled: boolean): string {
  return `(() => {
    const enabled = ${JSON.stringify(enabled)};
    const key = '__mdPrimeAdSkipper';
    const existing = window[key];

    const restoreVideo = (state) => {
      if (!state || !state.inAd) return;
      const videos = Array.from(document.querySelectorAll('video'));
      if (state.activeVideo && !videos.includes(state.activeVideo)) {
        videos.push(state.activeVideo);
      }
      for (const v of videos) {
        try {
          if (v.playbackRate !== 1) v.playbackRate = 1;
        } catch {}
        if (typeof state.savedMuted === 'boolean') {
          try {
            v.muted = state.savedMuted;
          } catch {}
        }
      }
      state.inAd = false;
      state.savedMuted = null;
      state.activeVideo = null;
    };

    if (!enabled) {
      if (existing) {
        try {
          clearInterval(existing.timer);
        } catch {}
        if (existing.onPageHide) {
          try {
            window.removeEventListener('pagehide', existing.onPageHide);
          } catch {}
        }
        restoreVideo(existing);
        delete window[key];
      }
      return { active: false };
    }

    if (existing && existing.timer) {
      return { active: true };
    }

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 4 && rect.height > 4;
    };

    const skipLabelRx = /^(?:überspringen|skip|werbung\\s+überspringen|trailer\\s+überspringen|vorschau\\s+überspringen|skip\\s+ad|skip\\s+trailer|skip\\s+recap|skip\\s+intro)$/i;
    const adTimerRx = /^(?:werbung|ad)(?:\\s+\\d+\\s+(?:von|of)\\s+\\d+)?(?:\\s*[·•:\\-]\\s*|\\s+)\\d+:\\d+/i;
    const adSimpleRx = /^(?:werbung|ad)\\s+\\d+:\\d+/i;

    const findActiveVideo = () => {
      const videos = Array.from(document.querySelectorAll('video')).filter((v) => {
        const r = v.getBoundingClientRect();
        return r.width > 60 && r.height > 60;
      });
      if (videos.length === 0) return null;
      return (
        videos.find((v) => !v.paused && v.readyState >= 2) ||
        videos.find((v) => v.readyState >= 1) ||
        videos[0]
      );
    };

    const findSkipButton = () => {
      const direct = Array.from(
        document.querySelectorAll(
          '.atvwebplayersdk-skipelement-button, [class*="skipelement-button" i]'
        )
      ).find(isVisible);
      if (direct) return direct;

      const playerRoot =
        document.querySelector('.webPlayerSDKUiContainer, .atvwebplayersdk-overlays-container, #dv-web-player') ||
        document;
      return Array.from(playerRoot.querySelectorAll('button, [role="button"]')).find((el) => {
        if (!isVisible(el)) return false;
        const txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
        return txt.length > 0 && txt.length <= 40 && skipLabelRx.test(txt);
      });
    };

    const isAdIndicatorVisible = () => {
      const directIndicators = document.querySelectorAll(
        '.atvwebplayersdk-adtimeindicator-text, .atvwebplayersdk-ad-timer'
      );
      for (const el of directIndicators) {
        if (isVisible(el) && (el.textContent || '').trim().length > 0) {
          return true;
        }
      }

      const playerRoot = document.querySelector(
        '.webPlayerSDKUiContainer, .atvwebplayersdk-overlays-container, #dv-web-player, [id*="web-player" i]'
      );
      if (!playerRoot) return false;

      const nodes = playerRoot.querySelectorAll('div, span, p');
      for (const el of nodes) {
        if (el.children.length > 2 || !isVisible(el)) continue;
        const txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!txt || txt.length > 48) continue;
        if (adSimpleRx.test(txt) || adTimerRx.test(txt)) {
          return true;
        }
      }
      return false;
    };

    const state = {
      inAd: false,
      savedMuted: null,
      activeVideo: null,
      lastSkipClickAt: 0,
      timer: null,
    };

    state.timer = setInterval(() => {
      const video = findActiveVideo();
      if (!video) {
        if (state.inAd) {
          restoreVideo(state);
        }
        return;
      }

      // 1. Auto-skip trailers / recaps when Amazon's skip button appears
      const now = Date.now();
      if (now - state.lastSkipClickAt > 1500) {
        const skipBtn = findSkipButton();
        if (skipBtn) {
          state.lastSkipClickAt = now;
          try {
            skipBtn.click();
          } catch {}
        }
      }

      // 2. Detect SSAI ad breaks -> mute + attempt 16x speed, then restore immediately when ad ends
      const adActive = isAdIndicatorVisible();
      if (adActive) {
        if (!state.inAd) {
          state.inAd = true;
          state.savedMuted = Boolean(video.muted);
          state.activeVideo = video;
        }
        try {
          if (!video.muted) video.muted = true;
        } catch {}
        try {
          if (video.playbackRate !== 16) video.playbackRate = 16;
        } catch {}
      } else if (state.inAd) {
        restoreVideo(state);
      }
    }, 300);

    state.onPageHide = () => {
      try {
        clearInterval(state.timer);
      } catch {}
      restoreVideo(state);
      delete window[key];
    };
    window.addEventListener('pagehide', state.onPageHide, { once: true });

    window[key] = state;
    return { active: true };
  })();`;
}

export function WebviewPlayer({
  session,
  adblockEnabled = true,
  onBack,
  onSwitchToLocal,
  onChangeSource,
}: WebviewPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const webviewRef = useRef<ElectronWebviewElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const autoNavRef = useRef({
    runId: 0,
    searchClicked: false,
    searchResultsPicked: false,
    episodeClicked: false,
    crunchyrollApiTried: false,
    crunchyrollCachedSeriesId: '',
    netflixIntendedUrl: '',
    netflixTitleId: '',
    netflixSearchDone: false,
    netflixCardClicked: false,
    netflixEpisodeDone: false,
    netflixAwaitingEpisodeWatchId: false,
    netflixAwaitingMovieWatchId: false,
    netflixReachedTarget: false,
    netflixBrowseRedirects: 0,
    netflixHandledNavKeys: new Set<string>(),
    netflixBusy: false,
    primeSearchDone: false,
    primeDetailDone: false,
    primeSeasonSwitched: false,
    primeBusy: false,
    aniworldFallbackUsed: false,
    aniworldSeasonRedirected: false,
    aniworldEpisodeRedirected: false,
    aniworldAbsoluteMapped: false,
    aniworldPlayerStarted: false,
  });

  const [targetUrl, setTargetUrl] = useState<string>('');
  const [userAgent, setUserAgent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [barVisible, setBarVisible] = useState(true);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Auto-hide top overlay bar after 2 seconds of mouse inactivity for a clean cinema feel
  const resetHideTimer = useCallback(() => {
    setBarVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (!dropdownOpen) {
        setBarVisible(false);
      }
    }, 2000);
  }, [dropdownOpen]);

  useEffect(() => {
    if (dropdownOpen) {
      setBarVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else {
      resetHideTimer();
    }
  }, [dropdownOpen, resetHideTimer]);

  // Ensure top bar hide timer & Prime AdSkipper observer are cleaned up on unmount
  useEffect(() => {
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      const wv = webviewRef.current;
      if (wv && session.source === 'prime') {
        try {
          void wv.executeJavaScript(buildPrimeAdSkipperScript(false), false).catch(() => {});
        } catch {
          // webview already destroyed
        }
      }
    };
  }, [session.source]);

  // Fetch clean Chrome Linux User-Agent from main process
  useEffect(() => {
    void mediaDuckApi
      .getStreamingUserAgent()
      .then(setUserAgent)
      .catch(() => setUserAgent(navigator.userAgent));
  }, []);

  // Build / resolve initial target URL using cached provider URLs when available
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    const nextRunId = autoNavRef.current.runId + 1;
    autoNavRef.current = {
      runId: nextRunId,
      searchClicked: false,
      searchResultsPicked: false,
      episodeClicked: false,
      crunchyrollApiTried: false,
      crunchyrollCachedSeriesId: '',
      netflixIntendedUrl: '',
      netflixTitleId: '',
      netflixSearchDone: false,
      netflixCardClicked: false,
      netflixEpisodeDone: false,
      netflixAwaitingEpisodeWatchId: false,
      netflixAwaitingMovieWatchId: false,
      netflixReachedTarget: false,
      netflixBrowseRedirects: 0,
      netflixHandledNavKeys: new Set<string>(),
      netflixBusy: false,
      primeSearchDone: false,
      primeDetailDone: false,
      primeSeasonSwitched: false,
      primeBusy: false,
      aniworldFallbackUsed: false,
      aniworldSeasonRedirected: false,
      aniworldEpisodeRedirected: false,
      aniworldAbsoluteMapped: false,
      aniworldPlayerStarted: false,
    };

    const resolveUrl = async () => {
      const cached = await mediaDuckApi
        .getProviderLink(session.mediaType, session.tmdbId)
        .catch(() => null);

      const q = encodeURIComponent(session.title);

      if (session.source === 'netflix') {
        let netflixTarget = `https://www.netflix.com/search?q=${q}`;

        if (session.browseOnly) {
          if (cached?.netflixTitleId) {
            autoNavRef.current.netflixTitleId = cached.netflixTitleId;
            autoNavRef.current.netflixSearchDone = true;
            netflixTarget = `https://www.netflix.com/title/${cached.netflixTitleId}`;
          }
        } else if (session.mediaType === 'movie') {
          if (cached?.netflixTitleId) {
            autoNavRef.current.netflixTitleId = cached.netflixTitleId;
            autoNavRef.current.netflixSearchDone = true;
            netflixTarget = `https://www.netflix.com/watch/${cached.netflixTitleId}`;
          }
        } else {
          const sNum = session.seasonNumber ?? 1;
          const eNum = session.episodeNumber ?? 1;
          const epKey = `${sNum}:${eNum}`;
          const cachedWatchId = cached?.netflixEpisodes?.[epKey];

          if (cachedWatchId) {
            autoNavRef.current.netflixTitleId = cached?.netflixTitleId ?? '';
            autoNavRef.current.netflixSearchDone = true;
            autoNavRef.current.netflixEpisodeDone = true;
            netflixTarget = `https://www.netflix.com/watch/${cachedWatchId}`;
          } else if (cached?.netflixTitleId) {
            autoNavRef.current.netflixTitleId = cached.netflixTitleId;
            autoNavRef.current.netflixSearchDone = true;
            netflixTarget = `https://www.netflix.com/title/${cached.netflixTitleId}`;
          }
        }

        autoNavRef.current.netflixIntendedUrl = netflixTarget;
        return netflixTarget;
      }

      if (session.source === 'crunchyroll') {
        if (cached?.crunchyrollSeriesId) {
          autoNavRef.current.crunchyrollCachedSeriesId = cached.crunchyrollSeriesId;
        }

        // Instant cache hit: jump straight to https://www.crunchyroll.com/watch/<episodeId>
        if (
          !session.browseOnly &&
          session.mediaType === 'tv' &&
          session.episodeNumber !== undefined &&
          cached?.crunchyrollEpisodes
        ) {
          const sNum = session.seasonNumber ?? 1;
          const relKey = `${sNum}:${session.episodeNumber}`;
          const absKey = session.absoluteEpisodeNumber
            ? `abs:${session.absoluteEpisodeNumber}`
            : '';
          const directWatchUrl =
            cached.crunchyrollEpisodes[relKey] ||
            (absKey ? cached.crunchyrollEpisodes[absKey] : undefined);
          if (directWatchUrl) {
            autoNavRef.current.crunchyrollApiTried = true;
            return directWatchUrl;
          }
        }

        if (cached?.crunchyrollUrl) {
          return cached.crunchyrollUrl;
        }
        return `https://www.crunchyroll.com/search?q=${q}`;
      }

      if (session.source === 'prime') {
        // Always open the cached series detail URL (never cache individual Prime episode URLs)
        if (cached?.primeTitleUrl) {
          autoNavRef.current.primeSearchDone = true;
          return cached.primeTitleUrl;
        }
        return `https://www.amazon.de/gp/video/search?phrase=${q}`;
      }

      const isLikelyAbsoluteAniWorld =
        !session.browseOnly &&
        session.mediaType === 'tv' &&
        (session.seasonNumber ?? 1) === 1 &&
        (session.episodeNumber ?? 1) > 24;

      return mediaDuckApi.resolveAniWorldUrl({
        tmdbId: session.tmdbId,
        title: session.title,
        originalTitle: session.originalTitle,
        mediaType: session.mediaType,
        // When season === 1 and episode > 24, open the anime overview first so we can map absolute episode -> real season
        seasonNumber:
          session.browseOnly || isLikelyAbsoluteAniWorld ? undefined : session.seasonNumber,
        episodeNumber:
          session.browseOnly || isLikelyAbsoluteAniWorld ? undefined : session.episodeNumber,
        cachedSeriesUrl: cached?.aniworldUrl || session.aniWorldSeriesUrl,
      });
    };

    void resolveUrl().then((url) => {
      if (!cancelled) {
        setTargetUrl(url);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    session.source,
    session.tmdbId,
    session.title,
    session.originalTitle,
    session.mediaType,
    session.seasonNumber,
    session.episodeNumber,
    session.absoluteEpisodeNumber,
    session.browseOnly,
    session.aniWorldSeriesUrl,
  ]);

  // Smart deep-linking automation on webview navigation events
  const runDeepLinkAutomation = useCallback(
    async (navUrlOverride?: string) => {
      const wv = webviewRef.current;
      if (!wv) return;

      let currentUrl = navUrlOverride || '';
      if (!currentUrl) {
        try {
          currentUrl = wv.getURL();
        } catch {
          return;
        }
      }
      if (!currentUrl) return;

    // 1. Crunchyroll direct /watch/<id> resolution via Crunchyroll's internal web API + local DB caching
    if (session.source === 'crunchyroll' && currentUrl.includes('crunchyroll.com')) {
      // Already on the target episode player page
      if (currentUrl.includes('/watch/')) {
        autoNavRef.current.crunchyrollApiTried = true;
        return;
      }

      // Capture & cache series URL/ID whenever landing on /series/<id>
      const seriesMatch = currentUrl.match(
        /(https:\/\/www\.crunchyroll\.com\/series\/([^/?#]+)(?:\/[^/?#]+)?)/i
      );
      if (seriesMatch) {
        autoNavRef.current.crunchyrollCachedSeriesId = seriesMatch[2];
        void mediaDuckApi
          .saveProviderLink({
            mediaType: session.mediaType,
            tmdbId: session.tmdbId,
            crunchyrollUrl: seriesMatch[1],
            crunchyrollSeriesId: seriesMatch[2],
          })
          .catch(() => {});
      }

      // Skip login/SSO pages so user can sign in cleanly
      if (currentUrl.includes('/login') || currentUrl.includes('sso.crunchyroll.com')) {
        return;
      }

      // Resolve series + all season/episode /watch/<id> URLs once via internal API (no DOM clicking!)
      if (!autoNavRef.current.crunchyrollApiTried) {
        autoNavRef.current.crunchyrollApiTried = true;
        try {
          const res = await wv.executeJavaScript<{
            status?: string;
            seriesId?: string;
            seriesUrl?: string;
            episodeMap?: Record<string, string>;
            availableSeasons?: number[];
            targetWatchUrl?: string;
          }>(
            buildCrunchyrollApiResolveScript({
              title: session.title,
              originalTitle: session.originalTitle,
              mediaType: session.mediaType,
              seasonNumber: session.seasonNumber ?? 1,
              episodeNumber: session.episodeNumber ?? 1,
              absoluteEpisodeNumber: session.absoluteEpisodeNumber,
              episodeTitle: session.episodeTitle,
              cachedSeriesId: autoNavRef.current.crunchyrollCachedSeriesId || undefined,
              browseOnly: session.browseOnly,
            }),
            false
          );

          if (res?.status === 'resolved' && res.seriesId) {
            autoNavRef.current.crunchyrollCachedSeriesId = res.seriesId;
            await mediaDuckApi
              .saveProviderLink({
                mediaType: session.mediaType,
                tmdbId: session.tmdbId,
                crunchyrollSeriesId: res.seriesId,
                crunchyrollUrl: res.seriesUrl,
                crunchyrollEpisodes: res.episodeMap,
                crunchyrollAvailableSeasons:
                  session.mediaType === 'tv' && Array.isArray(res.availableSeasons)
                    ? res.availableSeasons
                    : undefined,
              })
              .catch(() => {});

            if (!session.browseOnly && res.targetWatchUrl) {
              void wv.loadURL(res.targetWatchUrl);
              return;
            }
            if (res.seriesUrl && !currentUrl.includes(`/series/${res.seriesId}`)) {
              void wv.loadURL(res.seriesUrl);
              return;
            }
            return;
          }
        } catch {
          // Fall through to clean series-page fallback
        }
      }

      // Clean fallback if API unavailable (e.g. user not logged in yet): open the series overview page from /search without clicking random episodes
      if (
        (currentUrl.includes('/search') || currentUrl.includes('/suche')) &&
        !autoNavRef.current.searchClicked
      ) {
        autoNavRef.current.searchClicked = true;
        try {
          const res = await wv.executeJavaScript<{ clicked?: boolean; href?: string }>(
            buildCrunchyrollSearchScript(session.title, session.originalTitle),
            true
          );
          if (res?.href && res.href.includes('/series/')) {
            const cleanSeries = res.href.split('?')[0];
            const idPart = cleanSeries.match(/\/series\/([^/?#]+)/i)?.[1];
            void mediaDuckApi
              .saveProviderLink({
                mediaType: session.mediaType,
                tmdbId: session.tmdbId,
                crunchyrollUrl: cleanSeries,
                crunchyrollSeriesId: idPart,
              })
              .catch(() => {});
          }
        } catch {
          // ignore
        }
      }
      return;
    }

    // 2. Netflix strict search, profile-gate guard, /title episode resolution & DB caching
    if (session.source === 'netflix' && currentUrl.includes('netflix.com')) {
      if (autoNavRef.current.netflixBusy) {
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(currentUrl);
      } catch {
        return;
      }

      const pathname = parsedUrl.pathname || '';
      const jbvParam = parsedUrl.searchParams.get('jbv');
      const runId = autoNavRef.current.runId;
      const isStale = () => autoNavRef.current.runId !== runId;

      // Never interfere with login / signup / marketing landing pages
      if (
        pathname === '/' ||
        pathname.startsWith('/login') ||
        pathname.startsWith('/signup') ||
        /^\/[a-z]{2}(?:-[a-z]{2})?\/login/i.test(pathname)
      ) {
        return;
      }

      // Already on /watch/<id>
      const watchMatch = pathname.match(/^\/watch\/(\d+)/);
      if (watchMatch) {
        const watchId = watchMatch[1];
        if (
          autoNavRef.current.netflixAwaitingMovieWatchId &&
          session.mediaType === 'movie'
        ) {
          autoNavRef.current.netflixAwaitingMovieWatchId = false;
          autoNavRef.current.netflixTitleId = watchId;
          void mediaDuckApi
            .saveProviderLink({
              mediaType: session.mediaType,
              tmdbId: session.tmdbId,
              netflixTitleId: watchId,
              netflixUrl: `https://www.netflix.com/title/${watchId}`,
            })
            .catch(() => {});
        } else if (
          autoNavRef.current.netflixAwaitingEpisodeWatchId &&
          session.mediaType === 'tv' &&
          !session.browseOnly
        ) {
          autoNavRef.current.netflixAwaitingEpisodeWatchId = false;
          const sNum = session.seasonNumber ?? 1;
          const eNum = session.episodeNumber ?? 1;
          void mediaDuckApi
            .saveProviderLink({
              mediaType: session.mediaType,
              tmdbId: session.tmdbId,
              netflixTitleId: autoNavRef.current.netflixTitleId || undefined,
              netflixEpisodes: { [`${sNum}:${eNum}`]: watchId },
            })
            .catch(() => {});
        }
        autoNavRef.current.netflixReachedTarget = true;
        return;
      }

      // On /title/<id> page OR detail modal (?jbv=<id> on /browse or /search after card click)
      const titleMatch = pathname.match(/^\/title\/(\d+)/);
      const isExpectedJbvModal =
        Boolean(jbvParam && /^\d+$/.test(jbvParam)) &&
        ((pathname.startsWith('/browse') &&
          Boolean(autoNavRef.current.netflixTitleId) &&
          jbvParam === autoNavRef.current.netflixTitleId) ||
          (autoNavRef.current.netflixCardClicked &&
            (pathname.startsWith('/search') || pathname.startsWith('/browse'))));

      if (titleMatch || isExpectedJbvModal) {
        const activeTitleId = titleMatch?.[1] || jbvParam || autoNavRef.current.netflixTitleId;
        if (activeTitleId && activeTitleId !== autoNavRef.current.netflixTitleId) {
          autoNavRef.current.netflixTitleId = activeTitleId;
          void mediaDuckApi
            .saveProviderLink({
              mediaType: session.mediaType,
              tmdbId: session.tmdbId,
              netflixTitleId: activeTitleId,
              netflixUrl: `https://www.netflix.com/title/${activeTitleId}`,
            })
            .catch(() => {});
        }

        if (session.browseOnly) {
          autoNavRef.current.netflixReachedTarget = true;
          return;
        }

        if (session.mediaType === 'movie') {
          if (activeTitleId) {
            const watchUrl = `https://www.netflix.com/watch/${activeTitleId}`;
            autoNavRef.current.netflixIntendedUrl = watchUrl;
            void wv.loadURL(watchUrl);
          }
          return;
        }

        // TV show: select requested season + find episode card inside .episodeSelector/modal, cache watchId, and navigate
        const titleNavKey = `title:${parsedUrl.pathname}${parsedUrl.search}`;
        if (
          !autoNavRef.current.netflixEpisodeDone &&
          !autoNavRef.current.netflixHandledNavKeys.has(titleNavKey)
        ) {
          autoNavRef.current.netflixHandledNavKeys.add(titleNavKey);
          autoNavRef.current.netflixBusy = true;
          try {
            const sNum = session.seasonNumber ?? 1;
            const eNum = session.episodeNumber ?? 1;
            const res = await wv.executeJavaScript<{
              status?: string;
              source?: string;
              watchId?: string;
              detectedTitleId?: string;
            }>(buildNetflixTitleEpisodeScript(sNum, eNum, activeTitleId || undefined), true);

            if (isStale()) return;

            const resolvedTitleId = res?.detectedTitleId || activeTitleId || undefined;
            if (resolvedTitleId && resolvedTitleId !== autoNavRef.current.netflixTitleId) {
              autoNavRef.current.netflixTitleId = resolvedTitleId;
            }

            if (res?.status === 'profile_gate') {
              autoNavRef.current.netflixHandledNavKeys.delete(titleNavKey);
              const waitRes = await wv.executeJavaScript<{ status?: string }>(
                buildNetflixProfileGateWaitScript(),
                false
              );
              if (isStale()) return;
              autoNavRef.current.netflixBusy = false;
              if (waitRes?.status === 'ready_to_navigate' && autoNavRef.current.netflixIntendedUrl) {
                autoNavRef.current.netflixBrowseRedirects += 1;
                void wv.loadURL(autoNavRef.current.netflixIntendedUrl);
              } else if (waitRes?.status === 'on_target') {
                void runDeepLinkAutomation();
              }
              return;
            }

            if (res?.status === 'found_episode' && res.watchId) {
              autoNavRef.current.netflixEpisodeDone = true;
              const epWatchId = res.watchId;
              const watchUrl = `https://www.netflix.com/watch/${epWatchId}`;
              autoNavRef.current.netflixIntendedUrl = watchUrl;
              await mediaDuckApi
                .saveProviderLink({
                  mediaType: session.mediaType,
                  tmdbId: session.tmdbId,
                  netflixTitleId: resolvedTitleId,
                  netflixEpisodes: { [`${sNum}:${eNum}`]: epWatchId },
                })
                .catch(() => {});
            } else if (res?.status === 'clicked_episode') {
              autoNavRef.current.netflixEpisodeDone = true;
              autoNavRef.current.netflixAwaitingEpisodeWatchId = true;
            }
          } catch {
            // ignore
          } finally {
            if (!isStale()) {
              autoNavRef.current.netflixBusy = false;
            }
          }
        }
        return;
      }

      // Guard: NEVER click anything on /profiles or plain /browse.
      // If profile picker is shown, wait until user selects a profile, then proceed to intended target URL.
      if (pathname.startsWith('/profiles') || pathname.startsWith('/browse')) {
        if (
          !autoNavRef.current.netflixReachedTarget &&
          autoNavRef.current.netflixBrowseRedirects < 2 &&
          autoNavRef.current.netflixIntendedUrl
        ) {
          autoNavRef.current.netflixBusy = true;
          try {
            const waitRes = await wv.executeJavaScript<{
              status?: string;
              pathname?: string;
            }>(buildNetflixProfileGateWaitScript(), false);

            if (isStale()) return;

            if (waitRes?.status === 'ready_to_navigate') {
              autoNavRef.current.netflixBrowseRedirects += 1;
              void wv.loadURL(autoNavRef.current.netflixIntendedUrl);
            } else if (waitRes?.status === 'on_search') {
              autoNavRef.current.netflixBusy = false;
              void runDeepLinkAutomation();
              return;
            }
          } catch {
            // ignore
          } finally {
            if (!isStale()) {
              autoNavRef.current.netflixBusy = false;
            }
          }
        }
        return;
      }

      // Strict search matching on /search?q=... (falcorCache first, then simple DOM fallback)
      const searchNavKey = `search:${parsedUrl.pathname}${parsedUrl.search}`;
      if (
        pathname.startsWith('/search') &&
        !autoNavRef.current.netflixSearchDone &&
        !autoNavRef.current.netflixHandledNavKeys.has(searchNavKey)
      ) {
        autoNavRef.current.netflixHandledNavKeys.add(searchNavKey);
        autoNavRef.current.netflixBusy = true;
        try {
          const res = await wv.executeJavaScript<{
            status?: string;
            source?: string;
            id?: string;
            matchedTitle?: string;
            dest?: string;
            pathname?: string;
          }>(
            buildNetflixSearchScript(
              session.title,
              session.originalTitle,
              session.mediaType,
              Boolean(session.browseOnly)
            ),
            true
          );

          if (isStale()) return;

          if (res?.status === 'profile_gate') {
            autoNavRef.current.netflixHandledNavKeys.delete(searchNavKey);
            const waitRes = await wv.executeJavaScript<{ status?: string }>(
              buildNetflixProfileGateWaitScript(),
              false
            );
            if (isStale()) return;
            autoNavRef.current.netflixBusy = false;
            if (waitRes?.status === 'ready_to_navigate' && autoNavRef.current.netflixIntendedUrl) {
              autoNavRef.current.netflixBrowseRedirects += 1;
              void wv.loadURL(autoNavRef.current.netflixIntendedUrl);
            } else if (waitRes?.status === 'on_search') {
              void runDeepLinkAutomation();
            }
            return;
          }

          if (res?.status === 'redirected') {
            autoNavRef.current.netflixHandledNavKeys.delete(searchNavKey);
            autoNavRef.current.netflixBusy = false;
            void runDeepLinkAutomation();
            return;
          }

          if (res?.status === 'found' && res.id) {
            const titleId = res.id;
            autoNavRef.current.netflixTitleId = titleId;
            autoNavRef.current.netflixSearchDone = true;

            const nextUrl =
              res.dest ||
              (session.browseOnly
                ? `https://www.netflix.com/title/${titleId}`
                : session.mediaType === 'movie'
                ? `https://www.netflix.com/watch/${titleId}`
                : `https://www.netflix.com/title/${titleId}`);

            autoNavRef.current.netflixIntendedUrl = nextUrl;

            await mediaDuckApi
              .saveProviderLink({
                mediaType: session.mediaType,
                tmdbId: session.tmdbId,
                netflixTitleId: titleId,
                netflixUrl: `https://www.netflix.com/title/${titleId}`,
              })
              .catch(() => {});
          } else if (res?.status === 'clicked_card') {
            // Card was clicked to open the title modal directly (when no video_id attribute was exposed)
            autoNavRef.current.netflixSearchDone = true;
            autoNavRef.current.netflixCardClicked = true;

            if (session.browseOnly) {
              autoNavRef.current.netflixReachedTarget = true;
            } else if (session.mediaType === 'movie') {
              const modalRes = await wv.executeJavaScript<{ status?: string; id?: string }>(
                buildNetflixModalMoviePlayScript(),
                true
              );
              if (isStale()) return;
              if (modalRes?.status === 'found_id' && modalRes.id) {
                autoNavRef.current.netflixTitleId = modalRes.id;
                await mediaDuckApi
                  .saveProviderLink({
                    mediaType: session.mediaType,
                    tmdbId: session.tmdbId,
                    netflixTitleId: modalRes.id,
                    netflixUrl: `https://www.netflix.com/title/${modalRes.id}`,
                  })
                  .catch(() => {});
                const watchUrl = `https://www.netflix.com/watch/${modalRes.id}`;
                autoNavRef.current.netflixIntendedUrl = watchUrl;
                void wv.loadURL(watchUrl);
              } else if (modalRes?.status === 'clicked_play') {
                autoNavRef.current.netflixAwaitingMovieWatchId = true;
              }
            } else if (!autoNavRef.current.netflixEpisodeDone) {
              // TV show: resolve season & episode directly inside the opened modal
              const sNum = session.seasonNumber ?? 1;
              const eNum = session.episodeNumber ?? 1;
              const epRes = await wv.executeJavaScript<{
                status?: string;
                source?: string;
                watchId?: string;
                detectedTitleId?: string;
              }>(buildNetflixTitleEpisodeScript(sNum, eNum), true);

              if (isStale()) return;

              const resolvedTitleId = epRes?.detectedTitleId || undefined;
              if (resolvedTitleId) {
                autoNavRef.current.netflixTitleId = resolvedTitleId;
              }

              if (epRes?.status === 'found_episode' && epRes.watchId) {
                autoNavRef.current.netflixEpisodeDone = true;
                const watchUrl = `https://www.netflix.com/watch/${epRes.watchId}`;
                autoNavRef.current.netflixIntendedUrl = watchUrl;
                await mediaDuckApi
                  .saveProviderLink({
                    mediaType: session.mediaType,
                    tmdbId: session.tmdbId,
                    netflixTitleId: resolvedTitleId,
                    netflixEpisodes: { [`${sNum}:${eNum}`]: epRes.watchId },
                  })
                  .catch(() => {});
              } else if (epRes?.status === 'clicked_episode') {
                autoNavRef.current.netflixEpisodeDone = true;
                autoNavRef.current.netflixAwaitingEpisodeWatchId = true;
                if (resolvedTitleId) {
                  void mediaDuckApi
                    .saveProviderLink({
                      mediaType: session.mediaType,
                      tmdbId: session.tmdbId,
                      netflixTitleId: resolvedTitleId,
                    })
                    .catch(() => {});
                }
              }
            }
          } else {
            autoNavRef.current.netflixSearchDone = true;
          }
        } catch {
          // ignore
        } finally {
          if (!isStale()) {
            autoNavRef.current.netflixBusy = false;
          }
        }
      }
      return;
    }

    // 2.5. Amazon Prime Video (amazon.de): open series/movie detail page cleanly + SSAI ad-skipper
    if (
      session.source === 'prime' &&
      (currentUrl.includes('amazon.de') ||
        currentUrl.includes('amazon.com') ||
        currentUrl.includes('primevideo.com'))
    ) {
      let parsedPrime: URL;
      try {
        parsedPrime = new URL(currentUrl);
      } catch {
        return;
      }
      const pPath = parsedPrime.pathname || '';
      const runId = autoNavRef.current.runId;
      const isStale = () => autoNavRef.current.runId !== runId;

      // Never interfere with Amazon sign-in / auth / captcha screens
      if (
        pPath.startsWith('/ap/') ||
        pPath.includes('/signin') ||
        pPath.includes('/errors/validateCaptcha')
      ) {
        return;
      }

      // Keep Prime Video SSAI smart ad-skipper & auto-muter active whenever enabled in Settings
      void wv.executeJavaScript(buildPrimeAdSkipperScript(adblockEnabled), false).catch(() => {});

      // Detail page (/gp/video/detail/... or /detail/... or /dp/...): cache series/movie URL once and stop cleanly
      const detailMatch = pPath.match(/(\/(?:gp\/video\/detail|detail|dp)\/[A-Z0-9._-]{8,64})/i);
      if (detailMatch) {
        if (!autoNavRef.current.primeDetailDone) {
          autoNavRef.current.primeDetailDone = true;
          const canonicalTitleUrl = `${parsedPrime.origin}${detailMatch[1]}`;
          void mediaDuckApi
            .saveProviderLink({
              mediaType: session.mediaType,
              tmdbId: session.tmdbId,
              primeTitleUrl: canonicalTitleUrl,
            })
            .catch(() => {});
        }
        return;
      }

      // Search results page (/gp/video/search): open matching title detail page once
      if (
        pPath.includes('/search') &&
        !autoNavRef.current.primeSearchDone &&
        !autoNavRef.current.primeBusy
      ) {
        autoNavRef.current.primeBusy = true;
        try {
          const res = await wv.executeJavaScript<{
            status?: string;
            titleUrl?: string;
          }>(buildPrimeSearchScript(session.title, session.originalTitle), false);

          if (isStale()) return;
          autoNavRef.current.primeSearchDone = true;

          if (res?.status === 'found' && res.titleUrl) {
            await mediaDuckApi
              .saveProviderLink({
                mediaType: session.mediaType,
                tmdbId: session.tmdbId,
                primeTitleUrl: res.titleUrl,
              })
              .catch(() => {});
          }
        } catch {
          // ignore
        } finally {
          if (!isStale()) {
            autoNavRef.current.primeBusy = false;
          }
        }
      }
      return;
    }

    // 3. AniWorld Cloudflare-safe slug check + redesigned search ("Animes" section) + episode deep-link
    if (session.source === 'aniworld' && currentUrl.includes('aniworld.to')) {
      const isAniWorldSearchPage =
        currentUrl.includes('/search') || currentUrl.includes('/suche');

      // Run on search page both when empty (to fill & submit) AND when search results reload (to click best "Animes" card)
      if (isAniWorldSearchPage && !autoNavRef.current.searchResultsPicked) {
        try {
          const res = await wv.executeJavaScript<{
            status?: 'challenge' | 'clicked' | 'not_found';
            href?: string;
            seriesUrl?: string;
          }>(buildAniWorldAutoSearchScript(session.title, session.originalTitle), true);

          if (res?.status === 'challenge') {
            return;
          }

          if (res?.status === 'clicked') {
            autoNavRef.current.searchResultsPicked = true;
            if (res.seriesUrl) {
              await mediaDuckApi
                .saveProviderLink({
                  mediaType: session.mediaType,
                  tmdbId: session.tmdbId,
                  aniworldUrl: res.seriesUrl,
                })
                .catch(() => {});
            }
            // If clicking the card didn't trigger navigation and we have a direct href, navigate cleanly
            if (res.href && res.href.includes('aniworld.to')) {
              window.setTimeout(() => {
                try {
                  const nowUrl = wv.getURL();
                  if (nowUrl.includes('/search') || nowUrl.includes('/suche')) {
                    void wv.loadURL(res.href!);
                  }
                } catch {
                  // ignore
                }
              }, 1200);
            }
          }
        } catch {
          // ignore
        }
        return;
      }

      try {
        const check = await wv.executeJavaScript<{
          status?: string;
          seriesUrl?: string;
          url?: string;
        }>(buildAniWorldFallbackCheckScript(), false);

        if (check?.status === 'challenge') {
          return;
        }

        if (check?.status === 'not_found') {
          // If an episode URL (/anime/.../staffel-X/episode-Y) 404'd, try mapping absolute episode on the anime's main overview page first
          const isEpisodeUrl404 =
            !session.browseOnly &&
            currentUrl.includes('/anime/') &&
            /\/(?:episode-\d+|film-\d+)(?:\/|\?|#|$)/i.test(currentUrl);

          if (
            isEpisodeUrl404 &&
            !autoNavRef.current.aniworldAbsoluteMapped &&
            session.episodeNumber !== undefined
          ) {
            const seriesBase = currentUrl
              .split('?')[0]
              .split('#')[0]
              .replace(/\/(?:staffel-\d+|season-\d+|filme|episodes?).*$/i, '')
              .replace(/\/+$/, '');
            if (seriesBase.includes('/anime/')) {
              autoNavRef.current.aniworldAbsoluteMapped = true;
              autoNavRef.current.aniworldEpisodeRedirected = false;
              void wv.loadURL(seriesBase);
              return;
            }
          }

          if (!autoNavRef.current.aniworldFallbackUsed) {
            autoNavRef.current.aniworldFallbackUsed = true;
            autoNavRef.current.searchClicked = false;
            autoNavRef.current.searchResultsPicked = false;
            void wv.loadURL('https://aniworld.to/search');
          }
        } else if (check?.status === 'ok' && check.seriesUrl) {
          // Cache the verified anime main page URL/slug immediately in local DB
          await mediaDuckApi
            .saveProviderLink({
              mediaType: session.mediaType,
              tmdbId: session.tmdbId,
              aniworldUrl: check.seriesUrl,
            })
            .catch(() => {});

          // In "Open on AniWorld" browse mode, stop right on the anime's main overview page
          if (session.browseOnly) {
            return;
          }

          // Step A: If on an episode page (/episode- or /film-), center player & clean controls once
          const isEpisodePage = /\/(?:episode-\d+|film-\d+)(?:\/|\?|#|$)/i.test(currentUrl);
          if (isEpisodePage) {
            autoNavRef.current.aniworldEpisodeRedirected = true;
            if (!autoNavRef.current.aniworldPlayerStarted) {
              autoNavRef.current.aniworldPlayerStarted = true;
              await wv.executeJavaScript(buildAniWorldAutoStartPlayerScript(), true);
            }
            return;
          }

          // Step B: On anime / season overview page -> navigate to exact Season & Episode (or map absolute episode across seasons)
          if (
            session.mediaType === 'tv' &&
            session.seasonNumber !== undefined &&
            session.episodeNumber !== undefined &&
            !autoNavRef.current.aniworldEpisodeRedirected
          ) {
            const seasonNum = session.seasonNumber;
            const epNum = session.episodeNumber;
            const absEp = session.absoluteEpisodeNumber ?? epNum;

            // If we bounced back from an episode 404 OR TMDB gave Season 1 Ep > 24, map across seasons by episode count
            if (
              (autoNavRef.current.aniworldAbsoluteMapped || (seasonNum === 1 && epNum > 24)) &&
              absEp > 0
            ) {
              autoNavRef.current.aniworldAbsoluteMapped = true;
              const mapRes = await wv.executeJavaScript<{ status?: string }>(
                buildAniWorldAbsoluteMapScript(absEp, check.seriesUrl),
                true
              );
              if (mapRes?.status === 'mapped') {
                autoNavRef.current.aniworldEpisodeRedirected = true;
                return;
              }
            }

            const epRes = await wv.executeJavaScript<{ status?: string; href?: string }>(
              buildAniWorldEpisodeNavScript(seasonNum, epNum, check.seriesUrl),
              true
            );
            if (epRes?.status === 'needs_absolute_map') {
              autoNavRef.current.aniworldAbsoluteMapped = true;
              const mapRes = await wv.executeJavaScript<{ status?: string }>(
                buildAniWorldAbsoluteMapScript(absEp, check.seriesUrl),
                true
              );
              if (mapRes?.status === 'mapped') {
                autoNavRef.current.aniworldEpisodeRedirected = true;
              }
            } else if (
              epRes?.status === 'already_there' ||
              epRes?.status === 'clicked_episode' ||
              epRes?.status === 'navigated_url'
            ) {
              autoNavRef.current.aniworldEpisodeRedirected = true;
            } else if (epRes?.status === 'clicked_season') {
              if (autoNavRef.current.aniworldSeasonRedirected) {
                autoNavRef.current.aniworldEpisodeRedirected = true;
              } else {
                autoNavRef.current.aniworldSeasonRedirected = true;
              }
            } else {
              autoNavRef.current.aniworldEpisodeRedirected = true;
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }, [session, adblockEnabled]);

  // Attach webview loading & SPA navigation events (must depend on BOTH targetUrl & userAgent so listeners attach on mount)
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;

    const onStart = () => setIsLoading(true);
    const onStop = () => setIsLoading(false);
    const onFail = () => setIsLoading(false);
    const onDomReady = () => {
      if (session.source === 'prime') {
        void runDeepLinkAutomation();
      }
    };
    const onFinishLoad = () => {
      setIsLoading(false);
      void runDeepLinkAutomation();
    };
    const onInPageNav = (ev: Event) => {
      const navUrl = (ev as Event & { url?: string }).url;
      void runDeepLinkAutomation(navUrl);
    };

    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-fail-load', onFail);
    wv.addEventListener('dom-ready', onDomReady);
    wv.addEventListener('did-finish-load', onFinishLoad);
    wv.addEventListener('did-navigate-in-page', onInPageNav);
    return () => {
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
      wv.removeEventListener('did-fail-load', onFail);
      wv.removeEventListener('dom-ready', onDomReady);
      wv.removeEventListener('did-finish-load', onFinishLoad);
      wv.removeEventListener('did-navigate-in-page', onInPageNav);
    };
  }, [targetUrl, userAgent, session.source, runDeepLinkAutomation]);

  // Live-sync Prime Video SSAI ad-skipper when the user toggles Adblocker in Settings
  useEffect(() => {
    if (session.source !== 'prime') return;
    const wv = webviewRef.current;
    if (!wv) return;
    try {
      const url = wv.getURL();
      if (
        url &&
        (url.includes('amazon.de') || url.includes('amazon.com') || url.includes('primevideo.com'))
      ) {
        void wv.executeJavaScript(buildPrimeAdSkipperScript(adblockEnabled), false).catch(() => {});
      }
    } catch {
      // webview not ready yet
    }
  }, [adblockEnabled, session.source]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (containerRef.current) {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // ignore
    }
  };

  const handleReload = () => {
    setIsLoading(true);
    try {
      webviewRef.current?.reload();
    } catch {
      // ignore
    }
  };

  const handleSelectSource = (src: StreamSourceId) => {
    setDropdownOpen(false);
    if (src === 'local') {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      onSwitchToLocal();
      return;
    }
    if (src !== session.source) {
      onChangeSource(src);
    }
  };

  const episodeLabel = session.browseOnly
    ? 'Overview Page'
    : session.mediaType === 'tv' &&
      session.seasonNumber !== undefined &&
      session.episodeNumber !== undefined
    ? `S${String(session.seasonNumber).padStart(2, '0')}E${String(
        session.episodeNumber
      ).padStart(2, '0')}${session.episodeTitle ? ` · ${session.episodeTitle}` : ''}`
    : undefined;

  const availableSources: Array<{ id: StreamSourceId; note?: string }> = [
    ...(session.hasLocal ? [{ id: 'local' as const, note: 'On Disk' }] : []),
    ...(session.hasNetflix || session.source === 'netflix'
      ? [{ id: 'netflix' as const, note: 'Included DE' }]
      : []),
    ...(session.hasCrunchyroll || session.source === 'crunchyroll'
      ? [{ id: 'crunchyroll' as const, note: 'Included DE' }]
      : []),
    ...(session.hasPrime || session.source === 'prime'
      ? [{ id: 'prime' as const, note: 'Prime DE' }]
      : []),
    ...(session.hasAniWorld || session.source === 'aniworld'
      ? [{ id: 'aniworld' as const, note: 'Ad-Blocked' }]
      : []),
  ];

  const activeMeta = SOURCE_META[session.source];

  return (
    <motion.div
      ref={containerRef}
      data-player-surface="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onMouseMove={resetHideTimer}
      className="fixed inset-0 z-50 bg-[#09090b] flex flex-col overflow-hidden"
    >
      {/* Top hover trigger zone so moving mouse near top reveals bar even over webview */}
      <div
        onMouseEnter={resetHideTimer}
        onMouseMove={resetHideTimer}
        className="absolute top-0 inset-x-0 h-5 z-30"
      />

      {/* Subtle peek pill when top bar is hidden */}
      {!barVisible && (
        <button
          type="button"
          onMouseEnter={resetHideTimer}
          onClick={resetHideTimer}
          className="absolute top-1.5 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-zinc-950/65 hover:bg-zinc-900/90 border border-white/15 text-[10px] font-medium text-zinc-400 hover:text-amber-300 backdrop-blur-md transition-all cursor-pointer"
        >
          MediaDuck · {activeMeta.label}
        </button>
      )}

      {/* Sleek Auto-Hiding Top Overlay Bar (hides after 2s of inactivity) */}
      <div
        onMouseEnter={() => {
          setBarVisible(true);
          if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
        }}
        onMouseLeave={resetHideTimer}
        className={`absolute top-0 inset-x-0 z-40 px-4 sm:px-6 py-3 bg-gradient-to-b from-[#09090b]/95 via-[#09090b]/80 to-transparent transition-all duration-250 ${
          barVisible
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 -translate-y-full pointer-events-none'
        }`}
      >
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-[#0e1016]/90 border border-white/12 backdrop-blur-2xl shadow-2xl">
          {/* Left: Back to MediaDuck + Title */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) {
                  void document.exitFullscreen().catch(() => {});
                }
                onBack();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-amber-400 hover:text-zinc-950 text-xs font-semibold text-zinc-100 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to MediaDuck
            </button>

            <div className="min-w-0 hidden sm:block">
              <p className="text-xs font-semibold text-zinc-100 truncate">{session.title}</p>
              {episodeLabel && (
                <p className="text-[11px] text-zinc-400 truncate">{episodeLabel}</p>
              )}
            </div>
          </div>

          {/* Right: Source Switcher Dropdown + Ad-Block Pill + Reload + Fullscreen */}
          <div className="flex items-center gap-2 shrink-0">
            <span
              title="Popup & Ad Blocker Active (persist:streaming)"
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-400/25 text-[10px] font-semibold text-emerald-300"
            >
              <ShieldCheck className="w-3 h-3" />
              Shield Active
            </span>

            {/* Source Switcher Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setDropdownOpen((o) => !o)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/12 text-xs font-semibold text-zinc-100 transition-colors cursor-pointer"
              >
                <span className={`w-2 h-2 rounded-full ${activeMeta.dot}`} />
                <span>{activeMeta.label}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                    dropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence>
                {dropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.96 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-56 rounded-2xl bg-[#101218]/98 border border-white/12 backdrop-blur-2xl p-1.5 shadow-2xl z-50"
                  >
                    <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      Switch Source
                    </p>
                    {availableSources.map((item) => {
                      const meta = SOURCE_META[item.id];
                      const active = item.id === session.source;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectSource(item.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-400/15 text-amber-300 font-semibold'
                              : 'text-zinc-200 hover:bg-white/[0.07]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {item.id === 'local' ? (
                              <HardDrive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            ) : (
                              <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dot}`} />
                            )}
                            <span className="truncate">{meta.label}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {item.note && (
                              <span className="text-[10px] text-zinc-500">{item.note}</span>
                            )}
                            {active && <Check className="w-3.5 h-3.5 text-amber-400" />}
                          </span>
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={handleReload}
              title="Reload Stream"
              className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-amber-400' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize className="w-3.5 h-3.5" />
              ) : (
                <Maximize className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Embedded Electron <webview> with persistent Widevine-ready streaming session */}
      <div className="relative flex-1 w-full h-full bg-black">
        {targetUrl && userAgent ? (
          <webview
            ref={webviewRef}
            src={targetUrl}
            partition="persist:streaming"
            useragent={userAgent}
            webpreferences="plugins=yes"
            className="w-full h-full border-0 bg-black"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-zinc-400">
            <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
            <div className="flex items-center gap-2 text-xs">
              <Tv className="w-4 h-4 text-amber-400" />
              Connecting to {activeMeta.label}...
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
