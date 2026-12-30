import fs from 'node:fs';
import path from 'node:path';
import { app, session, webFrameMain } from 'electron';
import { ElectronBlocker } from '@ghostery/adblocker-electron';
import fetch from 'cross-fetch';

export const STREAMING_PARTITION = 'persist:streaming';

// Clean modern Linux Chrome User-Agent (no Electron/MediaDuck tokens that Netflix/Crunchyroll/Cloudflare reject)
export function getStreamingUserAgent(): string {
  const chromeVersion = process.versions.chrome || '134.0.6998.179';
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

function getChromeMajorVersion(): string {
  const full = process.versions.chrome || '134.0.6998.179';
  return full.split('.')[0] || '134';
}

// Curated fallback ad, popunder, tracker, and malicious redirect domains
const BLOCKED_HOST_SUFFIXES = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'googletagservices.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'propu.sh',
  'exoclick.com',
  'exosrv.com',
  'realsrv.com',
  'trafficjunky.net',
  'trafficfactory.biz',
  'juicyads.com',
  'adsterra.com',
  'highperformanceformat.com',
  'effectivegatecpm.com',
  'profitableratecpm.com',
  'hilltopads.net',
  'clickadu.com',
  'clickaine.com',
  'galaksion.com',
  'monetag.com',
  'acscdn.com',
  'adcash.com',
  'admaven.com',
  'adskeeper.com',
  'adspyglass.com',
  'mgid.com',
  'taboola.com',
  'outbrain.com',
  'revcontent.com',
  'histats.com',
  'whos.amung.us',
  'mc.yandex.ru',
  'tsyndicate.com',
  'a-ads.com',
  'pushame.com',
  'pushwhy.com',
  'pushub.net',
  'notifpush.com',
  'onclkds.com',
  'onclickperformance.com',
  'onclickalgo.com',
  'onclickmax.com',
  'alwingulla.com',
  'glizauvo.net',
  'ugrz.com',
  'bet365.com',
  '1xbet.com',
  'chaturbate.com',
  'stripchat.com',
  'bongacams.com',
  'livejasmin.com',
  'adtng.com',
  'adnium.com',
  'adxpansion.com',
  'bidvertiser.com',
  'ero-advertising.com',
  'plugrush.com',
  'popunder.net',
  'pubfuture.com',
  'richpush.co',
  'rtmark.net',
  'trafficstars.com',
  'twinrdsrv.com',
  'undertone.com',
  'zedo.com',
  'ads-twitter.com',
  'amazon-adsystem.com',
  'criteo.com',
  'criteo.net',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'casalemedia.com',
  'adnxs.com',
  'smartadserver.com',
  'scorecardresearch.com',
  'quantserve.com',
  'hotjar.com',
];

// Core streaming, DRM, authentication, OAuth, SSO, and Captcha hosts — NEVER blocked
const ALLOWED_CORE_HOST_SUFFIXES = [
  // Netflix & CDNs
  'netflix.com',
  'nflxvideo.net',
  'nflxext.com',
  'nflximg.net',
  'nflxso.net',
  // Crunchyroll & Sony SSO / Auth
  'crunchyroll.com',
  'sso.crunchyroll.com',
  'vrv.co',
  'funimation.com',
  'sony.com',
  'sonypictures.com',
  'auth0.com',
  'okta.com',
  'onelogin.com',
  // Amazon Prime Video & CDNs
  'amazon.de',
  'amazon.com',
  'primevideo.com',
  'media-amazon.com',
  'ssl-images-amazon.com',
  'images-amazon.com',
  'aiv-cdn.net',
  'aiv-delivery.net',
  'pv-cdn.net',
  // AniWorld
  'aniworld.to',
  's.to',
  // Cloudflare & Bot/Captcha verification
  'cloudflare.com',
  'challenges.cloudflare.com',
  'cloudflareinsights.com',
  'hcaptcha.com',
  'recaptcha.net',
  'google.com',
  'accounts.google.com',
  'appleid.apple.com',
  'arkoselabs.com',
  'funcaptcha.com',
  'datadome.co',
  'googleapis.com',
  'gstatic.com',
  // Standard static/video CDNs
  'akamaihd.net',
  'akamaized.net',
  'cloudfront.net',
  'fastly.net',
  'jsdelivr.net',
  'unpkg.com',
  'sentry.io',
];

// First-party auth/streaming hosts allowed to navigate in-place inside <webview>
const FIRST_PARTY_STREAM_HOSTS = [
  'netflix.com',
  'crunchyroll.com',
  'sso.crunchyroll.com',
  'amazon.de',
  'amazon.com',
  'primevideo.com',
  'aniworld.to',
  'cloudflare.com',
  'challenges.cloudflare.com',
  'hcaptcha.com',
  'recaptcha.net',
];

// External OAuth popup providers that rely on window.opener
const OAUTH_POPUP_HOSTS = [
  'accounts.google.com',
  'appleid.apple.com',
  'auth0.com',
  'okta.com',
];

// Frames that should NEVER run the hoster auto-play / overlay dismissal script
const NON_HOSTER_FRAME_HOSTS = [
  'aniworld.to',
  'netflix.com',
  'crunchyroll.com',
  'amazon.de',
  'amazon.com',
  'primevideo.com',
  'cloudflare.com',
  'challenges.cloudflare.com',
  'hcaptcha.com',
  'recaptcha.net',
  'google.com',
  'gstatic.com',
];

const BLOCKED_URL_PATTERNS = [
  /\/popunder/i,
  /\/popads/i,
  /\/ads?\/banner/i,
  /\/pagead\//i,
  /\/adserver\//i,
  /[?&](?:ad_type|popunder)=/i,
];

