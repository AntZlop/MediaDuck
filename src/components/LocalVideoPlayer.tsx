import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import JASSUB from 'jassub';
import {
  ArrowLeft,
  AudioLines,
  Check,
  ExternalLink,
  Loader2,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings2,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  EpisodeItem,
  LocalStreamSessionInfo,
  TvShowItem,
} from '../types/media';
import { extractErrorMessage, formatTimestamp, mediaDuckApi } from '../services/api';

export interface ActiveLocalPlayback {
  mediaType: 'movie' | 'episode';
  itemId: string;
  showId?: string;
  tmdbId?: number;
  title: string;
  subtitle?: string;
  filePath: string;
  posterPath?: string;
  posterUrl?: string;
  backdropPath?: string;
  startSeconds: number;
  durationSeconds: number;
  minimized: boolean;
  nextEpisode?: { show: TvShowItem; episode: EpisodeItem };
}

interface VttCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] || 0;
}

function parseWebVtt(vtt: string): VttCue[] {
  const cues: VttCue[] = [];
  const normalized = vtt.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;

    const timeLine = lines[arrowIdx];
    const [startRaw, endRest] = timeLine.split('-->');
    if (!startRaw || !endRest) continue;

    const endRaw = endRest.trim().split(/\s+/)[0];
    const start = parseVttTimestamp(startRaw);
    const end = parseVttTimestamp(endRaw);
    const textLines = lines.slice(arrowIdx + 1);
    if (textLines.length === 0) continue;

    const text = textLines
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\{\\[^}]+\}/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .trim();

    if (text && end >= start) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

type ActivePopover = 'audio' | 'subtitles' | 'settings' | null;

// Cache the JASSUB worker script as a same-origin Blob URL per stream server base+token so
// it works identically in Vite dev mode (http://) and packaged Electron (file:// / app.asar).
let cachedJassubWorkerKey: string | null = null;
let cachedJassubWorkerBlobUrl: string | null = null;

async function getJassubWorkerBlobUrl(baseUrl: string, token: string): Promise<string> {
  const key = `${baseUrl}|${token}`;
  if (cachedJassubWorkerKey === key && cachedJassubWorkerBlobUrl) {
    return cachedJassubWorkerBlobUrl;
  }
  const res = await fetch(`${baseUrl}/jassub/worker.js?token=${token}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch JASSUB worker (${res.status})`);
  }
  const code = await res.text();
  if (cachedJassubWorkerBlobUrl) {
    URL.revokeObjectURL(cachedJassubWorkerBlobUrl);
  }
  cachedJassubWorkerBlobUrl = URL.createObjectURL(
    new Blob([code], { type: 'text/javascript' })
  );
  cachedJassubWorkerKey = key;
  return cachedJassubWorkerBlobUrl;
}

interface LocalVideoPlayerProps {
  playback: ActiveLocalPlayback;
  onToggleMinimize: (minimized: boolean) => void;
  onClose: () => void;
  onPlayNextEpisode?: () => void;
  defaultAudioLanguage?: string;
  defaultSubtitleLanguage?: string;
  onOpenInExternalMpv: (currentSeconds: number) => void;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
  onPlaybackStateChange?: (event: {
    reason: 'play' | 'pause' | 'seek';
    paused: boolean;
    currentTime: number;
  }) => void;
}

