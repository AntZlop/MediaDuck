import { Fragment, type ReactNode, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppUpdateInfo, UpdateDownloadProgress } from '../types/media';

export type UpdatePopupStage = 'available' | 'downloading' | 'downloaded';

interface UpdateModalProps {
  visible: boolean;
  stage: UpdatePopupStage | null;
  updateInfo: AppUpdateInfo | null;
  progress: UpdateDownloadProgress | null;
  whatsNewInfo: AppUpdateInfo | null;
  suppressAutoPopup?: boolean;
  onDownload: () => void;
  onInstall: () => void;
  onDismissUpdate: () => void;
  onDismissWhatsNew: () => void;
}

function formatVersion(version: string): string {
  const clean = version.trim().replace(/^v/i, '');
  return `v${clean}`;
}

function formatBytesPerSec(bps?: number): string | null {
  if (!bps || bps <= 0) return null;
  const mb = bps / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
  const kb = bps / 1024;
  return `${Math.round(kb)} KB/s`;
}

function formatReleaseDate(raw?: string): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function isSafeExternalUrl(href: string | null): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches: [label](url), `code`, **bold**, *italic*, or bare https:// URLs
  const pattern =
    /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|(https?:\/\/[^\s<>()]+))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let part = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const k = `${keyPrefix}-${part++}`;
    if (match[2] && match[3]) {
      nodes.push(
        <a
          key={k}
          href={match[3]}
          target="_blank"
          rel="noreferrer"
          className="text-amber-400 hover:underline break-all"
        >
          {match[2]}
        </a>
      );
    } else if (match[4]) {
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded-md bg-white/[0.08] text-amber-300 font-mono text-[11px]"
        >
          {match[4]}
        </code>
      );
    } else if (match[5]) {
      nodes.push(
        <strong key={k} className="font-semibold text-zinc-100">
          {match[5]}
        </strong>
      );
    } else if (match[6]) {
      nodes.push(
        <em key={k} className="italic text-zinc-200">
          {match[6]}
        </em>
      );
    } else if (match[7]) {
      const url = match[7].replace(/[.,;!?]+$/, '');
      const trailing = match[7].slice(url.length);
      nodes.push(
        <Fragment key={k}>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-amber-400 hover:underline break-all"
          >
            {url}
          </a>
          {trailing}
        </Fragment>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderHtmlNode(node: ChildNode, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const children = Array.from(el.childNodes).map((child, idx) =>
    renderHtmlNode(child, `${key}-${idx}`)
  );

  switch (tag) {
    case 'h1':
    case 'h2':
      return (
        <h4
          key={key}
          className="text-xs font-bold uppercase tracking-wider text-amber-400 mt-4 first:mt-0 mb-2"
        >
          {children}
        </h4>
      );
    case 'h3':
    case 'h4':
      return (
        <h5 key={key} className="text-xs font-semibold text-zinc-100 mt-3 first:mt-0 mb-1.5">
          {children}
        </h5>
      );
    case 'p':
      return (
        <p key={key} className="text-xs text-zinc-300 leading-relaxed mb-2 last:mb-0">
          {children}
        </p>
      );
    case 'ul':
      return (
        <ul
          key={key}
          className="list-disc pl-4 space-y-1.5 text-xs text-zinc-300 leading-relaxed mb-2.5 last:mb-0 marker:text-amber-400/80"
        >
          {children}
        </ul>
      );
    case 'ol':
      return (
        <ol
          key={key}
          className="list-decimal pl-4 space-y-1.5 text-xs text-zinc-300 leading-relaxed mb-2.5 last:mb-0 marker:text-amber-400/80"
        >
          {children}
        </ol>
      );
    case 'li':
      return <li key={key}>{children}</li>;
    case 'strong':
    case 'b':
      return (
        <strong key={key} className="font-semibold text-zinc-100">
          {children}
        </strong>
      );
    case 'em':
    case 'i':
      return (
        <em key={key} className="italic text-zinc-200">
          {children}
        </em>
      );
    case 'code':
      return (
        <code
          key={key}
          className="px-1.5 py-0.5 rounded-md bg-white/[0.08] text-amber-300 font-mono text-[11px]"
        >
          {children}
        </code>
      );
    case 'pre':
      return (
        <pre
          key={key}
          className="p-3 rounded-xl bg-black/35 border border-white/[0.08] text-[11px] font-mono text-zinc-200 overflow-x-auto my-2"
        >
          {children}
        </pre>
      );
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="pl-3 border-l-2 border-amber-400/50 text-xs text-zinc-400 italic my-2"
        >
          {children}
        </blockquote>
      );
    case 'hr':
      return <hr key={key} className="border-white/[0.08] my-3" />;
    case 'br':
      return <br key={key} />;
    case 'a': {
      const safeHref = isSafeExternalUrl(el.getAttribute('href'));
      if (!safeHref) return <Fragment key={key}>{children}</Fragment>;
      return (
        <a
          key={key}
          href={safeHref}
          target="_blank"
          rel="noreferrer"
          className="text-amber-400 hover:underline break-all"
        >
          {children}
        </a>
      );
    }
    case 'div':
    case 'section':
    case 'article':
    case 'span':
      return <Fragment key={key}>{children}</Fragment>;
    default:
      return <Fragment key={key}>{children}</Fragment>;
  }
}

function renderMarkdownBlocks(markdown: string): ReactNode[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="p-3 rounded-xl bg-black/35 border border-white/[0.08] text-[11px] font-mono text-zinc-200 overflow-x-auto my-2"
        >
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      blocks.push(
        level <= 2 ? (
          <h4
            key={`h-${i}`}
            className="text-xs font-bold uppercase tracking-wider text-amber-400 mt-4 first:mt-0 mb-2"
          >
            {renderInlineMarkdown(text, `h-${i}`)}
          </h4>
        ) : (
          <h5
            key={`h-${i}`}
            className="text-xs font-semibold text-zinc-100 mt-3 first:mt-0 mb-1.5"
          >
            {renderInlineMarkdown(text, `h-${i}`)}
          </h5>
        )
      );
      i++;
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul
          key={`ul-${i}`}
          className="list-disc pl-4 space-y-1.5 text-xs text-zinc-300 leading-relaxed mb-2.5 last:mb-0 marker:text-amber-400/80"
        >
          {items.map((item, idx) => (
            <li key={`li-${i}-${idx}`}>{renderInlineMarkdown(item, `li-${i}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          className="list-decimal pl-4 space-y-1.5 text-xs text-zinc-300 leading-relaxed mb-2.5 last:mb-0 marker:text-amber-400/80"
        >
          {items.map((item, idx) => (
            <li key={`oli-${i}-${idx}`}>{renderInlineMarkdown(item, `oli-${i}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-white/[0.08] my-3" />);
      i++;
      continue;
    }

    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|```|---+$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-xs text-zinc-300 leading-relaxed mb-2 last:mb-0">
        {renderInlineMarkdown(paraLines.join(' '), `p-${i}`)}
      </p>
    );
  }

  return blocks;
}

export function ReleaseNotesContent({
  notes,
  version,
}: {
  notes?: string;
  version: string;
}) {
  const trimmed = notes?.trim() ?? '';

  if (!trimmed) {
    return (
      <div className="space-y-2 text-xs text-zinc-400 leading-relaxed">
        <p>
          MediaDuck {formatVersion(version)} includes stability improvements, bug fixes, and
          performance enhancements.
        </p>
        <a
          href={`https://github.com/AntZlop/MediaDuck/releases/tag/${encodeURIComponent(
            formatVersion(version)
          )}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-amber-400 hover:underline font-medium"
        >
          View release on GitHub
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    );
  }

  const looksLikeHtml = /<(?:h[1-6]|p|ul|ol|li|div|br|strong|em|a|code|pre|blockquote)\b/i.test(
    trimmed
  );

  if (looksLikeHtml && typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(trimmed, 'text/html');
    const rendered = Array.from(doc.body.childNodes).map((node, idx) =>
      renderHtmlNode(node, `html-${idx}`)
    );
    return <div className="space-y-1">{rendered}</div>;
  }

  return <div className="space-y-1">{renderMarkdownBlocks(trimmed)}</div>;
}

export function UpdateModal({
  visible,
  stage,
  updateInfo,
  progress,
  whatsNewInfo,
  suppressAutoPopup = false,
  onDownload,
  onInstall,
  onDismissUpdate,
  onDismissWhatsNew,
}: UpdateModalProps) {
  const showUpdatePopup = visible && Boolean(stage && updateInfo) && !suppressAutoPopup;
  const showWhatsNew = Boolean(whatsNewInfo) && !showUpdatePopup && !suppressAutoPopup;

  useEffect(() => {
    if (!showUpdatePopup && !showWhatsNew) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showWhatsNew) onDismissWhatsNew();
        else if (showUpdatePopup) onDismissUpdate();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showUpdatePopup, showWhatsNew, onDismissUpdate, onDismissWhatsNew]);

  const percent = Math.min(100, Math.max(0, Math.round(progress?.percent ?? 0)));
  const speed = formatBytesPerSec(progress?.bytesPerSecond);

  return (
    <>
      {/* Stages 1 & 2: Non-intrusive floating popup card for Update Available / Downloading */}
      <AnimatePresence>
        {showUpdatePopup && updateInfo && (stage === 'available' || stage === 'downloading') && (
          <motion.aside
            key="update-toast-card"
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            aria-live="polite"
            className="fixed bottom-5 right-5 z-50 w-[360px] max-w-[calc(100vw-2.5rem)] rounded-3xl glass-panel border border-amber-400/35 shadow-2xl p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                  {stage === 'downloading' ? (
                    <ArrowDownToLine className="w-4.5 h-4.5 animate-bounce" />
                  ) : (
                    <Sparkles className="w-4.5 h-4.5" />
                  )}
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-zinc-100 leading-tight truncate">
                    {stage === 'downloading'
                      ? `Downloading ${formatVersion(updateInfo.version)}`
                      : `New Version Available: ${formatVersion(updateInfo.version)}`}
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                    {stage === 'downloading'
                      ? speed
                        ? `${percent}% · ${speed}`
                        : `${percent}% completed`
                      : 'A fresh MediaDuck release is ready to download'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onDismissUpdate}
                aria-label="Close update notification"
                className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {stage === 'available' ? (
              <div className="mt-4 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onDownload}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_20px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer"
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  Download Update
                </button>
                <button
                  type="button"
                  onClick={onDismissUpdate}
                  className="px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
                >
                  Later
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
                  <motion.div
                    className="h-full rounded-full bg-amber-400"
                    initial={{ width: 0 }}
                    animate={{ width: `${percent}%` }}
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                  <span>{percent}%</span>
                  <span>{speed ?? 'Downloading...'}</span>
                </div>
              </div>
            )}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Stage 3: Ready to Install Modal with Patch Notes / Changelog */}
      <AnimatePresence>
        {showUpdatePopup && updateInfo && stage === 'downloaded' && (
          <motion.div
            key="update-ready-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
            onClick={onDismissUpdate}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[82vh] flex flex-col rounded-3xl glass-panel border border-amber-400/35 shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-zinc-100 truncate">
                        Update Ready to Install
                      </h3>
                      <span className="md-sketch-badge px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-400/15 text-amber-300 border border-amber-400/35 shrink-0">
                        {formatVersion(updateInfo.version)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {formatReleaseDate(updateInfo.releaseDate)
                        ? `Released ${formatReleaseDate(updateInfo.releaseDate)} · Patch Notes`
                        : 'Patch Notes & Changelog'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDismissUpdate}
                  aria-label="Close"
                  className="p-2 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-5">
                <div className="p-4 rounded-2xl bg-zinc-950/55 border border-white/[0.07]">
                  <ReleaseNotesContent
                    notes={updateInfo.releaseNotes}
                    version={updateInfo.version}
                  />
                </div>
              </div>

              <div className="px-6 py-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <span className="text-[11px] text-zinc-500">
                  Will also install automatically next time you quit MediaDuck.
                </span>
                <div className="flex items-center gap-2.5 ml-auto">
                  <button
                    type="button"
                    onClick={onDismissUpdate}
                    className="px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
                  >
                    Later
                  </button>
                  <button
                    type="button"
                    onClick={onInstall}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_24px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Restart & Update
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Post-Update "What's New" Modal (shown once on startup after a version upgrade) */}
      <AnimatePresence>
        {showWhatsNew && whatsNewInfo && (
          <motion.div
            key="whats-new-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
            onClick={onDismissWhatsNew}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[82vh] flex flex-col rounded-3xl glass-panel border border-amber-400/35 shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-zinc-100 truncate">
                        What&apos;s New in MediaDuck
                      </h3>
                      <span className="md-sketch-badge px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-400/15 text-amber-300 border border-amber-400/35 shrink-0">
                        {formatVersion(whatsNewInfo.version)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {formatReleaseDate(whatsNewInfo.releaseDate)
                        ? `Updated · Released ${formatReleaseDate(whatsNewInfo.releaseDate)}`
                        : 'Patch notes for your newly installed version'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDismissWhatsNew}
                  aria-label="Close"
                  className="p-2 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-5">
                <div className="p-4 rounded-2xl bg-zinc-950/55 border border-white/[0.07]">
                  <ReleaseNotesContent
                    notes={whatsNewInfo.releaseNotes}
                    version={whatsNewInfo.version}
                  />
                </div>
              </div>

              <div className="px-6 py-4 border-t border-white/[0.08] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onDismissWhatsNew}
                  className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold shadow-[0_6px_24px_-6px_rgba(245,158,11,0.55)] transition-all cursor-pointer"
                >
                  Got It
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