// Custom Ghostery filter additions: protect Netflix/Crunchyroll/SSO/Captcha logins + block hoster overlays
const GHOSTERY_CUSTOM_RULES = [
  // Whitelist streaming & auth/SSO/Captcha domains so EasyList/EasyPrivacy never breaks logins or DRM
  '@@||netflix.com^$document',
  '@@||nflxvideo.net^',
  '@@||nflxext.com^',
  '@@||nflximg.net^',
  '@@||nflxso.net^',
  '@@||crunchyroll.com^$document',
  '@@||sso.crunchyroll.com^$document',
  '@@||vrv.co^',
  '@@||amazon.de^$document',
  '@@||amazon.com^$document',
  '@@||primevideo.com^$document',
  '@@||aiv-cdn.net^',
  '@@||aiv-delivery.net^',
  '@@||pv-cdn.net^',
  '@@||media-amazon.com^',
  '@@||cloudflare.com^',
  '@@||challenges.cloudflare.com^',
  '@@||hcaptcha.com^',
  '@@||recaptcha.net^',
  '@@||accounts.google.com^',
  '@@||appleid.apple.com^',
  '@@||auth0.com^',
  '@@||aniworld.to^$document',
  // Extra cosmetic & network rules for VOE / Streamtape / Vidoza in-player ad overlays
  '##.ad-overlay',
  '##.overlay-ad',
  '##[id*="ad-overlay"]',
  '##[class*="ad-overlay"]',
  '##[class*="popunder"]',
  '##.jw-ad-container',
  '##.vjs-ad-overlay',
  '||popads.net^',
  '||popcash.net^',
  '||propellerads.com^',
  '||propu.sh^',
  '||exoclick.com^',
  '||adsterra.com^',
  '||highperformanceformat.com^',
  '||effectivegatecpm.com^',
  '||profitableratecpm.com^',
  '||hilltopads.net^',
  '||monetag.com^',
  '||clickadu.com^',
  '||galaksion.com^',
  '||alwingulla.com^',
  '||glizauvo.net^',
  '||onclkds.com^',
  '||onclickalgo.com^',
];

function matchesHostSuffix(hostname: string, list: string[]): boolean {
  const lower = hostname.toLowerCase();
  for (const suffix of list) {
    if (lower === suffix || lower.endsWith(`.${suffix}`)) {
      return true;
    }
  }
  return false;
}