export function LocalVideoPlayer({
  playback,
  defaultAudioLanguage = 'auto',
  defaultSubtitleLanguage = 'forced',
  onToggleMinimize,
  onClose,
  onPlayNextEpisode,
  onOpenInExternalMpv,
  onNotify,
  onPlaybackStateChange,
}: LocalVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(playback.startSeconds || 0);
  const durationRef = useRef<number>(playback.durationSeconds || 0);
  const sessionRef = useRef<LocalStreamSessionInfo | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const switchingRef = useRef<boolean>(false);
  const jassubRef = useRef<JASSUB | null>(null);
  const jassubTimeOffsetRef = useRef<number>(0);

  const [session, setSession] = useState<LocalStreamSessionInfo | null>(null);
  const [loadingStream, setLoadingStream] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(playback.startSeconds || 0);
  const [duration, setDuration] = useState(playback.durationSeconds || 0);
  const [seekOffset, setSeekOffset] = useState(playback.startSeconds || 0);
  const [streamNonce, setStreamNonce] = useState(0);
  const [forceTranscode, setForceTranscode] = useState(false);
  const [autoFallbackTried, setAutoFallbackTried] = useState(false);
  const [audioDelayMs, setAudioDelayMs] = useState(0);

  const [selectedAudioIdx, setSelectedAudioIdx] = useState(0);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<VttCue[]>([]);
  const [loadingSub, setLoadingSub] = useState(false);
  const [jassubFailed, setJassubFailed] = useState(false);

  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPip, setIsPip] = useState(false);

  const [controlsVisible, setControlsVisible] = useState(false);
  const [activePopover, setActivePopover] = useState<ActivePopover>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState<number>(0);
  const [draggingTime, setDraggingTime] = useState<number | null>(null);
  const [feedbackBadge, setFeedbackBadge] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const hudForceHiddenRef = useRef<boolean>(false);
  const draggingTimeRef = useRef<number | null>(null);
  draggingTimeRef.current = draggingTime;

  const supportsPip =
    typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  const selectedSubTrack = useMemo(() => {
    if (!session || !selectedSubId) return null;
    return session.subtitleTracks.find((t) => t.id === selectedSubId) ?? null;
  }, [session, selectedSubId]);

  const burnBitmapSubIndex =
    selectedSubTrack && selectedSubTrack.isBitmap ? selectedSubTrack.subIndex : null;

  const isDirectPlay = Boolean(
    session &&
      session.canDirectPlay &&
      selectedAudioIdx === 0 &&
      !forceTranscode &&
      audioDelayMs === 0 &&
      burnBitmapSubIndex === null
  );

  const useJassub = Boolean(session && selectedSubTrack?.isAss && !isPip && !jassubFailed);
  const effectiveJassubTimeOffset = isDirectPlay ? 0 : Math.max(0, Math.floor(seekOffset));
  jassubTimeOffsetRef.current = effectiveJassubTimeOffset;

  const showFeedback = useCallback((label: string) => {
    setFeedbackBadge(label);
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => setFeedbackBadge(null), 700);
  }, []);

  // Ensure UI timers are always cleared on unmount
  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, []);

  const persistProgress = useCallback(
    (immediate = false, posOverride?: number) => {
      const pos = posOverride ?? currentTimeRef.current;
      const dur = durationRef.current;
      if (dur <= 0 && pos <= 0) return;
      lastSavedAtRef.current = Date.now();
      void mediaDuckApi
        .updatePlaybackProgress({
          mediaType: playback.mediaType,
          itemId: playback.itemId,
          showId: playback.showId,
          positionSeconds: pos,
          durationSeconds: dur,
          immediate,
        })
        .catch(() => {});
    },
    [playback.itemId, playback.mediaType, playback.showId]
  );

  // Initialize FFmpeg / Direct stream session whenever target media file changes
  useEffect(() => {
    let cancelled = false;
    switchingRef.current = true;
    activeSessionIdRef.current = null;

    // Cleanly tear down previous <video> pipeline before switching streams
    const prevVideo = videoRef.current;
    if (prevVideo) {
      try {
        prevVideo.pause();
        prevVideo.removeAttribute('src');
        prevVideo.load();
      } catch {
        // ignore teardown errors
      }
    }

    setSession(null);
    setLoadingStream(true);
    setStreamError(null);
    setBuffering(true);
    setIsPlaying(false);
    setForceTranscode(false);
    setAutoFallbackTried(false);
    setAudioDelayMs(0);
    setSubtitleCues([]);
    setSelectedSubId(null);
    setJassubFailed(false);
    setActivePopover(null);
    setSeekOffset(playback.startSeconds || 0);
    setCurrentTime(playback.startSeconds || 0);
    currentTimeRef.current = playback.startSeconds || 0;
    durationRef.current = playback.durationSeconds || 0;
    setDuration(playback.durationSeconds || 0);

    // Close any lingering previous session before starting the new one
    if (sessionRef.current) {
      const oldSid = sessionRef.current.sessionId;
      sessionRef.current = null;
      void mediaDuckApi.closeLocalStream(oldSid).catch(() => {});
    }

    void mediaDuckApi
      .createLocalStream(playback.filePath)
      .then((info) => {
        if (cancelled) {
          void mediaDuckApi.closeLocalStream(info.sessionId);
          return;
        }
        sessionRef.current = info;
        activeSessionIdRef.current = info.sessionId;
        switchingRef.current = false;
        setSession(info);
        const totalDur = info.durationSeconds || playback.durationSeconds || 0;
        setDuration(totalDur);
        durationRef.current = totalDur;

        const matchLang = (trackLang: string | undefined, pref: string): boolean => {
          if (!trackLang) return false;
          const t = trackLang.toLowerCase();
          if (pref === 'deu') return t.startsWith('de') || t.includes('ger');
          if (pref === 'eng') return t.startsWith('en');
          if (pref === 'jpn') return t.startsWith('ja') || t.startsWith('jp');
          return t.startsWith(pref.toLowerCase());
        };

        const preferredAudioTrack =
          defaultAudioLanguage && defaultAudioLanguage !== 'auto'
            ? info.audioTracks.find((t) => matchLang(t.language, defaultAudioLanguage))
            : undefined;
        const defaultAudio =
          preferredAudioTrack?.audioIndex ??
          info.audioTracks.find((t) => t.isDefault)?.audioIndex ??
          info.audioTracks[0]?.audioIndex ??
          0;
        setSelectedAudioIdx(defaultAudio);

        let initialSubId: string | null = null;
        if (defaultSubtitleLanguage === 'off') {
          initialSubId = null;
        } else if (defaultSubtitleLanguage === 'forced') {
          const forcedSub = info.subtitleTracks.find((t) => t.isTextBased && t.isForced);
          initialSubId = forcedSub ? forcedSub.id : null;
        } else if (defaultSubtitleLanguage) {
          const langSub =
            info.subtitleTracks.find(
              (t) => t.isTextBased && matchLang(t.language, defaultSubtitleLanguage) && !t.isForced
            ) ??
            info.subtitleTracks.find(
              (t) => t.isTextBased && matchLang(t.language, defaultSubtitleLanguage)
            );
          initialSubId = langSub ? langSub.id : null;
        }
        setSelectedSubId(initialSubId);

        setSeekOffset(info.canDirectPlay && defaultAudio === 0 ? 0 : playback.startSeconds || 0);
        setStreamNonce((n) => n + 1);
        setLoadingStream(false);
      })
      .catch((err) => {
        if (cancelled) return;
        switchingRef.current = false;
        const msg = extractErrorMessage(err, 'Failed to start local video stream.');
        setStreamError(msg);
        setLoadingStream(false);
        setBuffering(false);
        onNotify('error', msg);
      });

    return () => {
      cancelled = true;
      switchingRef.current = true;
      activeSessionIdRef.current = null;
      persistProgress(true);
      if (
        document.pictureInPictureElement &&
        document.pictureInPictureElement === videoRef.current
      ) {
        void document.exitPictureInPicture().catch(() => {});
      }
      if (sessionRef.current) {
        const sid = sessionRef.current.sessionId;
        sessionRef.current = null;
        void mediaDuckApi.closeLocalStream(sid);
      }
    };
  }, [
    playback.filePath,
    playback.itemId,
    playback.startSeconds,
    playback.durationSeconds,
    onNotify,
    persistProgress,
  ]);

  // Compute active video source URL
  const videoSrc = useMemo(() => {
    if (!session) return '';
    if (isDirectPlay) {
      return `${session.baseUrl}/direct/${session.sessionId}?token=${session.token}`;
    }
    const params = new URLSearchParams({
      token: session.token,
      audio: String(selectedAudioIdx),
      start: String(Math.max(0, Math.floor(seekOffset))),
      forceTranscode: forceTranscode ? '1' : '0',
      audioDelayMs: String(audioDelayMs),
      n: String(streamNonce),
    });
    if (burnBitmapSubIndex !== null) {
      params.set('burnSub', String(burnBitmapSubIndex));
    }
    return `${session.baseUrl}/stream/${session.sessionId}?${params.toString()}`;
  }, [
    session,
    isDirectPlay,
    selectedAudioIdx,
    seekOffset,
    forceTranscode,
    audioDelayMs,
    streamNonce,
    burnBitmapSubIndex,
  ]);

  // Native <track> WebVTT URL (shifted to match remux seekOffset so Desktop PiP & native <track> stay synced)
  const nativeTrackUrl = useMemo(() => {
    if (!session || !selectedSubTrack || !selectedSubTrack.isTextBased) return '';
    const offset = isDirectPlay ? 0 : Math.max(0, Math.floor(seekOffset));
    const params = new URLSearchParams({
      token: session.token,
      start: String(offset),
    });
    return `${session.baseUrl}/subtitles/${session.sessionId}/${encodeURIComponent(
      selectedSubTrack.id
    )}.vtt?${params.toString()}`;
  }, [session, selectedSubTrack, isDirectPlay, seekOffset]);

  // Reset JASSUB failure state when switching subtitle tracks or sessions
  useEffect(() => {
    setJassubFailed(false);
  }, [session?.sessionId, selectedSubId]);

  // Mount JASSUB (libass WASM) for native .ass / .ssa subtitle rendering with embedded MKV fonts
  useEffect(() => {
    if (!useJassub || !session || !selectedSubTrack) {
      if (jassubRef.current) {
        const prev = jassubRef.current;
        jassubRef.current = null;
        void prev.destroy().catch(() => {});
      }
      return;
    }

    const videoEl = videoRef.current;
    if (!videoEl) return;

    let cancelled = false;
    let instance: JASSUB | null = null;
    setLoadingSub(true);
    setSubtitleCues([]);

    const assUrl = `${session.baseUrl}/subtitles/${session.sessionId}/${encodeURIComponent(
      selectedSubTrack.id
    )}.ass?token=${session.token}`;
    const fontsManifestUrl = `${session.baseUrl}/fonts/${session.sessionId}?token=${session.token}`;

    void (async () => {
      try {
        const [workerBlobUrl, assRes, fontsData] = await Promise.all([
          getJassubWorkerBlobUrl(session.baseUrl, session.token),
          fetch(assUrl),
          session.hasEmbeddedFonts
            ? fetch(fontsManifestUrl)
                .then((r) => (r.ok ? (r.json() as Promise<{ fonts?: string[] }>) : { fonts: [] }))
                .catch(() => ({ fonts: [] as string[] }))
            : Promise.resolve({ fonts: [] as string[] }),
        ]);

        if (!assRes.ok) {
          throw new Error(`ASS extraction failed (${assRes.status})`);
        }
        const subContent = await assRes.text();
        if (cancelled) return;

        const targetVideo = videoRef.current;
        if (!targetVideo || !subContent.trim()) {
          setLoadingSub(false);
          return;
        }

        const tokenParam = `token=${session.token}`;
        const defaultFontUrl = `${session.baseUrl}/jassub/default.woff2?${tokenParam}`;

        instance = new JASSUB({
          video: targetVideo,
          subContent,
          timeOffset: jassubTimeOffsetRef.current,
          workerUrl: workerBlobUrl,
          wasmUrl: `${session.baseUrl}/jassub/jassub-worker.wasm?${tokenParam}`,
          modernWasmUrl: `${session.baseUrl}/jassub/jassub-worker-modern.wasm?${tokenParam}`,
          wasmWorkerUrl: `${session.baseUrl}/jassub/jassub-worker.js?${tokenParam}`,
          modernWasmWorkerUrl: `${session.baseUrl}/jassub/jassub-worker-modern.js?${tokenParam}`,
          fonts: fontsData.fonts ?? [],
          availableFonts: {
            'liberation sans': defaultFontUrl,
          },
          defaultFont: 'liberation sans',
          queryFonts: 'local',
        });

        // Layer the JASSUB canvas above <video> and below interactive player controls (z-20)
        if (instance._canvas) {
          instance._canvas.style.zIndex = '10';
          instance._canvas.style.pointerEvents = 'none';
        }

        jassubRef.current = instance;
        await instance.ready;

        if (cancelled) {
          jassubRef.current = null;
          void instance.destroy().catch(() => {});
          return;
        }

        instance.timeOffset = jassubTimeOffsetRef.current;
        void instance.resize(true).catch(() => {});
        setLoadingSub(false);
      } catch (err) {
        if (cancelled) return;
        console.warn('[MediaDuck] JASSUB failed, falling back to WebVTT renderer:', err);
        if (instance) {
          void instance.destroy().catch(() => {});
          if (jassubRef.current === instance) jassubRef.current = null;
        }
        setLoadingSub(false);
        setJassubFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      const toDestroy = instance ?? jassubRef.current;
      if (jassubRef.current === toDestroy) {
        jassubRef.current = null;
      }
      if (toDestroy) {
        void toDestroy.destroy().catch(() => {});
      }
    };
  }, [useJassub, session, selectedSubTrack]);

  // Keep JASSUB's timeOffset synced with FFmpeg remux/transcode seekOffset
  useEffect(() => {
    const inst = jassubRef.current;
    if (!inst) return;
    inst.timeOffset = effectiveJassubTimeOffset;
  }, [effectiveJassubTimeOffset]);

  // Keep JASSUB canvas sized accurately across window resize, fullscreen, and mini-player transitions
  useEffect(() => {
    if (!useJassub) return;
    const triggerResize = () => {
      const inst = jassubRef.current;
      if (!inst) return;
      void inst.ready
        .then(() => inst.resize(true))
        .catch(() => {});
    };

    window.addEventListener('resize', triggerResize);
    document.addEventListener('fullscreenchange', triggerResize);
    const rafId = window.requestAnimationFrame(triggerResize);
    const settleTimer = window.setTimeout(triggerResize, 260);

    return () => {
      window.removeEventListener('resize', triggerResize);
      document.removeEventListener('fullscreenchange', triggerResize);
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
    };
  }, [useJassub, isFullscreen, playback.minimized]);

  // Load & parse full unshifted WebVTT cues for plain .srt/.vtt tracks (or if JASSUB falls back)
  useEffect(() => {
    if (!session || !selectedSubTrack || !selectedSubTrack.isTextBased || useJassub) {
      setSubtitleCues([]);
      if (!useJassub) setLoadingSub(false);
      return;
    }

    let cancelled = false;
    setLoadingSub(true);
    const url = `${session.baseUrl}/subtitles/${session.sessionId}/${encodeURIComponent(
      selectedSubTrack.id
    )}.vtt?token=${session.token}`;

    void fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error('Subtitle extraction failed');
        return res.text();
      })
      .then((text) => {
        if (cancelled) return;
        setSubtitleCues(parseWebVtt(text));
        setLoadingSub(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSubtitleCues([]);
        setLoadingSub(false);
        onNotify('error', 'Could not extract selected subtitle track.');
      });

    return () => {
      cancelled = true;
    };
  }, [session, selectedSubTrack, useJassub, onNotify]);

  // Keep native HTML5 <track> showing only in Desktop PiP (or non-ASS fallback if JS cues empty),
  // strictly hidden whenever JASSUB or the in-app WebVTT overlay renders
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !v.textTracks) return;
    const showNative = Boolean(
      selectedSubTrack?.isTextBased &&
        !useJassub &&
        (isPip || subtitleCues.length === 0)
    );
    for (let i = 0; i < v.textTracks.length; i++) {
      v.textTracks[i].mode = showNative ? 'showing' : 'hidden';
    }
  }, [nativeTrackUrl, selectedSubTrack, useJassub, isPip, subtitleCues.length]);

  // Active fallback WebVTT subtitle cue synced to actual timeline time
  const activeSubtitleText = useMemo(() => {
    if (!selectedSubTrack?.isTextBased || useJassub || subtitleCues.length === 0 || isPip) {
      return '';
    }
    const t = currentTime;
    const matched = subtitleCues.filter((c) => t >= c.start && t <= c.end);
    return matched.map((c) => c.text).join('\n');
  }, [selectedSubTrack, useJassub, subtitleCues, currentTime, isPip]);

  // Apply volume, muted, playbackRate to <video>
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted;
    v.playbackRate = playbackRate;
  }, [volume, muted, playbackRate]);

  // Listen for browser fullscreen & Picture-in-Picture events
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);

    const v = videoRef.current;
    const onEnterPip = () => setIsPip(true);
    const onLeavePip = () => setIsPip(false);
    v?.addEventListener('enterpictureinpicture', onEnterPip);
    v?.addEventListener('leavepictureinpicture', onLeavePip);

    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      v?.removeEventListener('enterpictureinpicture', onEnterPip);
      v?.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [session?.sessionId]);

  const hideControlsImmediately = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setControlsVisible(false);
  }, []);

  // Auto-hide controls after 1.5s of mouse inactivity while playing
  const bumpControls = useCallback(() => {
    hudForceHiddenRef.current = false;
    setControlsVisible(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!playback.minimized) {
      hideTimerRef.current = window.setTimeout(() => {
        if (
          !activePopover &&
          draggingTimeRef.current === null &&
          videoRef.current &&
          !videoRef.current.paused
        ) {
          setControlsVisible(false);
        }
      }, 1500);
    }
  }, [activePopover, playback.minimized]);

  const toggleHudVisibility = useCallback(() => {
    if (playback.minimized) return;
    if (controlsVisible) {
      hudForceHiddenRef.current = true;
      setActivePopover(null);
      hideControlsImmediately();
    } else {
      bumpControls();
    }
  }, [playback.minimized, controlsVisible, hideControlsImmediately, bumpControls]);

  useEffect(() => {
    if (activePopover) {
      hudForceHiddenRef.current = false;
      setControlsVisible(true);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      return;
    }
    if (!isPlaying) {
      if (!hudForceHiddenRef.current) {
        setControlsVisible(true);
      }
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    } else {
      // Immediately hide controls when playback starts (and clear any prior timer)
      hudForceHiddenRef.current = false;
      hideControlsImmediately();
    }
  }, [isPlaying, activePopover, hideControlsImmediately]);

  // Also hide controls immediately when the cursor exits the Electron window boundary
  useEffect(() => {
    if (playback.minimized) return;
    const handleDocumentMouseLeave = () => {
      if (!activePopover && draggingTimeRef.current === null) {
        hideControlsImmediately();
      }
    };
    document.documentElement.addEventListener('mouseleave', handleDocumentMouseLeave);
    return () => {
      document.documentElement.removeEventListener('mouseleave', handleDocumentMouseLeave);
    };
  }, [playback.minimized, activePopover, hideControlsImmediately]);

  const togglePlayPause = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      showFeedback('Play');
    } else {
      v.pause();
      persistProgress(true);
      showFeedback('Pause');
    }
  }, [persistProgress, showFeedback]);

  const seekTo = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(
        0,
        durationRef.current > 0 ? Math.min(targetSeconds, durationRef.current - 1) : targetSeconds
      );
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);

      const v = videoRef.current;
      if (isDirectPlay && v) {
        v.currentTime = clamped;
      } else {
        setBuffering(true);
        setSeekOffset(clamped);
        setStreamNonce((n) => n + 1);
      }
      persistProgress(false, clamped);
      onPlaybackStateChange?.({
        reason: 'seek',
        paused: Boolean(v?.paused),
        currentTime: clamped,
      });
    },
    [isDirectPlay, persistProgress, onPlaybackStateChange]
  );

  const skipBy = useCallback(
    (delta: number) => {
      const target = currentTimeRef.current + delta;
      seekTo(target);
      showFeedback(delta > 0 ? `+${delta}s` : `${delta}s`);
    },
    [seekTo, showFeedback]
  );

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (containerRef.current) {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // ignore fullscreen denial
    }
  }, []);

  const toggleDesktopPip = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !supportsPip) {
      onNotify('info', 'Picture-in-Picture is not supported in this window.');
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        showFeedback('PiP Off');
      } else {
        if (document.fullscreenElement) {
          await document.exitFullscreen().catch(() => {});
        }
        await v.requestPictureInPicture();
        showFeedback('Desktop PiP');
      }
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'Failed to activate Desktop Picture-in-Picture.'));
    }
  }, [supportsPip, onNotify, showFeedback]);

  const handleSelectAudio = useCallback(
    (audioIdx: number) => {
      if (audioIdx === selectedAudioIdx) {
        setActivePopover(null);
        return;
      }
      const resumeAt = currentTimeRef.current;
      setSelectedAudioIdx(audioIdx);
      setSeekOffset(resumeAt);
      setBuffering(true);
      setStreamNonce((n) => n + 1);
      setActivePopover(null);
      const track = session?.audioTracks.find((t) => t.audioIndex === audioIdx);
      if (track) showFeedback(`Audio: ${track.label}`);
    },
    [selectedAudioIdx, session, showFeedback]
  );

  const handleAdjustAudioDelay = useCallback(
    (nextMs: number) => {
      const clamped = Math.max(-500, Math.min(500, Math.round(nextMs / 50) * 50));
      if (clamped === audioDelayMs) return;
      const resumeAt = currentTimeRef.current;
      setAudioDelayMs(clamped);
      setSeekOffset(resumeAt);
      setBuffering(true);
      setStreamNonce((n) => n + 1);
      showFeedback(`Audio Sync: ${clamped > 0 ? `+${clamped}` : clamped}ms`);
    },
    [audioDelayMs, showFeedback]
  );

  const handleSelectSubtitle = useCallback(
    (trackId: string | null) => {
      const prevWasBitmap = Boolean(selectedSubTrack?.isBitmap);
      const nextTrack = trackId
        ? session?.subtitleTracks.find((t) => t.id === trackId) ?? null
        : null;
      const nextIsBitmap = Boolean(nextTrack?.isBitmap);

      setSelectedSubId(trackId);
      setActivePopover(null);

      // Bitmap Blu-ray PGS / VobSub subtitles require restarting FFmpeg stream with overlay burn-in
      if (prevWasBitmap || nextIsBitmap) {
        const resumeAt = currentTimeRef.current;
        setSeekOffset(resumeAt);
        setBuffering(true);
        setStreamNonce((n) => n + 1);
        if (nextTrack) {
          showFeedback(`Burn-in: ${nextTrack.label}`);
        } else {
          showFeedback('Subtitles Off');
        }
      } else {
        showFeedback(nextTrack ? `Sub: ${nextTrack.label}` : 'Subtitles Off');
      }
    },
    [selectedSubTrack, session, showFeedback]
  );

  const handleMinimize = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setActivePopover(null);
    onToggleMinimize(true);
  }, [onToggleMinimize]);

  const handleClose = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => {});
    }
    persistProgress(true);
    onClose();
  }, [onClose, persistProgress]);

  // Keyboard shortcuts when in Full Player mode
  useEffect(() => {
    if (playback.minimized) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const wasPaused = Boolean(videoRef.current?.paused);
        togglePlayPause();
        if (!wasPaused) {
          hudForceHiddenRef.current = false;
          setControlsVisible(true);
        }
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        toggleHudVisibility();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        void toggleDesktopPip();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setMuted((m) => {
          showFeedback(!m ? 'Muted' : 'Unmuted');
          return !m;
        });
        bumpControls();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        skipBy(-10);
        bumpControls();
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        skipBy(10);
        bumpControls();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => {
          const next = Math.min(1, Math.round((v + 0.1) * 10) / 10);
          showFeedback(`Vol ${Math.round(next * 100)}%`);
          return next;
        });
        bumpControls();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => {
          const next = Math.max(0, Math.round((v - 0.1) * 10) / 10);
          showFeedback(`Vol ${Math.round(next * 100)}%`);
          return next;
        });
        bumpControls();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (activePopover) {
          setActivePopover(null);
        } else if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          handleMinimize();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    playback.minimized,
    activePopover,
    togglePlayPause,
    toggleHudVisibility,
    toggleFullscreen,
    toggleDesktopPip,
    skipBy,
    bumpControls,
    showFeedback,
    handleMinimize,
  ]);

  // Video element event handlers
  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    if (isDirectPlay) {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        setDuration(v.duration);
        durationRef.current = v.duration;
      }
      if (playback.startSeconds > 5 && Math.abs(v.currentTime - playback.startSeconds) > 2) {
        v.currentTime = playback.startSeconds;
      }
    }
    v.volume = volume;
    v.muted = muted;
    v.playbackRate = playbackRate;
    if (jassubRef.current) {
      jassubRef.current.timeOffset = jassubTimeOffsetRef.current;
      void jassubRef.current.ready
        .then(() => jassubRef.current?.resize(true))
        .catch(() => {});
    }
    void v.play().catch(() => {});
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || draggingTime !== null) return;
    const actual = isDirectPlay ? v.currentTime : seekOffset + v.currentTime;
    currentTimeRef.current = actual;
    setCurrentTime(actual);

    const now = Date.now();
    if (now - lastSavedAtRef.current >= 5000) {
      persistProgress(false, actual);
    }
  };

  const handleVideoError = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    const errCode = el.error?.code;

    // Ignore aborted / stale error events fired when switching directly to another video/episode
    if (
      errCode === MediaError.MEDIA_ERR_ABORTED ||
      switchingRef.current ||
      !session ||
      !videoSrc ||
      activeSessionIdRef.current !== session.sessionId
    ) {
      return;
    }

    if (!forceTranscode && !autoFallbackTried && burnBitmapSubIndex === null) {
      setAutoFallbackTried(true);
      setForceTranscode(true);
      setSeekOffset(currentTimeRef.current);
      setStreamNonce((n) => n + 1);
      onNotify('info', 'Switching to H.264 live transcode for smooth playback...');
      return;
    }
    setBuffering(false);
    setStreamError(
      'Unable to decode this media stream inside Chromium. Try "Open in External MPV" from Settings.'
    );
  };

  const handleEnded = () => {
    setIsPlaying(false);
    persistProgress(true, durationRef.current || currentTimeRef.current);
  };

  // Interactive Scrubber helpers
  const calcScrubTime = (clientX: number): { time: number; pct: number } => {
    const rect = scrubberRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || duration <= 0) return { time: 0, pct: 0 };
    const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return { time: pct * duration, pct: pct * 100 };
  };

  const handleScrubberPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { time } = calcScrubTime(e.clientX);
    setDraggingTime(time);
  };

  const handleScrubberPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { time, pct } = calcScrubTime(e.clientX);
    setHoverTime(time);
    setHoverPct(pct);
    if (draggingTime !== null) {
      setDraggingTime(time);
    }
  };

  const handleScrubberPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime !== null) {
      const { time } = calcScrubTime(e.clientX);
      setDraggingTime(null);
      draggingTimeRef.current = null;
      seekTo(time);
      bumpControls();
    }
  };

  const displayTime = draggingTime ?? currentTime;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const remainingSeconds = Math.max(0, duration - displayTime);

  const isMinimized = playback.minimized;

  const streamModeBadge = session
    ? burnBitmapSubIndex !== null && selectedSubTrack
      ? `Burn-in · ${selectedSubTrack.formatLabel}`
      : isDirectPlay
      ? 'Direct Play'
      : forceTranscode || session.requiresVideoTranscode
      ? session.preferredVideoEncoder === 'nvenc'
        ? 'NVENC H.264'
        : 'H.264 Transcode'
      : `Remux · ${session.videoCodec.toUpperCase()}`
    : null;

  return (
    <motion.div
      ref={containerRef}
      layout
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      onMouseMove={bumpControls}
      onMouseLeave={() => {
        if (!activePopover && !isMinimized && draggingTimeRef.current === null) {
          hideControlsImmediately();
        }
      }}
      data-player-surface="true"
      data-hud-visible={!isMinimized && controlsVisible ? 'true' : 'false'}
      data-hud-hidden={!isMinimized && !controlsVisible ? 'true' : 'false'}
      className={
        isMinimized
          ? 'fixed bottom-5 right-5 z-50 w-[390px] max-w-[calc(100vw-2.5rem)] aspect-video rounded-2xl overflow-hidden bg-black border border-white/15 shadow-[0_24px_65px_-12px_rgba(0,0,0,0.95)] group select-none'
          : `fixed inset-0 z-50 bg-black flex items-center justify-center overflow-hidden select-none ${
              controlsVisible ? 'cursor-default' : 'cursor-none'
            }`
      }
    >
      {/* Core <video> element — keyed per stream session (NOT minimized) so switching videos gets a fresh pipeline while Mini-Player transitions stay seamless */}
      <video
        key={session ? `${playback.itemId}-${session.sessionId}` : `idle-${playback.itemId}`}
        ref={videoRef}
        src={videoSrc || undefined}
        crossOrigin="anonymous"
        playsInline
        preload="auto"
        onClick={() => {
          if (isMinimized) {
            onToggleMinimize(false);
            return;
          }
          if (activePopover) {
            setActivePopover(null);
          } else {
            togglePlayPause();
          }
        }}
        onDoubleClick={() => {
          if (!isMinimized) void toggleFullscreen();
        }}
        onLoadedMetadata={handleLoadedMetadata}
        onPlay={() => {
          setIsPlaying(true);
          setBuffering(false);
          if (!activePopover && !isMinimized) {
            hudForceHiddenRef.current = false;
            hideControlsImmediately();
          }
          onPlaybackStateChange?.({
            reason: 'play',
            paused: false,
            currentTime: currentTimeRef.current,
          });
        }}
        onPause={() => {
          setIsPlaying(false);
          onPlaybackStateChange?.({
            reason: 'pause',
            paused: true,
            currentTime: currentTimeRef.current,
          });
        }}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => setBuffering(false)}
        onPlaying={() => setBuffering(false)}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onError={handleVideoError}
        className="w-full h-full object-contain bg-black"
      >
        {nativeTrackUrl && selectedSubTrack?.isTextBased && (
          <track
            key={`${selectedSubTrack.id}-${isDirectPlay ? 0 : Math.floor(seekOffset)}`}
            kind="subtitles"
            label={selectedSubTrack.label}
            srcLang={selectedSubTrack.language || 'und'}
            src={nativeTrackUrl}
            default
          />
        )}
      </video>

      {/* Active Desktop PiP indicator placeholder inside MediaDuck */}
      {isPip && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/85 gap-2 text-center px-4">
          <PictureInPicture2 className="w-7 h-7 text-amber-400" />
          <p className="text-xs font-semibold text-zinc-200">Playing in Desktop Picture-in-Picture</p>
        </div>
      )}

      {/* Buffering / Loading Spinner */}
      {(loadingStream || buffering) && !streamError && !isPip && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/30">
          <Loader2
            className={`${
              isMinimized ? 'w-7 h-7' : 'w-11 h-11'
            } text-amber-400 animate-spin drop-shadow-[0_0_16px_rgba(251,191,36,0.65)]`}
          />
          {!isMinimized && (loadingStream || burnBitmapSubIndex !== null) && (
            <p className="mt-3 text-xs font-medium text-zinc-300 tracking-wide">
              {burnBitmapSubIndex !== null
                ? 'Rendering Blu-ray subtitle overlay...'
                : 'Preparing stream...'}
            </p>
          )}
        </div>
      )}

      {/* Stream Error Overlay */}
      {streamError && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 p-6 text-center">
          <p className="text-sm font-medium text-red-300 max-w-md">{streamError}</p>
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenInExternalMpv(currentTimeRef.current)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer hover:bg-amber-300 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open in External MPV
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer hover:bg-white/15"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Synced Fallback WebVTT Text Subtitles (for plain .srt/.vtt tracks) */}
      {activeSubtitleText && !streamError && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-6 transition-transform duration-200 ease-out will-change-transform ${
            isMinimized
              ? 'bottom-3 translate-y-0'
              : controlsVisible
              ? 'bottom-8 -translate-y-16'
              : 'bottom-8 translate-y-0'
          }`}
        >
          <div
            className={`max-w-5xl text-center whitespace-pre-line font-semibold text-white bg-transparent ${
              isMinimized
                ? 'px-2 py-0.5 text-xs leading-snug'
                : 'px-3 py-1 text-xl sm:text-3xl leading-snug tracking-tight'
            }`}
            style={{
              WebkitTextStroke: isMinimized
                ? '0.75px rgba(0,0,0,0.95)'
                : '1.75px rgba(0,0,0,0.95)',
              paintOrder: 'stroke fill',
              textShadow:
                '0 2px 4px rgba(0,0,0,0.95), 0 0 10px rgba(0,0,0,0.75), 1px 1px 0 rgba(0,0,0,0.95), -1px -1px 0 rgba(0,0,0,0.95), 1px -1px 0 rgba(0,0,0,0.95), -1px 1px 0 rgba(0,0,0,0.95)',
            }}
          >
            {activeSubtitleText}
          </div>
        </div>
      )}

      {/* Center Action Feedback Pill */}
      <AnimatePresence>
        {!isMinimized && feedbackBadge && (
          <motion.div
            key={feedbackBadge}
            initial={{ opacity: 0, scale: 0.88 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.05 }}
            transition={{ duration: 0.16 }}
            className="pointer-events-none absolute z-20 px-4 py-2 rounded-2xl bg-zinc-950/80 border border-white/15 backdrop-blur-md text-sm font-semibold text-amber-300 shadow-2xl"
          >
            {feedbackBadge}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================== FLOATING IN-APP MINI-PLAYER OVERLAY ==================== */}
      {isMinimized && (
        <>
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/75 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col justify-between p-3">
            {/* Mini Top Bar */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate drop-shadow">
                  {playback.title}
                </p>
                {playback.subtitle && (
                  <p className="text-[10px] text-zinc-300 truncate">{playback.subtitle}</p>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {supportsPip && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleDesktopPip();
                    }}
                    title="Pop out to Desktop Picture-in-Picture"
                    className={`p-1.5 rounded-lg border border-white/10 transition-colors cursor-pointer ${
                      isPip
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-zinc-950/80 hover:bg-amber-400 hover:text-zinc-950 text-zinc-100'
                    }`}
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleMinimize(false);
                  }}
                  title="Expand to full player"
                  className="p-1.5 rounded-lg bg-zinc-950/80 hover:bg-amber-400 hover:text-zinc-950 text-zinc-100 border border-white/10 transition-colors cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClose();
                  }}
                  title="Close player"
                  className="p-1.5 rounded-lg bg-zinc-950/80 hover:bg-red-500 text-zinc-100 border border-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Mini Center Play/Pause */}
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  skipBy(-10);
                }}
                className="p-2 rounded-full bg-zinc-950/75 text-zinc-200 hover:text-amber-300 border border-white/10 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlayPause();
                }}
                className="w-10 h-10 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 flex items-center justify-center shadow-lg cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4 fill-zinc-950" />
                ) : (
                  <Play className="w-4 h-4 fill-zinc-950 translate-x-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  skipBy(10);
                }}
                className="p-2 rounded-full bg-zinc-950/75 text-zinc-200 hover:text-amber-300 border border-white/10 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Mini Timestamp */}
            <div className="flex items-center justify-between text-[10px] font-mono text-zinc-300">
              <span>{formatTimestamp(displayTime)}</span>
              <span>{duration > 0 ? `-${formatTimestamp(remainingSeconds)}` : ''}</span>
            </div>
          </div>

          {/* Always-visible slim bottom progress strip */}
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
            <div
              className="h-full bg-amber-400 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </>
      )}

      {/* ==================== FULL CINE-STYLE OVERLAY CONTROLS ==================== */}
      {!isMinimized && (
        <>
          {/* Top Auto-Hiding Minimalist Gradient Bar */}
          <div
            className={`absolute top-0 inset-x-0 z-20 px-5 sm:px-7 py-3.5 bg-gradient-to-b from-black/55 via-black/20 to-transparent transition-opacity duration-200 ${
              controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={handleMinimize}
                  title="Back to Library (continues in In-App Mini-Player)"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/30 hover:bg-black/55 border border-white/10 hover:border-amber-400/40 text-xs font-semibold text-zinc-100 hover:text-amber-300 backdrop-blur-sm transition-all cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <div className="min-w-0 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                  <h2 className="text-sm sm:text-base font-semibold text-white truncate">
                    {playback.title}
                  </h2>
                  {playback.subtitle && (
                    <p className="text-xs text-zinc-300/90 truncate">{playback.subtitle}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {streamModeBadge && (
                  <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-lg bg-black/30 border border-white/10 text-[10px] font-semibold uppercase tracking-wider text-zinc-300 backdrop-blur-sm">
                    {streamModeBadge}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  title="Stop & Close Player"
                  className="p-2 rounded-xl bg-black/30 hover:bg-red-500/25 border border-white/10 hover:border-red-400/40 text-zinc-200 hover:text-red-300 backdrop-blur-sm transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Bottom Minimalist Semi-Transparent Gradient Controls */}
          <div
            className={`absolute bottom-0 inset-x-0 z-20 px-5 sm:px-8 pb-3.5 pt-8 bg-gradient-to-t from-black/68 via-black/28 to-transparent transition-opacity duration-200 ${
              controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="max-w-6xl mx-auto">
              {/* Timeline Scrubber */}
              <div className="relative mb-1.5">
                {hoverTime !== null && duration > 0 && (
                  <div
                    className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/80 border border-white/15 text-[11px] font-mono text-amber-300 shadow-lg backdrop-blur-sm"
                    style={{ left: `${Math.min(96, Math.max(4, hoverPct))}%` }}
                  >
                    {formatTimestamp(hoverTime)}
                  </div>
                )}

                <div
                  ref={scrubberRef}
                  onPointerDown={handleScrubberPointerDown}
                  onPointerMove={handleScrubberPointerMove}
                  onPointerUp={handleScrubberPointerUp}
                  onPointerLeave={() => setHoverTime(null)}
                  className="group/scrub relative h-4 flex items-center cursor-pointer touch-none"
                >
                  <div className="w-full h-1 group-hover/scrub:h-1.5 rounded-full bg-white/25 overflow-hidden transition-all">
                    <div
                      className="h-full bg-gradient-to-r from-amber-400 to-amber-300 rounded-full"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.9)] scale-0 group-hover/scrub:scale-100 transition-transform"
                    style={{ left: `${progressPct}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-200/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
                  <span>{formatTimestamp(displayTime)}</span>
                  <span>
                    {duration > 0
                      ? `-${formatTimestamp(remainingSeconds)} / ${formatTimestamp(duration)}`
                      : '--:--'}
                  </span>
                </div>
              </div>

              {/* Control Buttons Row */}
              <div className="flex items-center justify-between gap-3 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                {/* Left Transport + Volume */}
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                    className="w-9 h-9 rounded-xl bg-amber-400/95 hover:bg-amber-300 text-zinc-950 flex items-center justify-center shadow-[0_4px_14px_-4px_rgba(251,191,36,0.75)] transition-colors cursor-pointer"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-zinc-950" />
                    ) : (
                      <Play className="w-4 h-4 fill-zinc-950 translate-x-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => skipBy(-10)}
                    title="Back 10s (Left Arrow)"
                    className="p-2 rounded-xl text-zinc-100/90 hover:text-white hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => skipBy(10)}
                    title="Forward 10s (Right Arrow)"
                    className="p-2 rounded-xl text-zinc-100/90 hover:text-white hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>

                  {/* Volume */}
                  <div className="flex items-center gap-1.5 ml-1 group/vol">
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      title={muted ? 'Unmute (M)' : 'Mute (M)'}
                      className="p-2 rounded-xl text-zinc-100/90 hover:text-white hover:bg-white/[0.12] transition-colors cursor-pointer"
                    >
                      {muted || volume === 0 ? (
                        <VolumeX className="w-4 h-4 text-zinc-300" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setVolume(val);
                        setMuted(val === 0);
                      }}
                      aria-label="Volume"
                      className="w-20 sm:w-24 accent-amber-400 cursor-pointer h-1"
                    />
                  </div>
                </div>

                {/* Right Track Popovers + Next + In-App Mini + Desktop PiP + Fullscreen */}
                <div className="relative flex items-center gap-1 sm:gap-1.5">
                  {playback.nextEpisode && onPlayNextEpisode && (
                    <button
                      type="button"
                      onClick={onPlayNextEpisode}
                      title={`Next: S${String(playback.nextEpisode.episode.seasonNumber).padStart(
                        2,
                        '0'
                      )}E${String(playback.nextEpisode.episode.episodeNumber).padStart(2, '0')}`}
                      className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-amber-400/15 text-xs font-semibold text-zinc-200 hover:text-amber-300 border border-white/10 transition-colors cursor-pointer mr-1"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      Next Ep
                    </button>
                  )}

                  {/* Audio Track Menu Button */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setActivePopover((p) => (p === 'audio' ? null : 'audio'))
                      }
                      title="Audio Tracks"
                      className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
                        activePopover === 'audio'
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'text-zinc-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      <AudioLines className="w-4 h-4" />
                    </button>

                    <AnimatePresence>
                      {activePopover === 'audio' && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.96 }}
                          transition={{ duration: 0.14 }}
                          className="absolute bottom-13 right-0 w-80 max-h-72 overflow-y-auto rounded-2xl bg-[#101218]/96 border border-white/12 backdrop-blur-2xl p-2 shadow-2xl z-30"
                        >
                          <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                            Audio Tracks
                          </p>
                          {session && session.audioTracks.length > 0 ? (
                            session.audioTracks.map((track) => {
                              const active = track.audioIndex === selectedAudioIdx;
                              return (
                                <button
                                  key={track.streamIndex}
                                  type="button"
                                  onClick={() => handleSelectAudio(track.audioIndex)}
                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-amber-400/15 text-amber-300 font-semibold'
                                      : 'text-zinc-200 hover:bg-white/[0.07]'
                                  }`}
                                >
                                  <span className="truncate">{track.label}</span>
                                  {active && <Check className="w-3.5 h-3.5 shrink-0 text-amber-400" />}
                                </button>
                              );
                            })
                          ) : (
                            <p className="px-2.5 py-2 text-xs text-zinc-500">
                              Default audio track
                            </p>
                          )}

                          {/* Manual Audio Sync Offset (-500ms to +500ms) */}
                          <div className="mt-2 pt-2 border-t border-white/10 px-2 pb-1">
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                                Audio Sync
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAdjustAudioDelay(0)}
                                disabled={audioDelayMs === 0}
                                className="text-[10px] font-mono text-amber-400 hover:text-amber-300 disabled:text-zinc-600 cursor-pointer disabled:cursor-default"
                              >
                                {audioDelayMs === 0
                                  ? '0ms'
                                  : `${audioDelayMs > 0 ? `+${audioDelayMs}` : audioDelayMs}ms · Reset`}
                              </button>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleAdjustAudioDelay(audioDelayMs - 50)}
                                disabled={audioDelayMs <= -500}
                                className="flex-1 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 disabled:opacity-40 cursor-pointer"
                              >
                                -50ms
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdjustAudioDelay(0)}
                                className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-[11px] font-mono text-zinc-300 cursor-pointer"
                              >
                                0ms
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdjustAudioDelay(audioDelayMs + 50)}
                                disabled={audioDelayMs >= 500}
                                className="flex-1 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 disabled:opacity-40 cursor-pointer"
                              >
                                +50ms
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Subtitle Track Menu Button */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setActivePopover((p) => (p === 'subtitles' ? null : 'subtitles'))
                      }
                      title="Subtitles"
                      className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
                        activePopover === 'subtitles' || selectedSubId
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'text-zinc-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      {loadingSub ? (
                        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                      ) : (
                        <Subtitles className="w-4 h-4" />
                      )}
                    </button>

                    <AnimatePresence>
                      {activePopover === 'subtitles' && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.96 }}
                          transition={{ duration: 0.14 }}
                          className="absolute bottom-13 right-0 w-80 max-h-72 overflow-y-auto rounded-2xl bg-[#101218]/96 border border-white/12 backdrop-blur-2xl p-2 shadow-2xl z-30"
                        >
                          <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                            Subtitles
                          </p>
                          <button
                            type="button"
                            onClick={() => handleSelectSubtitle(null)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                              selectedSubId === null
                                ? 'bg-amber-400/15 text-amber-300 font-semibold'
                                : 'text-zinc-200 hover:bg-white/[0.07]'
                            }`}
                          >
                            <span>Off</span>
                            {selectedSubId === null && (
                              <Check className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                            )}
                          </button>

                          {(session?.subtitleTracks ?? []).map((track) => {
                            const active = selectedSubId === track.id;
                            const supported = track.isTextBased || track.isBitmap;
                            return (
                              <button
                                key={track.id}
                                type="button"
                                disabled={!supported}
                                onClick={() => handleSelectSubtitle(track.id)}
                                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left text-xs transition-colors ${
                                  !supported
                                    ? 'text-zinc-600 cursor-not-allowed'
                                    : active
                                    ? 'bg-amber-400/15 text-amber-300 font-semibold cursor-pointer'
                                    : 'text-zinc-200 hover:bg-white/[0.07] cursor-pointer'
                                }`}
                              >
                                <span className="truncate">{track.label}</span>
                                <span className="flex items-center gap-1.5 shrink-0">
                                  {track.isBitmap && (
                                    <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-white/10 text-zinc-400">
                                      Burn-in
                                    </span>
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

                  {/* Settings Popover (Speed, Transcode Toggle, External MPV Fallback) */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setActivePopover((p) => (p === 'settings' ? null : 'settings'))
                      }
                      title="Player Settings"
                      className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
                        activePopover === 'settings'
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'text-zinc-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      <Settings2 className="w-4 h-4" />
                    </button>

                    <AnimatePresence>
                      {activePopover === 'settings' && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.96 }}
                          transition={{ duration: 0.14 }}
                          className="absolute bottom-13 right-0 w-64 rounded-2xl bg-[#101218]/96 border border-white/12 backdrop-blur-2xl p-2.5 shadow-2xl z-30 space-y-2"
                        >
                          <div>
                            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                              Playback Speed
                            </p>
                            <div className="grid grid-cols-5 gap-1 px-1">
                              {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                                <button
                                  key={rate}
                                  type="button"
                                  onClick={() => setPlaybackRate(rate)}
                                  className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                    playbackRate === rate
                                      ? 'bg-amber-400 text-zinc-950'
                                      : 'bg-white/[0.05] text-zinc-300 hover:bg-white/10'
                                  }`}
                                >
                                  {rate}x
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="border-t border-white/10 pt-2 space-y-1">
                            <button
                              type="button"
                              onClick={() => {
                                const next = !forceTranscode;
                                setForceTranscode(next);
                                setSeekOffset(currentTimeRef.current);
                                setBuffering(true);
                                setStreamNonce((n) => n + 1);
                                setActivePopover(null);
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-zinc-200 hover:bg-white/[0.07] transition-colors cursor-pointer"
                            >
                              <span>Force H.264 Transcode</span>
                              <span
                                className={`text-[10px] font-bold uppercase ${
                                  forceTranscode ? 'text-amber-400' : 'text-zinc-500'
                                }`}
                              >
                                {forceTranscode ? 'ON' : 'AUTO'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setActivePopover(null);
                                persistProgress(true, currentTimeRef.current);
                                onOpenInExternalMpv(currentTimeRef.current);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs text-zinc-300 hover:text-amber-300 hover:bg-amber-400/10 transition-colors cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                              <span>Open in External MPV</span>
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* In-App Floating Mini-Player */}
                  <button
                    type="button"
                    onClick={handleMinimize}
                    title="In-App Mini-Player"
                    className="p-2.5 rounded-xl text-zinc-300 hover:text-amber-300 hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <Minimize2 className="w-4 h-4" />
                  </button>

                  {/* System-Wide Desktop Picture-in-Picture */}
                  {supportsPip && (
                    <button
                      type="button"
                      onClick={() => void toggleDesktopPip()}
                      title={
                        isPip
                          ? 'Exit Desktop Picture-in-Picture (P)'
                          : 'Desktop Picture-in-Picture — Floats over all apps (P)'
                      }
                      className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
                        isPip
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'text-zinc-300 hover:text-amber-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      <PictureInPicture2 className="w-4 h-4" />
                    </button>
                  )}

                  {/* Fullscreen Toggle */}
                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                    className="p-2.5 rounded-xl text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    {isFullscreen ? (
                      <Minimize className="w-4 h-4" />
                    ) : (
                      <Maximize className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </motion.div>
  );
}
