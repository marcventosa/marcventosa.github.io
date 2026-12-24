// Central layout/capability helpers.
// Breakpoint tiers: compact phones (<=768), tablet (769-1024), desktop (>1024).
// Pointer capability is queried separately so touch tablets and touch laptops
// can get touch-friendly behaviour without changing the layout tier.

export const BREAKPOINTS = Object.freeze({ compact: 768, tablet: 1024 });

const finePointerQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
const coarsePointerQuery = window.matchMedia('(pointer: coarse)');

export function getLayoutMode(width = window.innerWidth) {
  if (width <= BREAKPOINTS.compact) return 'compact';
  if (width <= BREAKPOINTS.tablet) return 'tablet';
  return 'desktop';
}

export function isCompact(width = window.innerWidth) {
  return getLayoutMode(width) === 'compact';
}

export function isTablet(width = window.innerWidth) {
  return getLayoutMode(width) === 'tablet';
}

export function isDesktopLayout(width = window.innerWidth) {
  return getLayoutMode(width) === 'desktop';
}

export function isFinePointer() {
  return finePointerQuery.matches;
}

export function isTouchDevice() {
  return (navigator.maxTouchPoints || 0) > 0 || coarsePointerQuery.matches;
}

export function syncViewportClasses() {
  const root = document.documentElement;
  const mode = getLayoutMode();
  const fine = isFinePointer();
  const touch = isTouchDevice();
  ['compact', 'tablet', 'desktop'].forEach((name) => {
    root.classList.toggle(`layout-${name}`, mode === name);
  });
  root.classList.toggle('pointer-fine', fine);
  root.classList.toggle('pointer-coarse', !fine);
  root.classList.toggle('is-touch', touch);
  return { mode, width: window.innerWidth, height: window.innerHeight, fine, touch };
}

let started = false;
let lastMode = null;
let lastFine = null;

export function initViewport() {
  if (started) return;
  started = true;

  const initial = syncViewportClasses();
  lastMode = initial.mode;
  lastFine = initial.fine;

  const update = () => {
    const next = syncViewportClasses();
    if (next.mode === lastMode && next.fine === lastFine) return;
    const previousMode = lastMode;
    const previousFine = lastFine;
    lastMode = next.mode;
    lastFine = next.fine;
    window.dispatchEvent(
      new CustomEvent('viewportchange', {
        detail: { ...next, previousMode, previousFine }
      })
    );
  };

  window.addEventListener('resize', update, { passive: true });
  window.addEventListener('orientationchange', update, { passive: true });
  finePointerQuery.addEventListener?.('change', update);
  coarsePointerQuery.addEventListener?.('change', update);
}

initViewport();