export function isBlockedStreamingUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (matchesHostSuffix(host, ALLOWED_CORE_HOST_SUFFIXES)) {
      return false;
    }
    if (matchesHostSuffix(host, BLOCKED_HOST_SUFFIXES)) {
      return true;
    }
    for (const rx of BLOCKED_URL_PATTERNS) {
      if (rx.test(rawUrl)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function buildHosterIframeAutoPlayScript(): string {
  return `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 6 && rect.height > 6;
    };

    // 1. Inject defensive CSS to hide common VOE / Streamtape / Vidoza ad overlays & click shields
    if (!document.getElementById('mediaduck-hoster-clean')) {
      const style = document.createElement('style');
      style.id = 'mediaduck-hoster-clean';
      style.textContent = [
        '.ad-overlay, .overlay-ad, [class*="ad-overlay"], [id*="ad-overlay"],',
        '[class*="ad_overlay"], [id*="ad_overlay"], [class*="ad-banner"], [class*="adBanner"],',
        '[class*="popunder"], .jw-ad-container, .vjs-ad-overlay, .plyr__ads,',
        'a[target="_blank"][style*="position: fixed"], a[target="_blank"][style*="position: absolute"] {',
        '  display: none !important;',
        '  pointer-events: none !important;',
        '  visibility: hidden !important;',
        '}',
      ].join('\\n');
      (document.head || document.documentElement).appendChild(style);
    }

    const adOverlayTextRx = /(?:scan for free|antivirus|malware|virus detected|install vpn|download now|claim your|sponsored|werbung|adblock|disable ad|free trial|protect your)/i;

    const dismissAdOverlays = () => {
      const vw = window.innerWidth || 800;
      const vh = window.innerHeight || 450;

      // A. Click close ('X' / '×' / close button) on floating ad overlays (e.g. VOE "Scan for Free...")
      const candidates = Array.from(document.querySelectorAll('div, section, aside, a, span'));
      for (const el of candidates) {
        if (!el.isConnected || el.tagName === 'VIDEO' || el.querySelector('video')) continue;
        const style = window.getComputedStyle(el);
        const pos = style.position;
        if (pos !== 'fixed' && pos !== 'absolute') continue;

        const rect = el.getBoundingClientRect();
        if (rect.width < 30 || rect.height < 20) continue;

        const txt = (el.innerText || el.textContent || '').trim();
        const isAdTextBox = adOverlayTextRx.test(txt) && txt.length < 400;

        // Check for transparent click-hijack shield covering >50% of the player without controls
        const z = parseInt(style.zIndex || '0', 10) || 0;
        const coversPlayer = rect.width >= vw * 0.5 && rect.height >= vh * 0.5;
        const isPlayerControl = Boolean(
          el.closest('.vjs-control-bar, .plyr__controls, .jw-controls, .jw-controlbar') ||
          el.matches('.vjs-big-play-button, .plyr__control--overlaid, .jw-display-icon-container')
        );
        const isTransparentShield =
          coversPlayer &&
          z >= 2 &&
          !isPlayerControl &&
          !el.querySelector('button[class*="play"], .vjs-big-play-button, .plyr__control--overlaid, .jw-icon-display') &&
          (el.tagName === 'A' || txt.length === 0);

        if (isAdTextBox) {
          const closeBtn = Array.from(el.querySelectorAll('button, a, span, div')).find((b) => {
            if (!isVisible(b)) return false;
            const t = (b.textContent || '').trim();
            const aria = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
            const cls = (b.className || '').toString().toLowerCase();
            return (
              /^[x×✕✖]$/i.test(t) ||
              aria.includes('close') ||
              aria.includes('schließen') ||
              cls.includes('close')
            );
          });
          if (closeBtn) {
            try { closeBtn.click(); } catch {}
          }
          try { el.remove(); } catch { el.style.display = 'none'; }
        } else if (isTransparentShield) {
          try { el.remove(); } catch { el.style.display = 'none'; }
        }
      }
    };

    dismissAdOverlays();

    // 2. Poll every 400ms (up to 6 seconds) until async <video> or play overlay button appears
    let video = null;
    let playBtn = null;
    const playSelectors = [
      '.plyr__control--overlaid',
      '.vjs-big-play-button',
      '.jw-display-icon-container',
      '.jw-icon-display',
      'button[data-plyr="play"]',
      '[aria-label="Play"]',
      '[aria-label="Abspielen"]',
      '.play-button',
      '.spin-play',
      'button.play',
      'button[class*="play"]',
      'div[class*="play-btn"]',
    ].join(', ');

    for (let i = 0; i < 15; i++) {
      dismissAdOverlays();
      video = document.querySelector('video');
      playBtn =
        Array.from(document.querySelectorAll(playSelectors)).find(
          (el) => isVisible(el) && !el.closest('footer, nav, header')
        ) || null;
      if (video || playBtn) {
        break;
      }
      await wait(400);
    }

    // 3. Click play button & call video.play() once (with audio unmuted)
    let triggered = false;
    if (playBtn && (!video || video.paused)) {
      try {
        playBtn.click();
        triggered = true;
      } catch {}
      await wait(350);
      // Re-query <video> in case clicking the big play overlay lazily mounted the <video> element
      video = document.querySelector('video') || video;
    }

    if (video) {
      try {
        video.muted = false;
        if (video.volume === 0) video.volume = 0.85;
      } catch {}
      if (video.paused) {
        try {
          await video.play();
          triggered = true;
        } catch {
          try {
            video.click();
            await video.play();
            triggered = true;
          } catch {}
        }
      }
    }

    // 4. Follow-up sweeps to strip delayed post-play overlays (e.g. VOE "Scan for Free..." popup)
    setTimeout(dismissAdOverlays, 800);
    setTimeout(dismissAdOverlays, 2200);
    return { ok: true, triggered };
  })();`;
}

const UBLOCK_FILTER_LISTS = [
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
  'https://easylist.to/easylistgermany/easylistgermany.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-others.txt',
];

let initialized = false;
let ghosteryBlocker: ElectronBlocker | null = null;
let ghosteryAttached = false;
let streamingAdblockEnabled = true;

async function initGhosteryBlocker(
  streamSession: Electron.Session,
  userDataDir?: string
): Promise<void> {
  const ublockCachePath = userDataDir
    ? path.join(userDataDir, 'ghostery-ublock-de.bin')
    : undefined;
  const fallbackCachePath = userDataDir
    ? path.join(userDataDir, 'ghostery-prebuilt-fallback.bin')
    : undefined;

  let blocker: ElectronBlocker | null = null;

  try {
    blocker = await ElectronBlocker.fromLists(
      fetch,
      UBLOCK_FILTER_LISTS,
      {
        enableCompression: true,
        loadCosmeticFilters: true,
        loadNetworkFilters: true,
        enableMutationObserver: true,
      },
      ublockCachePath
        ? {
            path: ublockCachePath,
            read: fs.promises.readFile,
            write: fs.promises.writeFile,
          }
        : undefined
    );
    console.log(
      '[MediaDuck Adblock] uBlock Origin + EasyList Germany + cosmetic filtering active on persist:streaming'
    );
  } catch (err) {
    console.warn(
      '[MediaDuck Adblock] Failed loading uBlock/EasyList Germany lists, falling back to prebuilt ads & tracking:',
      err instanceof Error ? err.message : err
    );
    try {
      blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(
        fetch,
        fallbackCachePath
          ? {
              path: fallbackCachePath,
              read: fs.promises.readFile,
              write: fs.promises.writeFile,
            }
          : undefined
      );
      console.log(
        '[MediaDuck Adblock] Ghostery prebuilt ads & tracking fallback active on persist:streaming'
      );
    } catch (fallbackErr) {
      console.warn(
        '[MediaDuck Adblock] Prebuilt fallback failed (using built-in domain blocklist):',
        fallbackErr instanceof Error ? fallbackErr.message : fallbackErr
      );
      return;
    }
  }

  // Add MediaDuck streaming allowlist (Netflix/Crunchyroll/SSO/Captcha) + extra hoster overlay rules
  try {
    blocker.updateFromDiff({ added: GHOSTERY_CUSTOM_RULES });
  } catch (diffErr) {
    console.warn('[MediaDuck Adblock] Custom diff warning:', diffErr);
  }

  ghosteryBlocker = blocker;
  if (streamingAdblockEnabled) {
    blocker.enableBlockingInSession(streamSession);
    ghosteryAttached = true;
  }
}

export function setStreamingAdblockEnabled(enabled: boolean): void {
  streamingAdblockEnabled = enabled;
  if (!initialized || !ghosteryBlocker) return;
  const streamSession = session.fromPartition(STREAMING_PARTITION);
  try {
    if (enabled && !ghosteryAttached) {
      ghosteryBlocker.enableBlockingInSession(streamSession);
      ghosteryAttached = true;
    } else if (!enabled && ghosteryAttached) {
      ghosteryBlocker.disableBlockingInSession(streamSession);
      ghosteryAttached = false;
    }
  } catch (err) {
    console.warn('[MediaDuck Adblock] Toggle warning:', err);
  }
}

export async function clearStreamingSessionData(): Promise<void> {
  aniWorldCatalogCache = null;
  aniWorldCatalogFailedAt = 0;
  try {
    const streamSession = session.fromPartition(STREAMING_PARTITION);
    await Promise.all([
      streamSession.clearCache(),
      streamSession.clearStorageData(),
    ]);
  } catch (err) {
    console.warn('[MediaDuck Streaming] Failed clearing session data:', err);
  }
}

export function setupStreamingSession(
  userDataDir?: string,
  initialAdblockEnabled = true,
  options?: { deferAdblockerMs?: number }
): void {
  streamingAdblockEnabled = initialAdblockEnabled;
  if (initialized) return;
  initialized = true;

  const streamSession = session.fromPartition(STREAMING_PARTITION);
  const userAgent = getStreamingUserAgent();
  const chromeMajor = getChromeMajorVersion();
  const cleanSecChUa = `"Chromium";v="${chromeMajor}", "Not:A-Brand";v="24", "Google Chrome";v="${chromeMajor}"`;

  streamSession.setUserAgent(userAgent);

  // Allow Widevine EME (mediaKeySystem), media playback, and fullscreen; block intrusive prompts
  streamSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set([
      'media',
      'mediaKeySystem',
      'fullscreen',
      'pointerLock',
      'audioCapture',
      'clipboard-sanitized-write',
      'storage-access',
      'top-level-storage-access',
    ]);
    callback(allowed.has(permission));
  });

  streamSession.setPermissionCheckHandler((_webContents, permission) => {
    return (
      permission === 'media' ||
      permission === 'mediaKeySystem' ||
      permission === 'fullscreen' ||
      permission === 'storage-access'
    );
  });

  // Immediate fallback blocker active until Ghostery EasyList/EasyPrivacy finishes loading
  streamSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      if (streamingAdblockEnabled && isBlockedStreamingUrl(details.url)) {
        callback({ cancel: true });
        return;
      }
      callback({ cancel: false });
    }
  );

  // Load full Ghostery EasyList + EasyPrivacy + Cosmetic Filtering onto persist:streaming (deferred slightly after first paint)
  const deferMs = options?.deferAdblockerMs ?? 0;
  if (deferMs > 0) {
    setTimeout(() => {
      void initGhosteryBlocker(streamSession, userDataDir);
    }, deferMs);
  } else {
    void initGhosteryBlocker(streamSession, userDataDir);
  }

  // Strip Electron/MediaDuck tokens from User-Agent & Chromium Client Hints so Netflix/Crunchyroll/Cloudflare accept logins
  streamSession.webRequest.onBeforeSendHeaders(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      const headers = details.requestHeaders;
      headers['User-Agent'] = userAgent;

      for (const key of Object.keys(headers)) {
        const lower = key.toLowerCase();
        if (lower === 'sec-ch-ua') {
          headers[key] = cleanSecChUa;
        } else if (lower === 'sec-ch-ua-full-version-list') {
          const fullVer = process.versions.chrome || '134.0.6998.179';
          headers[key] = `"Chromium";v="${fullVer}", "Not:A-Brand";v="24.0.0.0", "Google Chrome";v="${fullVer}"`;
        }
      }

      callback({ requestHeaders: headers });
    }
  );

  // Track handled hoster iframes per episode load (runs once per episode, never interferes with Netflix/Crunchyroll)
  const episodeFrameState = new WeakMap<
    Electron.WebContents,
    { episodeUrl: string; handledFrames: Set<string> }
  >();

  // Block popups/redirects + inject cross-origin hoster iframe overlay cleanup on <webview> instances
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;

    contents.setUserAgent(userAgent);

    // Forward concise MediaDuck Netflix & Prime Video automation diagnostics to main process stdout
    contents.on('console-message', (_ev, _level, message) => {
      if (message.includes('[MediaDuck Netflix]') || message.includes('[MediaDuck Prime')) {
        console.log(message);
      }
    });

    const resetEpisodeFrames = (url: string) => {
      const existing = episodeFrameState.get(contents);
      if (!existing || existing.episodeUrl !== url) {
        episodeFrameState.set(contents, {
          episodeUrl: url,
          handledFrames: new Set(),
        });
      }
    };

    contents.on('did-navigate', (_ev, url) => resetEpisodeFrames(url));
    contents.on('did-navigate-in-page', (_ev, url) => resetEpisodeFrames(url));

    // Cross-origin hoster iframe overlay cleanup via webFrameMain (AniWorld episodes only — no blind center-click)
    contents.on(
      'did-frame-finish-load',
      (_ev, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;

        let mainUrl = '';
        try {
          mainUrl = contents.getURL();
        } catch {
          return;
        }

        // Strictly scope to AniWorld episode/film pages — NEVER touch Netflix or Crunchyroll
        if (
          !mainUrl.includes('aniworld.to') ||
          !/\/(?:episode-\d+|film-\d+)(?:\/|\?|#|$)/i.test(mainUrl)
        ) {
          return;
        }

        const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
        if (!frame || frame.isDestroyed() || frame === contents.mainFrame) {
          return;
        }

        const frameUrl = frame.url || '';
        if (!frameUrl.startsWith('http://') && !frameUrl.startsWith('https://')) {
          return;
        }

        try {
          const host = new URL(frameUrl).hostname;
          if (matchesHostSuffix(host, NON_HOSTER_FRAME_HOSTS) || isBlockedStreamingUrl(frameUrl)) {
            return;
          }
        } catch {
          return;
        }

        let state = episodeFrameState.get(contents);
        if (!state || state.episodeUrl !== mainUrl) {
          state = { episodeUrl: mainUrl, handledFrames: new Set() };
          episodeFrameState.set(contents, state);
        }

        // Guard: run at most once per hoster frame URL for this episode load
        if (state.handledFrames.has(frameUrl)) {
          return;
        }
        state.handledFrames.add(frameUrl);

        void frame
          .executeJavaScript(buildHosterIframeAutoPlayScript(), true)
          .catch(() => {
            // Frame may have navigated or closed before script finished
          });
      }
    );

    contents.setWindowOpenHandler(({ url }) => {
      if (isBlockedStreamingUrl(url)) {
        return { action: 'deny' };
      }

      try {
        const targetHost = new URL(url).hostname;
        const currentUrl = contents.getURL();
        const currentHost = currentUrl ? new URL(currentUrl).hostname : '';

        // Allow OAuth popups (Google/Apple/Auth0 SSO) inside a clean child window sharing persist:streaming
        if (matchesHostSuffix(targetHost, OAUTH_POPUP_HOSTS)) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 520,
              height: 680,
              autoHideMenuBar: true,
              backgroundColor: '#09090b',
              webPreferences: {
                partition: STREAMING_PARTITION,
                contextIsolation: true,
                nodeIntegration: false,
                plugins: true,
              },
            },
          };
        }

        // First-party streaming/login/captcha targets open right inside the current <webview>
        if (
          targetHost === currentHost ||
          matchesHostSuffix(targetHost, FIRST_PARTY_STREAM_HOSTS)
        ) {
          void contents.loadURL(url);
        }
      } catch {
        // ignore invalid URLs
      }

      // Strictly deny all click-hijack popups on streaming/hoster domains
      return { action: 'deny' };
    });

    contents.on('will-redirect', (ev, url) => {
      if (isBlockedStreamingUrl(url)) {
        ev.preventDefault();
      }
    });

    contents.on('will-navigate', (ev, url) => {
      if (isBlockedStreamingUrl(url)) {
        ev.preventDefault();
      }
    });
  });
}

