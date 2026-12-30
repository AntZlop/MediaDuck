import { useEffect, useRef } from 'react';

type Direction = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE_SELECTOR = [
  '[data-nav-item="true"]',
  'aside nav button:not(:disabled)',
  'main button:not(:disabled)',
  'main a[href]',
  'main select:not(:disabled)',
  'header button:not(:disabled)',
].join(', ');

function isTypingElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

function getVisibleNavigables(): HTMLElement[] {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const seen = new Set<HTMLElement>();
  const result: HTMLElement[] = [];

  for (const el of nodes) {
    if (seen.has(el)) continue;
    if (el.closest('[data-player-surface="true"]')) continue;
    if (el.offsetParent === null) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) continue;
    // Skip nested action buttons inside already-navigable cards unless specifically focused
    const parentCard = el.parentElement?.closest<HTMLElement>('[data-nav-item="true"]');
    if (parentCard && parentCard !== el && el.tagName === 'BUTTON') continue;

    seen.add(el);
    result.push(el);
  }
  return result;
}

function findNextSpatialTarget(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: Direction
): HTMLElement | null {
  const curRect = current.getBoundingClientRect();
  const cx = curRect.left + curRect.width / 2;
  const cy = curRect.top + curRect.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let secondary = 0;

    if (dir === 'right') {
      if (dx <= 6) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === 'left') {
      if (dx >= -6) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === 'down') {
      if (dy <= 6) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      if (dy >= -6) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    // Strongly favor aligned items in the pressed direction, while allowing cross-section jumps
    const score = primary + secondary * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return best;
}

export function useSpatialNavigation(options: {
  disabled: boolean;
  reduceMotion: boolean;
  onBack: () => void;
}): void {
  const { disabled, reduceMotion, onBack } = options;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (disabled) {
      document.documentElement.removeAttribute('data-spatial-nav');
      return;
    }

    const enableSpatialMode = () => {
      document.documentElement.setAttribute('data-spatial-nav', 'true');
    };

    const disableSpatialMode = () => {
      document.documentElement.removeAttribute('data-spatial-nav');
    };

    const focusEl = (el: HTMLElement) => {
      enableSpatialMode();
      el.focus({ preventScroll: true });
      el.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    };

    const moveDirection = (dir: Direction) => {
      const candidates = getVisibleNavigables();
      if (candidates.length === 0) return;

      const active = document.activeElement as HTMLElement | null;
      if (!active || !candidates.includes(active)) {
        const firstMain =
          candidates.find((c) => Boolean(c.closest('main'))) ?? candidates[0];
        focusEl(firstMain);
        return;
      }

      const next = findNextSpatialTarget(active, candidates, dir);
      if (next) {
        focusEl(next);
      }
    };

    const activateFocused = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) return;
      if (isTypingElement(active)) return;
      enableSpatialMode();
      active.click();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (isTypingElement(document.activeElement)) return;

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveDirection('up');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveDirection('down');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        moveDirection('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        moveDirection('right');
      } else if (e.key === 'Enter') {
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body && active.getAttribute('data-nav-item') === 'true') {
          e.preventDefault();
          activateFocused();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousemove', disableSpatialMode, { passive: true });
    window.addEventListener('mousedown', disableSpatialMode, { passive: true });

    // HTML5 Gamepad API polling (D-Pad / Left Stick, A = select, B = back)
    let rafId = 0;
    let lastDirAt = 0;
    let prevA = false;
    let prevB = false;
    const DEADZONE = 0.55;
    const REPEAT_MS = 185;

    const pollGamepads = () => {
      if (document.hasFocus() && !isTypingElement(document.activeElement)) {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        const pad = pads.find((p) => p && p.connected);
        if (pad) {
          const now = performance.now();
          const axX = pad.axes[0] ?? 0;
          const axY = pad.axes[1] ?? 0;
          const up = Boolean(pad.buttons[12]?.pressed) || axY < -DEADZONE;
          const down = Boolean(pad.buttons[13]?.pressed) || axY > DEADZONE;
          const left = Boolean(pad.buttons[14]?.pressed) || axX < -DEADZONE;
          const right = Boolean(pad.buttons[15]?.pressed) || axX > DEADZONE;

          const dir: Direction | null = up
            ? 'up'
            : down
            ? 'down'
            : left
            ? 'left'
            : right
            ? 'right'
            : null;

          if (dir && now - lastDirAt >= REPEAT_MS) {
            lastDirAt = now;
            moveDirection(dir);
          } else if (!dir) {
            lastDirAt = 0;
          }

          const btnA = Boolean(pad.buttons[0]?.pressed);
          const btnB = Boolean(pad.buttons[1]?.pressed);
          if (btnA && !prevA) {
            activateFocused();
          }
          if (btnB && !prevB) {
            enableSpatialMode();
            onBackRef.current();
          }
          prevA = btnA;
          prevB = btnB;
        }
      }
      rafId = window.requestAnimationFrame(pollGamepads);
    };

    rafId = window.requestAnimationFrame(pollGamepads);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousemove', disableSpatialMode);
      window.removeEventListener('mousedown', disableSpatialMode);
      window.cancelAnimationFrame(rafId);
    };
  }, [disabled, reduceMotion]);
}
