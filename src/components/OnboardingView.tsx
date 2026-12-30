import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  FolderPlus,
  KeyRound,
  RefreshCw,
  Sparkles,
  Tv,
} from 'lucide-react';
import type { AppSettings, MediaType } from '../types/media';
import { extractErrorMessage, mediaDuckApi } from '../services/api';
import { DuckLogo } from './DuckLogo';

interface OnboardingViewProps {
  settings: AppSettings;
  onAddFolder: (folderPath: string, type: MediaType) => Promise<void>;
  onSaveApiKey: (key: string) => Promise<void>;
  onScanNow: () => Promise<void>;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
  scanning: boolean;
}

export function OnboardingView({
  settings,
  onAddFolder,
  onSaveApiKey,
  onScanNow,
  onNotify,
  scanning,
}: OnboardingViewProps) {
  const [apiKeyInput, setApiKeyInput] = useState(settings.tmdbApiKey);
  const [savedKey, setSavedKey] = useState(Boolean(settings.tmdbApiKey.trim()));
  const [folderError, setFolderError] = useState<string | null>(null);

  const handlePickAndAdd = async (type: MediaType) => {
    setFolderError(null);
    try {
      const picked = await mediaDuckApi.pickFolder();
      if (picked) {
        await onAddFolder(picked, type);
        onNotify('success', `Added ${type === 'movie' ? 'Movies' : 'TV Shows'} folder: ${picked}`);
      }
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to select or add folder.');
      setFolderError(msg);
      onNotify('error', msg);
    }
  };

  const handleSaveKey = async () => {
    try {
      await onSaveApiKey(apiKeyInput.trim());
      setSavedKey(Boolean(apiKeyInput.trim()));
    } catch (err) {
      onNotify('error', extractErrorMessage(err, 'Failed to save TMDB API key.'));
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: 'easeOut' }}
      className="max-w-4xl mx-auto py-8 lg:py-12"
    >
      {/* Hero Welcome */}
      <div className="relative rounded-3xl overflow-hidden glass-panel p-8 lg:p-10 duck-glow">
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-amber-500/12 blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-6">
          <DuckLogo size={72} />
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30 text-[11px] font-semibold uppercase tracking-wider">
              <Sparkles className="w-3 h-3" />
              Welcome to MediaDuck
            </span>
            <h1 className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-white">
              Your local cinema &amp; streaming hub.
            </h1>
            <p className="mt-2 text-sm text-zinc-400 max-w-xl leading-relaxed">
              Serverless, fast, and built for Linux &amp; Windows — with local library playback,
              offline poster caching, Watchlist, and unified Netflix, Prime Video, Crunchyroll &amp;
              AniWorld streaming.
            </p>
          </div>
        </div>

        {/* 2-Step Quick Setup */}
        <div className="relative z-10 mt-8 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Step 1: Folders */}
          <div className="p-5 rounded-2xl bg-zinc-950/70 border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  Step 1 · Media Folders
                </span>
                {settings.folders.length > 0 && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                )}
              </div>
              <h3 className="mt-1.5 text-base font-semibold text-zinc-100">
                Point to your Movies & TV Shows
              </h3>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                Supports <code className="text-zinc-300">.mkv</code>,{' '}
                <code className="text-zinc-300">.mp4</code>,{' '}
                <code className="text-zinc-300">.avi</code>,{' '}
                <code className="text-zinc-300">.mov</code>, and{' '}
                <code className="text-zinc-300">.webm</code> across local drives or NAS mounts.
              </p>

              {settings.folders.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {settings.folders.map((f) => (
                    <li
                      key={f.id}
                      className="flex items-center gap-2 text-xs text-zinc-300 bg-white/[0.04] px-2.5 py-1.5 rounded-lg truncate"
                    >
                      {f.type === 'movie' ? (
                        <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : (
                        <Tv className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      )}
                      <span className="truncate">{f.path}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="mt-4 space-y-2.5">
              {folderError && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-red-500/12 border border-red-500/35 text-xs text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                  <span>{folderError}</span>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handlePickAndAdd('movie')}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-amber-400/15 hover:text-amber-300 border border-white/10 hover:border-amber-400/35 text-xs font-semibold text-zinc-100 transition-all cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4 text-amber-400" />
                  Add Movies Folder
                </button>
                <button
                  type="button"
                  onClick={() => void handlePickAndAdd('tv')}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-sky-400/15 hover:text-sky-300 border border-white/10 hover:border-sky-400/35 text-xs font-semibold text-zinc-100 transition-all cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4 text-sky-400" />
                  Add TV Folder
                </button>
              </div>
            </div>
          </div>

          {/* Step 2: Optional TMDB API Key */}
          <div className="p-5 rounded-2xl bg-zinc-950/70 border border-white/[0.08] flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  Step 2 · TMDB Artwork (Optional)
                </span>
                {savedKey && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
              </div>
              <h3 className="mt-1.5 text-base font-semibold text-zinc-100">
                Fetch posters, cast & synopses
              </h3>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                Paste a free TMDB v3 API Key or Read Access Token. Everything is cached locally so
                MediaDuck works blazingly fast offline too.
              </p>

              <div className="mt-4 flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="TMDB API Key..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 focus:border-amber-400/50 text-xs text-zinc-100 outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveKey()}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-amber-400 hover:text-zinc-950 text-xs font-semibold text-zinc-100 transition-colors cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>

            <p className="mt-3 text-[11px] text-zinc-500">
              No key yet? You can scan immediately — MediaDuck generates sleek fallback art and
              local thumbnails.
            </p>
          </div>
        </div>

        {/* Launch Scan CTA */}
        <div className="relative z-10 mt-6 flex flex-wrap items-center justify-between gap-4 pt-5 border-t border-white/[0.08]">
          <p className="text-xs text-zinc-400">
            {settings.folders.length === 0
              ? 'Add at least one folder above to scan your media library.'
              : `${settings.folders.length} folder${
                  settings.folders.length > 1 ? 's' : ''
                } ready to scan.`}
          </p>
          <button
            type="button"
            disabled={settings.folders.length === 0 || scanning}
            onClick={() => void onScanNow()}
            className="inline-flex items-center gap-2.5 px-6 py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 text-sm font-semibold shadow-[0_10px_30px_-8px_rgba(245,158,11,0.65)] hover:brightness-105 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning Library...' : 'Scan My Library'}
          </button>
        </div>
      </div>
    </motion.div>
  );
}