export function isGhosteryAdblockerActive(): boolean {
  return ghosteryBlocker !== null;
}

export async function flushStreamingCookies(): Promise<void> {
  try {
    const streamSession = session.fromPartition(STREAMING_PARTITION);
    await streamSession.cookies.flushStore();
  } catch {
    // ignore flush errors on exit
  }
}

// ==================== VERIFIED ANIWORLD CATALOG & AVAILABILITY ====================

export interface AniWorldCheckResult {
  available: boolean;
  slug?: string;
  seriesUrl?: string;
  /** True when AniWorld was actually queried cleanly (safe to cache negative results in DB). */
  verified: boolean;
}

interface AniWorldCatalogEntry {
  slug: string;
  seriesUrl: string;
  primaryTitle: string;
  latinTitles: string[];
  unicodeTitles: string[];
  strippedTitles: string[];
}

interface AniWorldCatalogIndex {
  entries: AniWorldCatalogEntry[];
  bySlug: Map<string, AniWorldCatalogEntry>;
  byLatin: Map<string, AniWorldCatalogEntry[]>;
  byUnicode: Map<string, AniWorldCatalogEntry[]>;
  byStripped: Map<string, AniWorldCatalogEntry[]>;
  loadedAt: number;
}

const ANIWORLD_CATALOG_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const ANIWORLD_CATALOG_RETRY_COOLDOWN_MS = 60 * 1000; // 60s retry cooldown after CF/network failure

