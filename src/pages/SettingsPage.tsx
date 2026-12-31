import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  FolderPlus,
  Gamepad2,
  Github,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Languages,
  LayoutGrid,
  Link2,
  Loader2,
  MonitorPlay,
  Palette,
  RefreshCw,
  RotateCw,
  Save,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Tv,
  Unlink,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  AppThemeId,
  AppUpdateInfo,
  DiscordRpcStatus,
  MediaType,
  ScanProgressEvent,
  SystemCapabilities,
  UiDensity,
  UpdateDownloadProgress,
} from '../types/media';
import { extractErrorMessage, formatFileSize, mediaDuckApi } from '../services/api';
import { DuckLogo } from '../components/DuckLogo';

type SettingsTabId = 'appearance' | 'library' | 'streaming' | 'integrations' | 'about';

interface SettingsPageProps {
  settings: AppSettings;
  lastScanAt?: number;
  scanProgress: ScanProgressEvent;
  appVersion: string;
  updateStage:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'up-to-date'
    | 'dev-mode'
    | 'error';
  updateInfo: AppUpdateInfo | null;
  downloadProgress: UpdateDownloadProgress | null;
  updateError: string | null;
  onCheckForUpdates: () => Promise<void>;
  onDownloadUpdate: () => Promise<void>;
  onInstallUpdate: () => void;
  onOpenWhatsNew: () => Promise<void>;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onAddFolder: (folderPath: string, type: MediaType) => Promise<void>;
  onRemoveFolder: (folderId: string) => Promise<void>;
  onScanLibrary: (forceRefresh?: boolean) => Promise<void>;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
}

interface ThemeDescriptor {
  id: AppThemeId;
  name: string;
  badge: string;
  description: string;
  preview: {
    bg: string;
    sidebar: string;
    card: string;
    border: string;
    accent: string;
    accent2: string;
    accentFg: string;
    text: string;
    shadow?: string;
    scanlines?: boolean;
    sketch?: boolean;
  };
}

const THEMES: ThemeDescriptor[] = [
  {
    id: 'cinema-gold',
    name: 'Cinema Gold',
    badge: 'Default',
    description: 'Dark cinema glassmorphism, warm gold highlights, and smooth poster lifts.',
    preview: {
      bg: '#09090b',
      sidebar: '#0b0c10',
      card: '#14161d',
      border: 'rgba(255,255,255,0.12)',
      accent: '#fbbf24',
      accent2: '#f97316',
      accentFg: '#09090b',
      text: '#f4f4f5',
    },
  },
  {
    id: 'light',
    name: 'Cinema Light',
    badge: 'Light Mode',
    description: 'Crisp warm alabaster surfaces, pure white cards, dark charcoal ink, and refined amber.',
    preview: {
      bg: '#f6f5f1',
      sidebar: '#eeece5',
      card: '#ffffff',
      border: 'rgba(24,24,27,0.12)',
      accent: '#d97706',
      accent2: '#b45309',
      accentFg: '#ffffff',
      text: '#18181b',
      shadow: '0 4px 12px rgba(0,0,0,0.06)',
    },
  },
  {
    id: 'sketchbook',
    name: 'Hand-Drawn Sketch',
    badge: 'Chalkboard',
    description: 'Dark charcoal sketchbook with wobbly chalk outlines, cross-hatched shadows, and playful springs.',
    preview: {
      bg: '#15161a',
      sidebar: '#111216',
      card: '#1d1f26',
      border: '#ebe6dc',
      accent: '#f4d35e',
      accent2: '#ff6b6b',
      accentFg: '#15161a',
      text: '#ebe6dc',
      sketch: true,
    },
  },
  {
    id: 'oled',
    name: 'OLED Midnight',
    badge: 'Pure Black',
    description: 'True #000000 canvas, hairline borders, ice-blue silver accents, and minimal motion.',
    preview: {
      bg: '#000000',
      sidebar: '#000000',
      card: '#08090c',
      border: 'rgba(226,232,240,0.14)',
      accent: '#93c5fd',
      accent2: '#bae6fd',
      accentFg: '#020617',
      text: '#f8fafc',
    },
  },
  {
    id: 'retro',
    name: 'Retro 90s Anime / VHS',
    badge: 'VHS',
    description: 'Midnight-indigo surfaces, neon cyan & magenta glow, and subtle CRT scanlines.',
    preview: {
      bg: '#080716',
      sidebar: '#0c0a20',
      card: '#161138',
      border: 'rgba(34,211,238,0.4)',
      accent: '#22d3ee',
      accent2: '#f43f9e',
      accentFg: '#080716',
      text: '#eef2ff',
      scanlines: true,
    },
  },
];

const REGIONS = [
  { code: 'DE', label: 'Germany (DE)' },
  { code: 'AT', label: 'Austria (AT)' },
  { code: 'CH', label: 'Switzerland (CH)' },
  { code: 'US', label: 'United States (US)' },
  { code: 'GB', label: 'United Kingdom (GB)' },
  { code: 'FR', label: 'France (FR)' },
  { code: 'JP', label: 'Japan (JP)' },
];

const NAV_CATEGORIES: Array<{
  id: SettingsTabId;
  label: string;
  subtitle: string;
  icon: typeof Palette;
}> = [
  {
    id: 'appearance',
    label: 'Appearance & Themes',
    subtitle: 'Visual style & motion',
    icon: Palette,
  },
  {
    id: 'library',
    label: 'Library & Playback',
    subtitle: 'Folders, audio & MPV',
    icon: HardDrive,
  },
  {
    id: 'streaming',
    label: 'Streaming & Providers',
    subtitle: 'TMDB, region & shield',
    icon: Globe,
  },
  {
    id: 'integrations',
    label: 'Integrations',
    subtitle: 'Discord & AniList sync',
    icon: Link2,
  },
  {
    id: 'about',
    label: 'About',
    subtitle: 'Version & attribution',
    icon: Info,
  },
];