let aniWorldCatalogCache: AniWorldCatalogIndex | null = null;
let aniWorldCatalogFailedAt = 0;
let aniWorldCatalogInFlight: Promise<AniWorldCatalogIndex | null> | null = null;

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&apos;|&#0?39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlTags(str: string): string {
  return decodeHtmlEntities(str.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLatinTitle(str: string): string {
  return stripHtmlTags(str)
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLatinUmlautExpanded(str: string): string {
  return stripHtmlTags(str)
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUnicodeTitle(str: string): string {
  return stripHtmlTags(str)
    .toLowerCase()
    .normalize('NFKC')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTitleNoise(norm: string): string {
  return norm
    .replace(/^(?:the|a|an|der|die|das)\s+/i, '')
    .replace(/\s+(?:tv|ova|ona|anime|\d{4})$/i, '')
    .trim();
}

function slugifyAniWorld(input: string): string {
  return stripHtmlTags(input)
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`:!?.,()[\]]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function extractAniWorldSlug(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const clean = rawUrl.split('?')[0].split('#')[0].replace(/\/+$/, '');
  const m = clean.match(
    /(?:^|aniworld\.to)\/anime\/(?:stream\/)?([a-z0-9][a-z0-9._-]*)(?:\/|$)/i
  );
  if (!m) return undefined;
  const slug = m[1].toLowerCase();
  if (slug === 'stream' || slug === 'animes' || slug === 'search' || slug === 'suche') {
    return undefined;
  }
  return slug;
}

function isCloudflareChallengeHtml(html: string): boolean {
  const head = html.slice(0, 6000).toLowerCase();
  return (
    head.includes('<title>just a moment') ||
    head.includes('attention required! | cloudflare') ||
    head.includes('cf-turnstile') ||
    head.includes('checking your browser') ||
    head.includes('id="challenge-running"')
  );
}

function buildCatalogEntry(
  slug: string,
  seriesUrl: string,
  rawTitles: string[]
): AniWorldCatalogEntry {
  const latinSet = new Set<string>();
  const unicodeSet = new Set<string>();
  const strippedSet = new Set<string>();

  const addTitle = (t: string) => {
    const clean = stripHtmlTags(t);
    if (!clean) return;
    const latin = normalizeLatinTitle(clean);
    if (latin) {
      latinSet.add(latin);
      const stripped = stripTitleNoise(latin);
      if (stripped.length >= 4) strippedSet.add(stripped);
    }
    const umlaut = normalizeLatinUmlautExpanded(clean);
    if (umlaut) {
      latinSet.add(umlaut);
      const stripped = stripTitleNoise(umlaut);
      if (stripped.length >= 4) strippedSet.add(stripped);
    }
    const uni = normalizeUnicodeTitle(clean);
    if (uni) {
      unicodeSet.add(uni);
    }
  };

  for (const t of rawTitles) {
    addTitle(t);
  }
  addTitle(slug.replace(/-/g, ' '));

  const primaryTitle = stripHtmlTags(rawTitles[0] || slug.replace(/-/g, ' '));
  return {
    slug,
    seriesUrl,
    primaryTitle,
    latinTitles: Array.from(latinSet),
    unicodeTitles: Array.from(unicodeSet),
    strippedTitles: Array.from(strippedSet),
  };
}

function parseAniWorldDirectoryHtml(html: string): AniWorldCatalogIndex | null {
  if (!html || isCloudflareChallengeHtml(html)) {
    return null;
  }

  const bySlug = new Map<string, AniWorldCatalogEntry>();
  const byLatin = new Map<string, AniWorldCatalogEntry[]>();
  const byUnicode = new Map<string, AniWorldCatalogEntry[]>();
  const byStripped = new Map<string, AniWorldCatalogEntry[]>();

  const anchorRx =
    /<a\b([^>]*href=(["'])(?:https?:\/\/aniworld\.to)?(\/anime\/(?:stream\/)?([a-z0-9][a-z0-9._-]*))\/?\2[^>]*)>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;
  while ((match = anchorRx.exec(html)) !== null) {
    const attrs = match[1] || '';
    const relPath = match[3] || '';
    const slug = (match[4] || '').toLowerCase();
    const innerText = stripHtmlTags(match[5] || '');

    if (!slug || slug === 'stream' || slug === 'animes' || slug === 'search') continue;
    if (bySlug.has(slug)) continue;

    const rawTitles: string[] = [];
    if (innerText) rawTitles.push(innerText);

    const altMatch = attrs.match(/data-alternative-title=(["'])([\s\S]*?)\1/i);
    if (altMatch?.[2]) {
      for (const part of decodeHtmlEntities(altMatch[2]).split(/[,;|]/)) {
        const trimmed = part.trim();
        if (trimmed) rawTitles.push(trimmed);
      }
    }

    const titleAttrMatch = attrs.match(/\btitle=(["'])([\s\S]*?)\1/i);
    if (titleAttrMatch?.[2]) {
      const cleanedTitleAttr = decodeHtmlEntities(titleAttrMatch[2])
        .replace(/\s+(?:stream|online)?\s*anschauen$/i, '')
        .replace(/\s+stream$/i, '')
        .trim();
      if (cleanedTitleAttr) rawTitles.push(cleanedTitleAttr);
    }

    if (rawTitles.length === 0) continue;

    const seriesUrl = `https://aniworld.to${relPath.replace(/\/+$/, '')}`;
    const entry = buildCatalogEntry(slug, seriesUrl, rawTitles);
    bySlug.set(slug, entry);

    for (const k of entry.latinTitles) {
      const list = byLatin.get(k);
      if (list) list.push(entry);
      else byLatin.set(k, [entry]);
    }
    for (const k of entry.unicodeTitles) {
      const list = byUnicode.get(k);
      if (list) list.push(entry);
      else byUnicode.set(k, [entry]);
    }
    for (const k of entry.strippedTitles) {
      const list = byStripped.get(k);
      if (list) list.push(entry);
      else byStripped.set(k, [entry]);
    }
  }

  const entries = Array.from(bySlug.values());
  // Sanity check: AniWorld's /animes directory lists thousands of entries; reject stub/challenge responses
  if (entries.length < 20) {
    return null;
  }

  return {
    entries,
    bySlug,
    byLatin,
    byUnicode,
    byStripped,
    loadedAt: Date.now(),
  };
}

async function getAniWorldCatalog(): Promise<AniWorldCatalogIndex | null> {
  const now = Date.now();
  if (aniWorldCatalogCache && now - aniWorldCatalogCache.loadedAt < ANIWORLD_CATALOG_TTL_MS) {
    return aniWorldCatalogCache;
  }
  if (
    !aniWorldCatalogCache &&
    aniWorldCatalogFailedAt > 0 &&
    now - aniWorldCatalogFailedAt < ANIWORLD_CATALOG_RETRY_COOLDOWN_MS
  ) {
    return null;
  }
  if (aniWorldCatalogInFlight) {
    return aniWorldCatalogInFlight;
  }

  aniWorldCatalogInFlight = (async () => {
    try {
      const streamSession = session.fromPartition(STREAMING_PARTITION);
      const res = await streamSession.fetch('https://aniworld.to/animes', {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        aniWorldCatalogFailedAt = Date.now();
        return null;
      }
      const html = await res.text();
      const parsed = parseAniWorldDirectoryHtml(html);
      if (parsed) {
        aniWorldCatalogCache = parsed;
        aniWorldCatalogFailedAt = 0;
        console.log(
          `[MediaDuck AniWorld] Cached ${parsed.entries.length} anime entries from /animes directory`
        );
        return parsed;
      }
      aniWorldCatalogFailedAt = Date.now();
      return null;
    } catch {
      aniWorldCatalogFailedAt = Date.now();
      return null;
    } finally {
      aniWorldCatalogInFlight = null;
    }
  })();

  return aniWorldCatalogInFlight;
}

function buildTargetKeys(titles: string[]) {
  const latinKeys = new Set<string>();
  const unicodeKeys = new Set<string>();
  const slugKeys = new Set<string>();
  const strippedKeys = new Set<string>();

  for (const raw of titles) {
    const clean = stripHtmlTags(raw);
    if (!clean) continue;

    const latin = normalizeLatinTitle(clean);
    if (latin) {
      latinKeys.add(latin);
      const stripped = stripTitleNoise(latin);
      if (stripped.length >= 4) strippedKeys.add(stripped);
    }

    const umlaut = normalizeLatinUmlautExpanded(clean);
    if (umlaut) {
      latinKeys.add(umlaut);
      const stripped = stripTitleNoise(umlaut);
      if (stripped.length >= 4) strippedKeys.add(stripped);
    }

    const uni = normalizeUnicodeTitle(clean);
    if (uni) {
      unicodeKeys.add(uni);
    }

    const slug = slugifyAniWorld(clean);
    if (slug && slug.length >= 2) {
      slugKeys.add(slug);
    }
  }

  return {
    latinKeys: Array.from(latinKeys),
    unicodeKeys: Array.from(unicodeKeys),
    slugKeys: Array.from(slugKeys),
    strippedKeys: Array.from(strippedKeys),
  };
}

function pickPreferredEntry(
  candidates: AniWorldCatalogEntry[],
  latinKeys: string[]
): AniWorldCatalogEntry {
  if (candidates.length === 1) return candidates[0];
  const latinSet = new Set(latinKeys);
  return [...candidates].sort((a, b) => {
    const aPrimaryExact = latinSet.has(normalizeLatinTitle(a.primaryTitle)) ? 1 : 0;
    const bPrimaryExact = latinSet.has(normalizeLatinTitle(b.primaryTitle)) ? 1 : 0;
    if (aPrimaryExact !== bPrimaryExact) return bPrimaryExact - aPrimaryExact;
    return a.slug.length - b.slug.length;
  })[0];
}

function matchAgainstCatalog(
  catalog: AniWorldCatalogIndex,
  titles: string[],
  mediaType: 'movie' | 'tv'
): AniWorldCatalogEntry | null {
  const { latinKeys, unicodeKeys, slugKeys, strippedKeys } = buildTargetKeys(titles);

  // 1. Strict exact normalized title match (required for standalone movies; top priority for TV)
  for (const key of latinKeys) {
    const hits = catalog.byLatin.get(key);
    if (hits && hits.length > 0) {
      return pickPreferredEntry(hits, latinKeys);
    }
  }

  for (const key of unicodeKeys) {
    const hits = catalog.byUnicode.get(key);
    if (hits && hits.length > 0) {
      return pickPreferredEntry(hits, latinKeys);
    }
  }

  for (const slug of slugKeys) {
    const hit = catalog.bySlug.get(slug);
    if (hit) return hit;
  }

  // Standalone movies must match an exact dedicated AniWorld entry — never fuzzy/stripped matches
  if (mediaType === 'movie') {
    return null;
  }

  // 2. For TV series only: allow exact match after stripping leading article (the/a/der/die/das) or trailing year/TV
  for (const key of strippedKeys) {
    const hits = catalog.byStripped.get(key);
    if (hits && hits.length > 0) {
      return pickPreferredEntry(hits, latinKeys);
    }
  }

  return null;
}

async function queryAniWorldAjaxSearch(
  titles: string[],
  mediaType: 'movie' | 'tv'
): Promise<AniWorldCheckResult> {
  const streamSession = session.fromPartition(STREAMING_PARTITION);
  const queries = Array.from(
    new Set(
      titles
        .map((t) => stripHtmlTags(t))
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 3);

  if (queries.length === 0) {
    return { available: false, verified: false };
  }

  const targetKeys = buildTargetKeys(titles);
  const latinSet = new Set(targetKeys.latinKeys);
  const unicodeSet = new Set(targetKeys.unicodeKeys);
  const slugSet = new Set(targetKeys.slugKeys);
  const strippedSet = new Set(targetKeys.strippedKeys);

  let anyCleanResponse = false;

  for (const keyword of queries) {
    try {
      const res = await streamSession.fetch('https://aniworld.to/ajax/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: 'https://aniworld.to',
          Referer: 'https://aniworld.to/search',
        },
        body: `keyword=${encodeURIComponent(keyword)}`,
        signal: AbortSignal.timeout(7000),
      });

      if (!res.ok) continue;
      const text = await res.text();
      if (!text || isCloudflareChallengeHtml(text)) continue;

      const parsed = JSON.parse(text) as unknown;
      if (!Array.isArray(parsed)) continue;
      anyCleanResponse = true;

      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rawLink = String((item as { link?: string }).link || '').trim();
        const rawTitle = String((item as { title?: string }).title || '').trim();
        // Strictly accept only series root links (/anime/stream/<slug> or /anime/<slug>), never episode links
        const linkMatch = rawLink.match(
          /^(?:https?:\/\/aniworld\.to)?(\/anime\/(?:stream\/)?([a-z0-9][a-z0-9._-]*))\/?$/i
        );
        if (!linkMatch) continue;

        const relPath = linkMatch[1];
        const slug = linkMatch[2].toLowerCase();
        const seriesUrl = `https://aniworld.to${relPath}`;
        const entry = buildCatalogEntry(slug, seriesUrl, rawTitle ? [rawTitle] : []);

        const isExactMatch =
          slugSet.has(entry.slug) ||
          entry.latinTitles.some((k) => latinSet.has(k)) ||
          entry.unicodeTitles.some((k) => unicodeSet.has(k));

        const isTvStrippedMatch =
          mediaType === 'tv' &&
          entry.strippedTitles.some((k) => strippedSet.has(k));

        if (isExactMatch || isTvStrippedMatch) {
          return {
            available: true,
            slug: entry.slug,
            seriesUrl: entry.seriesUrl,
            verified: true,
          };
        }
      }
    } catch {
      // try next query variant
    }
  }

  return { available: false, verified: anyCleanResponse };
}

export function isAnimeCandidate(params: {
  genreIds?: number[];
  genres?: string[];
  originalLanguage?: string;
  originCountries?: string[];
  productionCountries?: string[];
}): boolean {
  // Require BOTH TMDB genre 16 (Animation) AND Japanese origin (ja language OR JP country)
  const hasAnimationGenre =
    Boolean(params.genreIds?.includes(16)) ||
    Boolean(params.genres?.some((g) => /^anim/i.test(g.trim())));

  const isJapaneseLanguage = (params.originalLanguage ?? '').trim().toLowerCase() === 'ja';
  const hasJapanOrigin =
    Boolean(params.originCountries?.some((c) => c.trim().toUpperCase() === 'JP')) ||
    Boolean(params.productionCountries?.some((c) => c.trim().toUpperCase() === 'JP'));

  return hasAnimationGenre && (isJapaneseLanguage || hasJapanOrigin);
}

export async function checkAniWorldAvailability(params: {
  title: string;
  originalTitle?: string;
  englishTitle?: string;
  mediaType: 'movie' | 'tv';
  genreIds?: number[];
  genres?: string[];
  originalLanguage?: string;
  originCountries?: string[];
  productionCountries?: string[];
  cachedSeriesUrl?: string;
}): Promise<AniWorldCheckResult> {
  if (!isAnimeCandidate(params)) {
    return { available: false, verified: true };
  }

  const cachedSlug = extractAniWorldSlug(params.cachedSeriesUrl);
  if (cachedSlug && params.cachedSeriesUrl) {
    return {
      available: true,
      slug: cachedSlug,
      seriesUrl: params.cachedSeriesUrl.split('?')[0].split('#')[0].replace(/\/+$/, ''),
      verified: true,
    };
  }

  const candidateTitles = Array.from(
    new Set(
      [params.title, params.englishTitle, params.originalTitle]
        .filter((s): s is string => Boolean(s && s.trim()))
    )
  );

  // Primary: O(1) lookup against cached AniWorld /animes directory (1 request per 24h)
  const catalog = await getAniWorldCatalog();
  if (catalog) {
    const matched = matchAgainstCatalog(catalog, candidateTitles, params.mediaType);
    if (matched) {
      return {
        available: true,
        slug: matched.slug,
        seriesUrl: matched.seriesUrl,
        verified: true,
      };
    }
    return { available: false, verified: true };
  }

  // Fallback when /animes catalog could not be loaded: query AniWorld's /ajax/search endpoint
  return queryAniWorldAjaxSearch(candidateTitles, params.mediaType);
}

export async function resolveAniWorldUrl(params: {
  title: string;
  originalTitle?: string;
  mediaType: 'movie' | 'tv';
  seasonNumber?: number;
  episodeNumber?: number;
  cachedSeriesUrl?: string;
}): Promise<string> {
  const verifiedSlug = extractAniWorldSlug(params.cachedSeriesUrl);
  const baseSeriesUrl =
    verifiedSlug && params.cachedSeriesUrl
      ? params.cachedSeriesUrl.split('?')[0].split('#')[0].replace(/\/+$/, '')
      : '';

  if (!baseSeriesUrl) {
    // Try looking up from the in-memory /animes catalog if available before falling back to search
    const catalog = await getAniWorldCatalog();
    if (catalog) {
      const matched = matchAgainstCatalog(
        catalog,
        [params.title, params.originalTitle].filter((s): s is string => Boolean(s && s.trim())),
        params.mediaType
      );
      if (matched) {
        return buildAniWorldTargetUrl(
          matched.seriesUrl,
          params.mediaType,
          params.seasonNumber,
          params.episodeNumber
        );
      }
    }
    return 'https://aniworld.to/search';
  }

  return buildAniWorldTargetUrl(
    baseSeriesUrl,
    params.mediaType,
    params.seasonNumber,
    params.episodeNumber
  );
}

function buildAniWorldTargetUrl(
  baseSeriesUrl: string,
  mediaType: 'movie' | 'tv',
  seasonNumber?: number,
  episodeNumber?: number
): string {
  if (
    mediaType === 'tv' &&
    seasonNumber !== undefined &&
    episodeNumber !== undefined &&
    baseSeriesUrl.includes('/anime/stream/')
  ) {
    return seasonNumber === 0
      ? `${baseSeriesUrl}/filme/film-${episodeNumber}`
      : `${baseSeriesUrl}/staffel-${seasonNumber}/episode-${episodeNumber}`;
  }
  return baseSeriesUrl;
}