export function SettingsPage({
  settings,
  lastScanAt,
  scanProgress,
  appVersion,
  updateStage,
  updateInfo,
  downloadProgress,
  updateError,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onOpenWhatsNew,
  onSaveSettings,
  onAddFolder,
  onRemoveFolder,
  onScanLibrary,
  onNotify,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('appearance');
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showAniListToken, setShowAniListToken] = useState(false);
  const [verifyingAniList, setVerifyingAniList] = useState(false);
  const [discordStatus, setDiscordStatus] = useState<DiscordRpcStatus | null>(null);
  const [checkingDiscord, setCheckingDiscord] = useState(false);
  const [mpvExpanded, setMpvExpanded] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [manualType, setManualType] = useState<MediaType>('movie');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearingStreaming, setClearingStreaming] = useState(false);
  const [loadingWhatsNew, setLoadingWhatsNew] = useState(false);

  const displayVersion = appVersion || capabilities?.appVersion || '1.0.1';

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    void mediaDuckApi.getCapabilities().then(setCapabilities).catch(() => {});
  }, [settings.mpv.executablePath]);

  const refreshDiscordStatus = async () => {
    setCheckingDiscord(true);
    try {
      const st = await mediaDuckApi.getDiscordStatus();
      setDiscordStatus(st);
    } catch {
      // ignore
    } finally {
      setCheckingDiscord(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'integrations') {
      void refreshDiscordStatus();
    }
  }, [activeTab, settings.discordRpcEnabled, settings.discordClientId]);

  const hasUnsavedChanges = useMemo(() => {
    return JSON.stringify(draft) !== JSON.stringify(settings);
  }, [draft, settings]);

  // Apply & persist instant preferences immediately (themes, motion, density, adblocker)
  const applyInstantSetting = async (patch: Partial<AppSettings>, toastMsg?: string) => {
    const next: AppSettings = { ...draft, ...patch };
    setDraft(next);
    try {
      await onSaveSettings(next);
      if (toastMsg) onNotify('success', toastMsg);
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'Failed to update setting.'));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveSettings(draft);
      onNotify('success', 'Settings saved.');
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'Failed to save settings.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePickFolder = async (type: MediaType) => {
    setFolderError(null);
    try {
      const picked = await mediaDuckApi.pickFolder();
      if (picked) {
        await onAddFolder(picked, type);
        onNotify('success', `Added ${type === 'movie' ? 'Movies' : 'TV Shows'} folder: ${picked}`);
      }
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to pick or add folder.');
      setFolderError(msg);
      onNotify('error', msg);
    }
  };

  const handleManualAdd = async () => {
    const trimmed = manualPath.trim();
    if (!trimmed) {
      setFolderError('Enter a directory path first (e.g. ~/Videos/Movies).');
      return;
    }
    setFolderError(null);
    try {
      await onAddFolder(trimmed, manualType);
      setManualPath('');
      onNotify('success', `Added ${manualType === 'movie' ? 'Movies' : 'TV Shows'} folder.`);
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to add folder path.');
      setFolderError(msg);
      onNotify('error', msg);
    }
  };

  const handleRemove = async (folderId: string) => {
    setFolderError(null);
    try {
      await onRemoveFolder(folderId);
      onNotify('info', 'Folder removed from library.');
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to remove folder.');
      setFolderError(msg);
      onNotify('error', msg);
    }
  };

  const handleClearImageCache = async () => {
    try {
      const { clearedBytes } = await mediaDuckApi.clearImageCache();
      onNotify(
        'info',
        `Cleared local image cache (${formatFileSize(clearedBytes) ?? '0 MB'}). Run a scan to re-download artwork.`
      );
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'Failed to clear image cache.'));
    }
  };

  const handleClearStreamingData = async () => {
    setClearingStreaming(true);
    try {
      await mediaDuckApi.clearStreamingData();
      onNotify(
        'success',
        'Cleared streaming cookies, browser cache, and cached provider links.'
      );
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'Failed to clear streaming data.'));
    } finally {
      setClearingStreaming(false);
    }
  };

  const handleVerifyAniList = async () => {
    const token = draft.anilistToken.trim();
    if (!token) {
      onNotify('error', 'Paste your AniList personal access token first.');
      return;
    }
    setVerifyingAniList(true);
    try {
      const res = await mediaDuckApi.verifyAniListToken(token);
      if (res.ok && res.username) {
        await applyInstantSetting(
          {
            anilistToken: token,
            anilistUsername: res.username,
            anilistAutoSync: true,
          },
          `Connected AniList account: ${res.username}`
        );
      } else {
        onNotify('error', res.error || 'Could not verify AniList token.');
      }
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'AniList verification failed.'));
    } finally {
      setVerifyingAniList(false);
    }
  };

  const handleDisconnectAniList = async () => {
    await applyInstantSetting(
      {
        anilistToken: '',
        anilistUsername: undefined,
        anilistAutoSync: false,
      },
      'Disconnected AniList account.'
    );
  };

  const previewFlags = [
    draft.mpv.executablePath.trim() || 'mpv',
    '--input-ipc-server=/tmp/mediaduck-mpv.sock',
    draft.mpv.fullscreen ? '--fs' : '',
    draft.mpv.highQuality ? '--profile=high-quality' : '',
    draft.mpv.hwdec ? '--hwdec=auto-safe' : '',
    draft.mpv.waylandHdr
      ? '--vo=gpu-next --target-colorspace-hint --gpu-context=waylandvk'
      : '',
    '--start=<resume_sec>',
    draft.mpv.customFlags.trim(),
    '"<video_file>"',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      className="max-w-6xl mx-auto pb-16 space-y-6"
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Settings</h1>
          <p className="text-xs text-zinc-500 mt-1">
            Customize themes, local media playback, and streaming providers
          </p>
        </div>

        <div className="flex items-center gap-3">
          {hasUnsavedChanges && (
            <span className="text-xs font-medium text-amber-400">Unsaved changes</span>
          )}
          <button
            type="button"
            disabled={saving || !hasUnsavedChanges}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_24px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer disabled:opacity-45 disabled:cursor-default"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Two-Column Tabbed Layout */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Sub-Navigation */}
        <nav
          aria-label="Settings categories"
          className="w-full lg:w-60 shrink-0 rounded-3xl glass-panel p-2.5 flex flex-row lg:flex-col gap-1.5 overflow-x-auto no-scrollbar lg:sticky lg:top-22"
        >
          {NAV_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeTab === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveTab(cat.id)}
                className={`relative flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-colors cursor-pointer shrink-0 lg:shrink ${
                  isActive
                    ? 'text-amber-300'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="settingsActiveTab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="md-sketch-badge absolute inset-0 rounded-2xl bg-amber-400/12 border border-amber-400/30"
                  />
                )}
                <span
                  className={`relative z-10 w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    isActive
                      ? 'bg-amber-400/20 text-amber-400'
                      : 'bg-white/[0.05] text-zinc-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </span>
                <span className="relative z-10 min-w-0">
                  <span className="block text-xs font-semibold leading-tight truncate">
                    {cat.label}
                  </span>
                  <span className="hidden lg:block text-[11px] text-zinc-500 mt-0.5 truncate">
                    {cat.subtitle}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Right Spacious Content Panel */}
        <div className="flex-1 min-w-0 w-full">
          <AnimatePresence mode="wait">
            {activeTab === 'appearance' && (
              <motion.div
                key="tab-appearance"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="space-y-6"
              >
                {/* Visual Theme Picker */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                        <Palette className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <h2 className="text-base font-semibold text-zinc-100">Theme Studio</h2>
                        <p className="text-xs text-zinc-400">
                          Changes apply instantly and persist automatically on startup
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {THEMES.map((theme) => {
                      const selected = draft.theme === theme.id;
                      const p = theme.preview;
                      const sketchCardRadius = '10px 16px 12px 15px / 14px 10px 16px 12px';
                      const sketchPillRadius = '255px 15px 225px 15px / 15px 225px 15px 255px';
                      const sketchHatch =
                        'repeating-linear-gradient(-45deg, rgba(235,230,220,0.38) 0 2px, transparent 2px 5px)';
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() =>
                            void applyInstantSetting({ theme: theme.id }, `Theme: ${theme.name}`)
                          }
                          className={`group relative text-left rounded-2xl p-4 border transition-all cursor-pointer flex flex-col justify-between ${
                            selected
                              ? 'border-amber-400/70 bg-amber-400/10 ring-1 ring-amber-400/40'
                              : 'border-white/[0.08] bg-zinc-950/45 hover:border-white/20 hover:bg-white/[0.04]'
                          }`}
                        >
                          {/* Live Mini UI Preview */}
                          <div
                            className="relative h-28 w-full rounded-xl overflow-hidden mb-3.5 flex p-2.5 gap-2"
                            style={{
                              backgroundColor: p.bg,
                              backgroundImage: p.sketch
                                ? 'radial-gradient(rgba(235,230,220,0.12) 1px, transparent 1px)'
                                : undefined,
                              backgroundSize: p.sketch ? '10px 10px' : undefined,
                              border: p.sketch
                                ? `2px solid ${p.border}`
                                : `1px solid ${p.border}`,
                              borderRadius: p.sketch ? sketchCardRadius : undefined,
                              boxShadow: p.shadow ?? 'inset 0 1px 0 rgba(255,255,255,0.04)',
                            }}
                          >
                            {/* Subtle preview scanlines for Retro */}
                            {p.scanlines && (
                              <div
                                className="pointer-events-none absolute inset-0"
                                style={{
                                  background:
                                    'repeating-linear-gradient(0deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 1px, transparent 1px, transparent 3px)',
                                }}
                              />
                            )}

                            {/* Mini Sidebar */}
                            <div
                              className="w-10 shrink-0 rounded-lg p-1.5 flex flex-col gap-1.5"
                              style={{
                                backgroundColor: p.sidebar,
                                border: p.sketch
                                  ? '1.5px dashed rgba(235,230,220,0.45)'
                                  : `1px solid ${p.border}`,
                              }}
                            >
                              <div
                                className="w-3.5 h-3.5 rounded-md"
                                style={{ backgroundColor: p.accent }}
                              />
                              <div
                                className="h-1.5 w-full rounded-full opacity-90"
                                style={{ backgroundColor: p.accent }}
                              />
                              <div
                                className="h-1.5 w-3/4 rounded-full opacity-25"
                                style={{ backgroundColor: p.text }}
                              />
                              <div
                                className="h-1.5 w-4/5 rounded-full opacity-25"
                                style={{ backgroundColor: p.text }}
                              />
                            </div>

                            {/* Mini Content Grid */}
                            <div className="flex-1 flex flex-col justify-between gap-2 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <div
                                  className="h-2.5 w-16 rounded-full opacity-80"
                                  style={{ backgroundColor: p.text }}
                                />
                                <div className="relative">
                                  {p.sketch && (
                                    <div
                                      aria-hidden="true"
                                      className="absolute inset-0"
                                      style={{
                                        transform: 'translate(2.5px, 2.5px)',
                                        background: sketchHatch,
                                        borderRadius: sketchPillRadius,
                                      }}
                                    />
                                  )}
                                  <div
                                    className="relative h-4 px-2 rounded-md flex items-center text-[8px] font-bold"
                                    style={{
                                      backgroundColor: p.accent,
                                      color: p.accentFg,
                                      border: p.sketch ? `1.5px solid ${p.border}` : undefined,
                                      borderRadius: p.sketch ? sketchPillRadius : undefined,
                                      fontFamily: p.sketch ? 'var(--font-sketch)' : undefined,
                                    }}
                                  >
                                    PLAY
                                  </div>
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-2 flex-1 pb-0.5 pr-0.5">
                                {[0, 1, 2].map((idx) => (
                                  <div key={idx} className="relative">
                                    {p.sketch && (
                                      <div
                                        aria-hidden="true"
                                        className="absolute inset-0"
                                        style={{
                                          transform: 'translate(3px, 3px)',
                                          background: sketchHatch,
                                          borderRadius: sketchCardRadius,
                                        }}
                                      />
                                    )}
                                    <div
                                      className="relative w-full h-full rounded-md overflow-hidden"
                                      style={{
                                        backgroundColor: p.card,
                                        border: p.sketch
                                          ? `1.5px solid ${idx === 0 ? p.accent : p.border}`
                                          : `1px solid ${p.border}`,
                                        borderRadius: p.sketch ? sketchCardRadius : undefined,
                                        boxShadow:
                                          idx === 0 && p.scanlines
                                            ? `0 0 8px ${p.accent2}`
                                            : undefined,
                                      }}
                                    >
                                      <div
                                        className="absolute inset-x-0 bottom-0 h-1/2 opacity-40"
                                        style={{
                                          background: `linear-gradient(135deg, ${p.accent}, ${p.accent2})`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>

                          {/* Card Label & Active Check */}
                          <div className="flex items-start justify-between gap-2 w-full">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h3
                                  className="text-sm font-semibold text-zinc-100"
                                  style={p.sketch ? { fontFamily: 'var(--font-sketch)' } : undefined}
                                >
                                  {theme.name}
                                </h3>
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-white/[0.08] text-zinc-300">
                                  {theme.badge}
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                                {theme.description}
                              </p>
                            </div>

                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 transition-all ${
                                selected
                                  ? 'bg-amber-400 text-zinc-950 scale-100'
                                  : 'border border-white/15 text-transparent scale-90'
                              }`}
                            >
                              <Check className="w-3 h-3 stroke-[3]" />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Motion & Density Preferences */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                      <LayoutGrid className="w-4.5 h-4.5" />
                    </span>
                    <div>
                      <h2 className="text-base font-semibold text-zinc-100">
                        Motion & Layout Density
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Control animations, GPU poster effects, and library grid spacing
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <ToggleRow
                      label="Reduce Motion"
                      description="Disables hover lifts, spring bounces, scanlines, and theme cross-fades."
                      checked={draft.reduceMotion}
                      onChange={(reduceMotion) => void applyInstantSetting({ reduceMotion })}
                    />

                    <div className="p-4 rounded-2xl bg-zinc-950/60 border border-white/[0.07] flex flex-col justify-between gap-3">
                      <div>
                        <span className="block text-xs font-semibold text-zinc-100">
                          Interface Density
                        </span>
                        <span className="block text-[11px] text-zinc-400 mt-0.5">
                          Choose spacious cinema margins or tighter grid spacing.
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-black/25 border border-white/[0.07]">
                        {(['comfortable', 'compact'] as UiDensity[]).map((mode) => {
                          const active = draft.uiDensity === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => void applyInstantSetting({ uiDensity: mode })}
                              className={`py-1.5 rounded-lg text-xs font-semibold capitalize transition-all cursor-pointer ${
                                active
                                  ? 'bg-amber-400 text-zinc-950 shadow-sm'
                                  : 'text-zinc-400 hover:text-zinc-100'
                              }`}
                            >
                              {mode}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </section>
              </motion.div>
            )}

            {activeTab === 'library' && (
              <motion.div
                key="tab-library"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="space-y-6"
              >
                {/* Local Folders & Scanning */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                        <HardDrive className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <h2 className="text-base font-semibold text-zinc-100">Library Folders</h2>
                        <p className="text-xs text-zinc-400">
                          {lastScanAt
                            ? `Last scanned ${new Date(lastScanAt).toLocaleString()}`
                            : 'Add local Movies and TV Show directories to index'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePickFolder('movie')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 text-amber-300 border border-amber-400/35 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        Add Movies
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePickFolder('tv')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-400/15 hover:bg-sky-400/25 text-sky-300 border border-sky-400/35 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        Add TV Shows
                      </button>
                    </div>
                  </div>

                  {/* Manual Path Form */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleManualAdd();
                    }}
                    className="flex flex-wrap sm:flex-nowrap gap-2"
                  >
                    <input
                      type="text"
                      value={manualPath}
                      onChange={(e) => {
                        setManualPath(e.target.value);
                        if (folderError) setFolderError(null);
                      }}
                      placeholder="~/Videos/Movies or /media/external/Shows"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none font-mono"
                    />
                    <select
                      value={manualType}
                      onChange={(e) => setManualType(e.target.value as MediaType)}
                      className="px-3 py-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-zinc-200 outline-none cursor-pointer"
                    >
                      <option value="movie">Movies</option>
                      <option value="tv">TV Shows</option>
                    </select>
                    <button
                      type="submit"
                      className="px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-100 cursor-pointer"
                    >
                      Add Path
                    </button>
                  </form>

                  {folderError && (
                    <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-red-500/12 border border-red-500/35 text-xs text-red-300">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{folderError}</span>
                    </div>
                  )}

                  {settings.folders.length === 0 ? (
                    <div className="py-7 text-center rounded-2xl bg-zinc-950/45 border border-dashed border-white/10 text-xs text-zinc-500">
                      No local folders configured yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {settings.folders.map((folder) => (
                        <div
                          key={folder.id}
                          className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-zinc-950/60 border border-white/[0.07]"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                folder.type === 'movie'
                                  ? 'bg-amber-400/15 text-amber-400'
                                  : 'bg-sky-400/15 text-sky-400'
                              }`}
                            >
                              {folder.type === 'movie' ? (
                                <Film className="w-4 h-4" />
                              ) : (
                                <Tv className="w-4 h-4" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-zinc-100">
                                  {folder.name}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-semibold bg-white/[0.06] text-zinc-400">
                                  {folder.type === 'movie' ? 'Movies' : 'TV Shows'}
                                </span>
                              </div>
                              <p className="text-[11px] font-mono text-zinc-500 truncate">
                                {folder.path}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleRemove(folder.id)}
                            title="Remove folder"
                            className="p-2 rounded-xl text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Scan Actions */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      disabled={scanProgress.scanning}
                      onClick={() => void onScanLibrary(false)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${scanProgress.scanning ? 'animate-spin' : ''}`}
                      />
                      {scanProgress.scanning ? 'Scanning...' : 'Scan Library'}
                    </button>

                    <button
                      type="button"
                      disabled={scanProgress.scanning}
                      onClick={() => void onScanLibrary(true)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-200 hover:text-amber-300 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      Refresh Metadata
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleClearImageCache()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-400 hover:text-red-300 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Image Cache
                    </button>
                  </div>
                </section>

                {/* Default Audio & Subtitle Languages + Local Player Options */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                      <Languages className="w-4.5 h-4.5" />
                    </span>
                    <div>
                      <h2 className="text-base font-semibold text-zinc-100">
                        Local Playback & Probing
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Default track selection for the in-app Cine player and media analysis
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Default Audio Language
                      </label>
                      <select
                        value={draft.defaultAudioLanguage}
                        onChange={(e) =>
                          setDraft({ ...draft, defaultAudioLanguage: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs text-zinc-100 outline-none cursor-pointer"
                      >
                        <option value="auto">Auto (File Default Track)</option>
                        <option value="deu">German (Deutsch)</option>
                        <option value="eng">English</option>
                        <option value="jpn">Japanese (Original Anime)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Default Subtitle Preference
                      </label>
                      <select
                        value={draft.defaultSubtitleLanguage}
                        onChange={(e) =>
                          setDraft({ ...draft, defaultSubtitleLanguage: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs text-zinc-100 outline-none cursor-pointer"
                      >
                        <option value="forced">Forced Subtitles Only</option>
                        <option value="off">Off</option>
                        <option value="deu">German (Deutsch)</option>
                        <option value="eng">English</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ToggleRow
                      label="Technical Quality Badges (ffprobe)"
                      description="Detects 4K UHD, HDR10/Dolby Vision, Atmos, and video codecs."
                      checked={draft.ffprobeEnabled}
                      onChange={(ffprobeEnabled) => setDraft({ ...draft, ffprobeEnabled })}
                    />
                    <ToggleRow
                      label="Local Episode Thumbnails (ffmpeg)"
                      description="Extracts frame stills when offline or when TMDB lacks episode artwork."
                      checked={draft.extractLocalThumbs}
                      onChange={(extractLocalThumbs) =>
                        setDraft({ ...draft, extractLocalThumbs })
                      }
                    />
                  </div>

                  {capabilities && (
                    <div className="pt-2 border-t border-white/[0.06] space-y-2">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <StatusBadge label="ffmpeg" ok={capabilities.hasFfmpeg} />
                        <StatusBadge label="ffprobe" ok={capabilities.hasFfprobe} />
                        <StatusBadge label="Widevine" ok={capabilities.widevineReady} />
                        <StatusBadge label="MPV" ok={capabilities.hasMpv} />
                        <StatusBadge label="Wayland" ok={capabilities.isWayland} />
                      </div>
                    </div>
                  )}
                </section>

                {/* Collapsible External MPV Fallback */}
                <section className="rounded-3xl glass-panel">
                  <button
                    type="button"
                    onClick={() => setMpvExpanded((prev) => !prev)}
                    className="w-full p-6 sm:px-7 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                        <MonitorPlay className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <h2 className="text-base font-semibold text-zinc-100">
                          External MPV & Wayland HDR
                        </h2>
                        <p className="text-xs text-zinc-400">
                          Optional external player fallback with IPC progress sync
                        </p>
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-zinc-400 transition-transform duration-200 ${
                        mpvExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {mpvExpanded && (
                    <div className="px-6 sm:px-7 pb-6 sm:pb-7 space-y-4 border-t border-white/[0.06] pt-5">
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                          MPV Executable / Command
                        </label>
                        <input
                          type="text"
                          value={draft.mpv.executablePath}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mpv: { ...draft.mpv, executablePath: e.target.value },
                            })
                          }
                          placeholder="mpv (or flatpak run io.mpv.Mpv)"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs font-mono text-zinc-100 outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleRow
                          label="Launch Fullscreen"
                          description="Passes --fs to open directly in cinema mode."
                          checked={draft.mpv.fullscreen}
                          onChange={(fullscreen) =>
                            setDraft({ ...draft, mpv: { ...draft.mpv, fullscreen } })
                          }
                        />
                        <ToggleRow
                          label="High-Quality Profile"
                          description="Passes --profile=high-quality for scaling & debanding."
                          checked={draft.mpv.highQuality}
                          onChange={(highQuality) =>
                            setDraft({ ...draft, mpv: { ...draft.mpv, highQuality } })
                          }
                        />
                        <ToggleRow
                          label="Hardware Decoding (Safe)"
                          description="Passes --hwdec=auto-safe for 4K HEVC/AV1 GPU decode."
                          checked={draft.mpv.hwdec}
                          onChange={(hwdec) =>
                            setDraft({ ...draft, mpv: { ...draft.mpv, hwdec } })
                          }
                        />
                        <ToggleRow
                          label="Native Wayland HDR"
                          description="Enables gpu-next + colorspace hint on Wayland Vulkan."
                          highlight
                          checked={draft.mpv.waylandHdr}
                          onChange={(waylandHdr) =>
                            setDraft({ ...draft, mpv: { ...draft.mpv, waylandHdr } })
                          }
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                          Custom MPV Flags
                        </label>
                        <input
                          type="text"
                          value={draft.mpv.customFlags}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mpv: { ...draft.mpv, customFlags: e.target.value },
                            })
                          }
                          placeholder="e.g. --alang=deu,eng --slang=deu,eng"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs font-mono text-zinc-100 outline-none"
                        />
                      </div>

                      <div className="p-3.5 rounded-2xl bg-zinc-950/85 border border-white/[0.08]">
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-1.5">
                          <Terminal className="w-3.5 h-3.5 text-amber-400" />
                          Effective Launch Command
                        </div>
                        <code className="block text-[11px] text-amber-200/90 font-mono break-all leading-relaxed">
                          {previewFlags}
                        </code>
                      </div>
                    </div>
                  )}
                </section>
              </motion.div>
            )}

            {activeTab === 'streaming' && (
              <motion.div
                key="tab-streaming"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="space-y-6"
              >
                {/* TMDB API & Region */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4.5 h-4.5" />
                    </span>
                    <div>
                      <h2 className="text-base font-semibold text-zinc-100">
                        TMDB Metadata & Streaming Availability
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Enter your own free TMDB v3 API Key or v4 Read Access Token for catalog &
                        watch-provider lookups
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      TMDB API Key
                    </label>
                    <div className="relative flex items-center">
                      <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3.5 pointer-events-none" />
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={draft.tmdbApiKey}
                        onChange={(e) => setDraft({ ...draft, tmdbApiKey: e.target.value })}
                        placeholder="Paste your TMDB v3 key or v4 Bearer token..."
                        className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs font-mono text-zinc-100 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        aria-label={showApiKey ? 'Hide TMDB API key' : 'Show TMDB API key'}
                        title={showApiKey ? 'Hide key' : 'Show key'}
                        className="absolute right-2.5 p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                      >
                        {showApiKey ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-500">
                      Stored locally on your machine only. Get a free key at{' '}
                      <span className="font-mono text-zinc-400">themoviedb.org/settings/api</span>.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Streaming Region
                      </label>
                      <select
                        value={draft.watchRegion || 'DE'}
                        onChange={(e) => setDraft({ ...draft, watchRegion: e.target.value })}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs text-zinc-100 outline-none cursor-pointer"
                      >
                        {REGIONS.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Metadata Language
                      </label>
                      <select
                        value={draft.tmdbLanguage}
                        onChange={(e) =>
                          setDraft({ ...draft, tmdbLanguage: e.target.value as 'de-DE' | 'en-US' })
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs text-zinc-100 outline-none cursor-pointer"
                      >
                        <option value="de-DE">Deutsch (de-DE)</option>
                        <option value="en-US">English (en-US)</option>
                      </select>
                    </div>
                  </div>
                </section>

                {/* Shield & Streaming Session Data */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                      <Shield className="w-4.5 h-4.5" />
                    </span>
                    <div>
                      <h2 className="text-base font-semibold text-zinc-100">
                        Adblocker & Streaming Session
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Protects the embedded streaming webview (persist:streaming) while keeping
                        Netflix & Crunchyroll DRM logins intact
                      </p>
                    </div>
                  </div>

                  <ToggleRow
                    label="Ad & Popup Blocker (uBlock + EasyList)"
                    description="Blocks popunders, ad networks, and hoster overlays inside embedded streams."
                    highlight
                    checked={draft.adblockEnabled}
                    onChange={(adblockEnabled) =>
                      void applyInstantSetting(
                        { adblockEnabled },
                        adblockEnabled ? 'Streaming adblocker enabled.' : 'Streaming adblocker paused.'
                      )
                    }
                  />

                  <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-zinc-950/60 border border-white/[0.07]">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-100">
                        Clear Streaming Cache & Cookies
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                        Signs out of Netflix/Crunchyroll in MediaDuck, wipes embedded browser cache,
                        and resets cached Netflix, Crunchyroll & AniWorld links.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={clearingStreaming}
                      onClick={() => void handleClearStreamingData()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-red-400 hover:border-red-400/50 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {clearingStreaming ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {clearingStreaming ? 'Clearing...' : 'Clear Cache / Cookies'}
                    </button>
                  </div>
                </section>
              </motion.div>
            )}

            {activeTab === 'integrations' && (
              <motion.div
                key="tab-integrations"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="space-y-6"
              >
                {/* Discord Rich Presence */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-2xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center shrink-0">
                        <Gamepad2 className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <h2 className="text-base font-semibold text-zinc-100">
                          Discord Rich Presence
                        </h2>
                        <p className="text-xs text-zinc-400">
                          Share what you&apos;re watching (title, episode, source & elapsed time) on
                          Discord / Vesktop via local IPC
                        </p>
                      </div>
                    </div>

                    {draft.discordRpcEnabled && (
                      <div className="flex items-center gap-2">
                        <span
                          title={
                            discordStatus?.socketPath
                              ? `Socket: ${discordStatus.socketPath}`
                              : discordStatus?.lastError ?? undefined
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                            discordStatus?.connected && !discordStatus.usingPlaceholderClientId
                              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                              : discordStatus?.connected
                              ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                              : 'bg-zinc-900/70 border-white/10 text-zinc-400'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              discordStatus?.connected && !discordStatus.usingPlaceholderClientId
                                ? 'bg-emerald-400'
                                : discordStatus?.connected
                                ? 'bg-amber-400'
                                : 'bg-zinc-500'
                            }`}
                          />
                          {checkingDiscord
                            ? 'Checking...'
                            : discordStatus?.connected && !discordStatus.usingPlaceholderClientId
                            ? 'Connected'
                            : discordStatus?.connected && discordStatus.usingPlaceholderClientId
                            ? 'Connected (Set Client ID)'
                            : 'Not connected – check Vesktop arRPC or Client ID'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void refreshDiscordStatus()}
                          disabled={checkingDiscord}
                          title="Retry Discord / Vesktop connection"
                          className="p-2 rounded-xl glass-pill text-zinc-400 hover:text-amber-300 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${checkingDiscord ? 'animate-spin' : ''}`}
                          />
                        </button>
                      </div>
                    )}
                  </div>

                  <ToggleRow
                    label="Enable Discord Rich Presence"
                    description="Automatically updates your Discord/Vesktop status during local or streaming playback. Retries every 15s and fails silently when closed."
                    highlight
                    checked={draft.discordRpcEnabled}
                    onChange={(discordRpcEnabled) =>
                      void applyInstantSetting(
                        { discordRpcEnabled },
                        discordRpcEnabled
                          ? 'Discord Rich Presence enabled.'
                          : 'Discord Rich Presence disabled.'
                      ).then(() => {
                        void refreshDiscordStatus();
                      })
                    }
                  />

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Discord Application Client ID
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap gap-2">
                      <input
                        type="text"
                        value={draft.discordClientId || ''}
                        onChange={(e) =>
                          setDraft({ ...draft, discordClientId: e.target.value.trim() })
                        }
                        placeholder="e.g. 1234567890123456789 (from discord.com/developers/applications)"
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs font-mono text-zinc-100 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void applyInstantSetting(
                            { discordClientId: draft.discordClientId.trim() },
                            'Discord Client ID saved.'
                          ).then(() => {
                            void refreshDiscordStatus();
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-100 hover:text-amber-300 cursor-pointer shrink-0"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Apply
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-500">
                      Vesktop&apos;s built-in <span className="font-mono text-zinc-400">arRPC</span>{' '}
                      requires a real Discord Application ID (create a free app named{' '}
                      <span className="text-zinc-300">MediaDuck</span> at{' '}
                      <span className="font-mono text-zinc-400">
                        discord.com/developers/applications
                      </span>{' '}
                      and paste its Application ID here).
                    </p>
                    {draft.discordRpcEnabled && discordStatus?.lastError && !discordStatus.connected && (
                      <p className="mt-1.5 text-[11px] font-mono text-amber-400/90">
                        Status detail: {discordStatus.lastError}
                      </p>
                    )}
                  </div>

                  <div className="p-4 rounded-2xl bg-zinc-950/60 border border-white/[0.07] flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center shrink-0">
                      <DuckLogo size={32} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-400">
                        Presence Preview
                      </p>
                      <p className="text-xs font-semibold text-zinc-100 truncate">
                        Jujutsu Kaisen · S02 E01
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        Watching on Crunchyroll · 04:12 elapsed
                      </p>
                    </div>
                  </div>
                </section>

                {/* AniList Auto-Sync */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-2xl bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0 font-black text-xs">
                        AL
                      </span>
                      <div>
                        <h2 className="text-base font-semibold text-zinc-100">
                          AniList Auto-Sync
                        </h2>
                        <p className="text-xs text-zinc-400">
                          Automatically track watched Japanese anime episodes (local & streaming)
                          without ever downgrading existing progress
                        </p>
                      </div>
                    </div>

                    {draft.anilistUsername && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs font-semibold text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Connected as {draft.anilistUsername}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                      AniList Personal Access Token
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap gap-2">
                      <div className="relative flex-1 flex items-center">
                        <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3.5 pointer-events-none" />
                        <input
                          type={showAniListToken ? 'text' : 'password'}
                          value={draft.anilistToken}
                          onChange={(e) => setDraft({ ...draft, anilistToken: e.target.value })}
                          placeholder="Paste your AniList OAuth / personal access token..."
                          className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-zinc-950/75 border border-white/10 focus:border-amber-400/50 text-xs font-mono text-zinc-100 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAniListToken((v) => !v)}
                          aria-label={showAniListToken ? 'Hide token' : 'Show token'}
                          className="absolute right-2.5 p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                        >
                          {showAniListToken ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={verifyingAniList || !draft.anilistToken.trim()}
                        onClick={() => void handleVerifyAniList()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {verifyingAniList ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5" />
                        )}
                        {verifyingAniList ? 'Verifying...' : 'Connect'}
                      </button>

                      {draft.anilistUsername && (
                        <button
                          type="button"
                          onClick={() => void handleDisconnectAniList()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl glass-pill text-xs font-semibold text-red-400 hover:border-red-400/45 cursor-pointer shrink-0"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                          Disconnect
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-500">
                      Create an AniList API client / token at{' '}
                      <span className="font-mono text-zinc-400">anilist.co/settings/developer</span>{' '}
                      and paste your Bearer token above.
                    </p>
                  </div>

                  <ToggleRow
                    label="Auto-Sync Watched Anime Episodes"
                    description="Matches anime (TMDB Animation + Japan origin) via AniList GraphQL, caches tmdbId → anilistId, and increments episode progress."
                    highlight
                    checked={draft.anilistAutoSync}
                    onChange={(anilistAutoSync) =>
                      void applyInstantSetting(
                        { anilistAutoSync },
                        anilistAutoSync ? 'AniList auto-sync enabled.' : 'AniList auto-sync paused.'
                      )
                    }
                  />
                </section>
              </motion.div>
            )}

            {activeTab === 'about' && (
              <motion.div
                key="tab-about"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="space-y-6"
              >
                {/* Brand & Version Card */}
                <section className="rounded-3xl glass-panel p-6 sm:p-8 space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <DuckLogo size={54} />
                      <div>
                        <div className="flex items-center gap-2.5">
                          <h2 className="text-xl font-bold text-white tracking-tight">MediaDuck</h2>
                          <span className="md-sketch-badge px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-400/15 text-amber-300 border border-amber-400/35">
                            v{displayVersion}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 mt-1">
                          Serverless local media library & unified streaming hub for Linux & Windows
                        </p>
                      </div>
                    </div>

                    <a
                      href="https://github.com/AntZlop/MediaDuck"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-200 hover:text-amber-300 transition-colors"
                    >
                      <Github className="w-4 h-4" />
                      GitHub Repository
                      <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                    </a>
                  </div>

                  {/* Software Updates Panel */}
                  <div className="p-4 sm:p-5 rounded-2xl bg-zinc-950/60 border border-white/[0.08] space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-zinc-100">Software Updates</h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Current version:{' '}
                          <span className="font-mono text-zinc-200">v{displayVersion}</span> ·
                          Automatic GitHub Releases updater
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={loadingWhatsNew}
                          onClick={async () => {
                            setLoadingWhatsNew(true);
                            try {
                              await onOpenWhatsNew();
                            } finally {
                              setLoadingWhatsNew(false);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-pill text-xs font-semibold text-zinc-200 hover:text-amber-300 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {loadingWhatsNew ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          What&apos;s New
                        </button>

                        {updateStage === 'downloaded' && updateInfo ? (
                          <button
                            type="button"
                            onClick={onInstallUpdate}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_20px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                            Restart & Update (v{updateInfo.version})
                          </button>
                        ) : updateStage === 'available' && updateInfo ? (
                          <button
                            type="button"
                            onClick={() => void onDownloadUpdate()}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_20px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer"
                          >
                            <ArrowDownToLine className="w-3.5 h-3.5" />
                            Download v{updateInfo.version}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={updateStage === 'checking' || updateStage === 'downloading'}
                            onClick={() => void onCheckForUpdates()}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_20px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer disabled:opacity-55 disabled:cursor-default"
                          >
                            {updateStage === 'checking' || updateStage === 'downloading' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            {updateStage === 'checking'
                              ? 'Checking...'
                              : updateStage === 'downloading'
                              ? `Downloading ${Math.round(downloadProgress?.percent ?? 0)}%`
                              : 'Check for Updates'}
                          </button>
                        )}
                      </div>
                    </div>

                    {updateStage === 'downloading' && (
                      <div className="space-y-1.5">
                        <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-400 transition-all duration-200"
                            style={{
                              width: `${Math.min(100, Math.max(0, Math.round(downloadProgress?.percent ?? 0)))}%`,
                            }}
                          />
                        </div>
                        <p className="text-[11px] font-mono text-zinc-400">
                          Downloading v{updateInfo?.version ?? '...'} —{' '}
                          {Math.min(100, Math.max(0, Math.round(downloadProgress?.percent ?? 0)))}%
                        </p>
                      </div>
                    )}

                    {updateStage === 'up-to-date' && (
                      <p className="text-xs text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        You&apos;re running the latest version (v{displayVersion}).
                      </p>
                    )}

                    {updateStage === 'dev-mode' && (
                      <p className="text-xs text-zinc-400 flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                        Automatic updates are disabled in development mode. Test using a packaged
                        AppImage or Windows installer.
                      </p>
                    )}

                    {updateStage === 'available' && updateInfo && (
                      <p className="text-xs text-amber-300 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        New version available: v{updateInfo.version}. Click Download to get it.
                      </p>
                    )}

                    {updateStage === 'downloaded' && updateInfo && (
                      <p className="text-xs text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        v{updateInfo.version} is downloaded and ready to install on restart.
                      </p>
                    )}

                    {updateStage === 'error' && updateError && (
                      <p className="text-xs text-red-400 flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        {updateError}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {['Electron', 'React 19', 'TypeScript', 'Tailwind CSS', 'FFmpeg', 'Widevine DRM'].map(
                      (tech) => (
                        <span
                          key={tech}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/[0.05] border border-white/[0.08] text-zinc-300"
                        >
                          {tech}
                        </span>
                      )
                    )}
                  </div>

                  {capabilities && (
                    <div className="p-3.5 rounded-2xl bg-zinc-950/60 border border-white/[0.07] space-y-1.5">
                      <p className="text-[11px] font-mono text-zinc-400 flex items-center gap-2">
                        <Cpu className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">Data directory: {capabilities.userDataPath}</span>
                      </p>
                      {capabilities.widevineInfo && (
                        <p className="text-[11px] font-mono text-zinc-500 pl-5.5">
                          DRM: {capabilities.widevineInfo}
                        </p>
                      )}
                    </div>
                  )}
                </section>

                {/* Required TMDB Attribution Card */}
                <section className="rounded-3xl glass-panel p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="px-3.5 py-2.5 rounded-2xl bg-sky-500/15 border border-sky-400/30 text-sky-300 font-black tracking-widest text-sm shrink-0 self-start">
                    TMDB
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-zinc-100">
                      TMDB Data & Artwork Attribution
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      This product uses the TMDB API but is not endorsed or certified by TMDB.
                    </p>
                  </div>
                </section>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  highlight = false,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
  highlight?: boolean;
}) {
  return (
    <label
      className={`flex items-start justify-between gap-3 p-4 rounded-2xl border cursor-pointer transition-colors ${
        highlight && checked
          ? 'bg-amber-500/10 border-amber-400/35'
          : 'bg-zinc-950/60 border-white/[0.07] hover:border-white/15'
      }`}
    >
      <div className="min-w-0">
        <span className="block text-xs font-semibold text-zinc-100">{label}</span>
        <span className="block text-[11px] text-zinc-400 mt-0.5 leading-snug">{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={(e) => {
          e.preventDefault();
          onChange(!checked);
        }}
        className={`relative shrink-0 mt-0.5 w-10 h-6 rounded-full transition-colors cursor-pointer ${
          checked ? 'bg-amber-400' : 'bg-zinc-700'
        }`}
      >
        <span
          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-zinc-950 transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </label>
  );
}

function StatusBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-zinc-950/65 border border-white/[0.07]">
      {ok ? (
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
      ) : (
        <XCircle className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
      )}
      <span className="text-xs font-medium text-zinc-300 truncate">{label}</span>
    </div>
  );
}
