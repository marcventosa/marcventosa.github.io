// Load misc.json and scatter images as a floating, non-overlapping collage

import { getManifest, getCrops, resolveImageSrc, buildSrcset } from './image-helper.js';
import { isCompact } from './viewport.js';

const rand = (min, max) => Math.random() * (max - min) + min;

// CSS filter for a misc image: bw, contrast, or a hard black/white threshold.
function miscImageFilter(item) {
  if (item.threshold) {
    const t = Math.min(0.99, Math.max(0.01, item.threshold / 100));
    const b = 0.5 / t;
    return `grayscale(1) brightness(${b.toFixed(3)}) contrast(1000)`;
  }
  const parts = [];
  if (item.bw) parts.push('grayscale(1)');
  if (item.contrast != null) parts.push(`contrast(${item.contrast / 100})`);
  else if (item.bw) parts.push('contrast(1.08)');
  return parts.join(' ') || 'none';
}

const DRIFT_BUFFER = 24;
const MISC_SIZES = '(max-width: 600px) 50vw, 300px';

function baseCardWidth(viewportWidth) {
  if (isCompact(viewportWidth)) {
    return { base: Math.min(viewportWidth * 0.34, 140), minWidth: 96 };
  }
  if (viewportWidth <= 900) return { base: Math.min(viewportWidth * 0.36, 240), minWidth: 150 };
  return { base: Math.min(viewportWidth * 0.24, 280), minWidth: 180 };
}

function intersectionArea(a, b) {
  const w = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

// Pre-load placeholder so cards have a stable size before the image loads.
function setPlaceholderAspect(img, entry) {
  const w = entry && entry.w;
  const h = entry && entry.h;
  img.style.aspectRatio = w && h ? `${w} / ${h}` : '5 / 6';
}

// Once the real image is available, render it at its own intrinsic ratio.
// width:100% + height:auto always preserves proportion; object-fit 'contain'
// is a safety net so an image is never stretched or cropped non-uniformly.
function fitImage(img) {
  img.style.aspectRatio = '';
  img.style.objectFit = 'contain';
}

let miscPromise = null;
let miscCleanup = null;
let loadGeneration = 0;

// Desktop motion: cards drift continuously on their own (two superposed sine
// waves per axis + slight tilt) and react to the cursor, while a small
// collision solver keeps their rectangles separated (no overlaps) and inside
// the section. Runs on rAF only while the section is actually visible.
function enableMiscMotion(section, cards, prefersReducedMotion) {
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const twoPi = Math.PI * 2;
  const wave = (t, period, phase) => Math.sin((t / period) * twoPi + phase);

  const EDGE = 6;
  const GAP = 14;

  let targetX = 0;
  let targetY = 0;
  let currentX = 0;
  let currentY = 0;
  let pointerTarget = null;
  let pointerX = 0;
  let pointerY = 0;
  let pointerPrimed = false;
  let strength = 0;
  let strengthTarget = 0;
  let rafId = null;
  let lastTime = 0;

  const isActive = () => {
    if (document.hidden) return false;
    if (document.body.classList.contains('overlay-mode')) {
      return section.classList.contains('open');
    }
    const r = section.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
  };

  const frame = (now) => {
    rafId = null;
    if (!isActive()) return;
    if (!lastTime) lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const t = now / 1000;

    const ease = 1 - Math.exp(-5.5 * dt);
    currentX += (targetX - currentX) * ease;
    currentY += (targetY - currentY) * ease;
    strength += (strengthTarget - strength) * ease;

    if (pointerTarget) {
      if (!pointerPrimed) {
        pointerX = pointerTarget.x;
        pointerY = pointerTarget.y;
        pointerPrimed = true;
      } else {
        const pe = 1 - Math.exp(-7 * dt);
        pointerX += (pointerTarget.x - pointerX) * pe;
        pointerY += (pointerTarget.y - pointerY) * pe;
      }
    }
    if (strengthTarget === 0 && strength < 0.002) {
      strength = 0;
      pointerPrimed = false;
      pointerTarget = null;
    }

    const width = section.clientWidth || window.innerWidth;
    const height = section.clientHeight || window.innerHeight;
    const radius = Math.max(280, Math.min(width, height) * 0.62);

    const positions = cards.map((card) => {
      const el = card.el;
      const left = el.offsetLeft;
      const top = el.offsetTop;
      const w = el.offsetWidth;
      const h = el.offsetHeight;

      const ax =
        card.ampX *
        (0.78 * wave(t, card.periodX, card.phaseX) +
          0.22 * wave(t, card.periodX * 0.47, card.phaseX2));
      const ay =
        card.ampY *
        (0.75 * wave(t, card.periodY, card.phaseY) +
          0.25 * wave(t, card.periodY * 0.53, card.phaseY2));
      const rot =
        card.tilt *
        (0.72 * wave(t, card.periodTilt, card.phaseTilt) +
          0.28 * wave(t, card.periodTilt * 0.41, card.phaseTilt2));

      let dx = ax + currentX * 30 * card.depth;
      let dy = ay + currentY * 20 * card.depth;

      if (pointerTarget && strength > 0.001) {
        const px = pointerX - (left + w / 2);
        const py = pointerY - (top + h / 2);
        const dist = Math.hypot(px, py);
        if (dist < radius && dist > 0.001) {
          const near = 1 - dist / radius;
          const influence = near * near * (3 - 2 * near) * strength;
          dx += (px / dist) * influence * 16;
          dy += (py / dist) * influence * 12;
        }
      }

      const rad = (Math.abs(rot) * Math.PI) / 180;
      const hw = (w * Math.cos(rad) + h * Math.sin(rad)) / 2;
      const hh = (h * Math.cos(rad) + w * Math.sin(rad)) / 2;

      return {
        card,
        el,
        left,
        top,
        w,
        h,
        rot,
        hw,
        hh,
        cx: left + w / 2 + dx,
        cy: top + h / 2 + dy
      };
    });

    // Resolve rectangle overlaps by projecting cards apart along the axis of
    // least penetration, then keep them inside the section bounds.
    for (let iter = 0; iter < 24; iter++) {
      let hadOverlap = false;
      for (let i = 0; i < positions.length; i++) {
        const a = positions[i];
        for (let j = i + 1; j < positions.length; j++) {
          const b = positions[j];
          const dx = b.cx - a.cx;
          const dy = b.cy - a.cy;
          const minX = a.hw + b.hw + GAP;
          const minY = a.hh + b.hh + GAP;
          const ox = minX - Math.abs(dx);
          const oy = minY - Math.abs(dy);
          if (ox > 0.01 && oy > 0.01) {
            hadOverlap = true;
            if (ox < oy) {
              const push = ox / 2;
              const sign = dx >= 0 ? 1 : -1;
              a.cx -= sign * push;
              b.cx += sign * push;
            } else {
              const push = oy / 2;
              const sign = dy >= 0 ? 1 : -1;
              a.cy -= sign * push;
              b.cy += sign * push;
            }
          }
        }
      }
      for (const p of positions) {
        const minX = EDGE + p.hw;
        const maxX = width - EDGE - p.hw;
        p.cx = minX <= maxX ? clamp(p.cx, minX, maxX) : (minX + maxX) / 2;
        const minY = EDGE + p.hh;
        const maxY = height - EDGE - p.hh;
        p.cy = minY <= maxY ? clamp(p.cy, minY, maxY) : (minY + maxY) / 2;
      }
      if (!hadOverlap) break;
    }

    for (const p of positions) {
      let z = p.card.baseZ;
      if (pointerTarget && strength > 0.001) {
        const px = pointerX - p.cx;
        const py = pointerY - p.cy;
        const dist = Math.hypot(px, py);
        if (dist < radius) {
          const near = 1 - dist / radius;
          const influence = near * near * (3 - 2 * near) * strength;
          z += influence * 38;
        }
      }
      const tx = p.cx - (p.left + p.w / 2);
      const ty = p.cy - (p.top + p.h / 2);
      p.el.style.translate = `${tx.toFixed(2)}px ${ty.toFixed(2)}px`;
      p.el.style.rotate = `${p.rot.toFixed(2)}deg`;
      p.el.style.setProperty('--z', String(Math.round(z)));
    }

    rafId = requestAnimationFrame(frame);
  };

  const startLoop = () => {
    if (rafId == null && isActive()) {
      lastTime = 0;
      rafId = requestAnimationFrame(frame);
    }
  };

  section.classList.add('misc-interactive');

  const updatePointer = (clientX, clientY) => {
    const rect = section.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    targetX = clamp((localX / rect.width - 0.5) * 2, -1, 1);
    targetY = clamp((localY / rect.height - 0.5) * 2, -1, 1);
    if (strengthTarget < 0.02) pointerPrimed = false;
    pointerTarget = { x: localX, y: localY };
    strengthTarget = 1;
    startLoop();
  };

  const releasePointer = () => {
    targetX = 0;
    targetY = 0;
    strengthTarget = 0;
    startLoop();
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    updatePointer(e.clientX, e.clientY);
  };
  const onPointerMove = (e) => {
    if (e.pointerType === 'touch' && e.buttons === 0) return;
    updatePointer(e.clientX, e.clientY);
  };
  const onPointerLeave = releasePointer;
  const onPointerUp = (e) => {
    if (e.pointerType !== 'mouse') releasePointer();
  };
  const onPointerCancel = releasePointer;

  section.addEventListener('pointerdown', onPointerDown, { passive: true });
  section.addEventListener('pointermove', onPointerMove, { passive: true });
  section.addEventListener('pointerleave', onPointerLeave);
  section.addEventListener('pointerup', onPointerUp);
  section.addEventListener('pointercancel', onPointerCancel);

  let observer = null;
  if ('MutationObserver' in window) {
    observer = new MutationObserver(startLoop);
    observer.observe(section, { attributes: true, attributeFilter: ['class'] });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('visibilitychange', startLoop);
  window.addEventListener('scroll', startLoop, { passive: true });
  window.addEventListener('resize', startLoop);
  if (!prefersReducedMotion) startLoop();

  return () => {
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    section.removeEventListener('pointerdown', onPointerDown);
    section.removeEventListener('pointermove', onPointerMove);
    section.removeEventListener('pointerleave', onPointerLeave);
    section.removeEventListener('pointerup', onPointerUp);
    section.removeEventListener('pointercancel', onPointerCancel);
    observer?.disconnect();
    document.removeEventListener('visibilitychange', startLoop);
    window.removeEventListener('scroll', startLoop);
    window.removeEventListener('resize', startLoop);
    section.classList.remove('misc-interactive');
  };
}

async function loadMiscImages(force = false) {
  if (miscPromise && !force) return miscPromise;
  if (force) {
    if (miscCleanup) {
      const cleanup = miscCleanup;
      miscCleanup = null;
      cleanup();
    }
    miscPromise = null;
  }

  const generation = ++loadGeneration;
  miscPromise = (async () => {
    const section = document.getElementById('misc-section');
    if (!section) return;

    section.style.position = 'relative';

    try {
      const response = await fetch('misc.json');
      if (!response.ok) return;
      const groups = await response.json();
      if (generation !== loadGeneration) return;

      const [manifest, crops] = await Promise.all([getManifest(), getCrops()]);
      if (generation !== loadGeneration) return;

      section.innerHTML = '';
      const cleanups = [];
      miscCleanup = () => {
        cleanups.forEach((fn) => fn());
        section.classList.remove('misc-interactive');
      };

      const mobileHeading = document.createElement('div');
      mobileHeading.className = 'mobile-section-heading';
      mobileHeading.setAttribute('aria-hidden', 'true');
      mobileHeading.textContent = ':~}';
      section.appendChild(mobileHeading);

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'mobile-misc-back';
      backBtn.textContent = '↑';
      backBtn.setAttribute('aria-label', 'Back to landing page');
      backBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      backBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      section.appendChild(backBtn);

      const viewportWidth = window.innerWidth;
      const isMobileLayout = viewportWidth <= 768;
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const interactiveCards = [];

      // Collage cards never overlap: each one is placed in a free rectangle
      // with a gap, inside the desktop viewport or mobile full-height section.
      const minScale = isMobileLayout ? 0.6 : 0.7;

      const styles = getComputedStyle(section);
      const padTop = parseFloat(styles.paddingTop) || 0;
      const padBottom = parseFloat(styles.paddingBottom) || 0;
      const sectionWidth = section.offsetWidth;
      const sectionHeight = section.offsetHeight;

      const CARD_GAP = isMobileLayout ? 10 : 16;
      const EDGE = 6;
      const placedRects = [];

      const findSpot = (w, h, leftMaxPx, topMin, topMax) => {
        if (leftMaxPx < 0 || topMax < topMin) return null;
        const halfGap = CARD_GAP / 2;
        const fits = (left, top) => {
          const candidate = {
            left: left - halfGap,
            top: top - halfGap,
            w: w + CARD_GAP,
            h: h + CARD_GAP
          };
          for (const placed of placedRects) {
            if (intersectionArea(candidate, placed.gapRect) > 0) return false;
          }
          return true;
        };

        for (let attempt = 0; attempt < 1200; attempt++) {
          const left = rand(0, leftMaxPx);
          const top = rand(topMin, topMax);
          if (fits(left, top)) return { left, top };
        }
        // Deterministic grid fallback for tight viewports.
        const step = 8;
        for (let top = topMin; top <= topMax + 0.01; top += step) {
          for (let left = 0; left <= leftMaxPx + 0.01; left += step) {
            if (fits(left, top)) return { left, top };
          }
        }
        return null;
      };

      groups.forEach((group) => {
        if (!group || !Array.isArray(group.images) || !group.images.length) return;
        const galleryDiv = document.createElement('div');
        galleryDiv.className = 'misc-mini-gallery';
        galleryDiv.style.position = 'absolute';
        cleanups.push(() => {
          galleryDiv.style.translate = '';
          galleryDiv.style.rotate = '';
        });

        galleryDiv.style.setProperty('--z', String(1 + Math.floor(Math.random() * 20)));
        const requestedScale = Number(group.scale);
        const groupScale = Number.isFinite(requestedScale)
          ? Math.min(1.6, Math.max(0.5, requestedScale))
          : 1;
        galleryDiv.style.setProperty('--card-scale', groupScale.toFixed(2));
        let initialScale = groupScale;

        const direction = Math.random() < 0.5 ? -1 : 1;
        const ampX = Math.min(viewportWidth * rand(0.04, 0.085), 150) * direction;
        galleryDiv.style.setProperty('--amp-x', `${ampX.toFixed(1)}px`);
        galleryDiv.style.setProperty('--tilt', `${(rand(0.6, 1.8) * direction).toFixed(2)}deg`);

        galleryDiv.style.setProperty('--dy0', `${rand(-34, 34).toFixed(1)}px`);
        galleryDiv.style.setProperty('--dy1', `${rand(-34, 34).toFixed(1)}px`);
        galleryDiv.style.setProperty('--dy2', `${rand(-34, 34).toFixed(1)}px`);
        galleryDiv.style.setProperty('--dy3', `${rand(-34, 34).toFixed(1)}px`);

        const duration = rand(18, 34);
        galleryDiv.style.setProperty('--float-duration', `${duration.toFixed(1)}s`);
        galleryDiv.style.setProperty('--float-delay', `${(-rand(0, duration)).toFixed(1)}s`);

        const img = document.createElement('img');
        img.className = 'misc-gallery-img';
        img.decoding = 'async';
        img.loading = 'lazy';

        // If a WebP candidate fails, retry the original instead of showing a
        // broken-image icon.
        img.addEventListener('error', () => {
          if (!img.hasAttribute('srcset')) return;
          const fallback = img.getAttribute('src');
          img.removeAttribute('srcset');
          img.removeAttribute('sizes');
          if (!fallback) return;
          img.removeAttribute('src');
          img.src = fallback;
        });

        // Respect natural proportions, capping overly vertical images.
        const firstImg = group.images && group.images[0];
        const firstSrc = firstImg && firstImg.src ? resolveImageSrc(firstImg.src, crops) : null;
        const entry = firstSrc ? manifest[firstSrc] : null;
        setPlaceholderAspect(img, entry);

        galleryDiv.appendChild(img);

        if (group.caption || group.year) {
          const caption = document.createElement('div');
          caption.className = 'misc-image-caption';
          if (group.year) {
            const year = document.createElement('div');
            year.className = 'misc-image-caption-year';
            year.textContent = group.year;
            caption.appendChild(year);
          }
          if (group.caption) {
            const text = document.createElement('div');
            text.className = 'misc-image-caption-text';
            text.textContent = group.caption;
            caption.appendChild(text);
          }
          galleryDiv.appendChild(caption);
        }

        section.appendChild(galleryDiv);

        const topMin = padTop;
        let cardWidth = 0;
        let cardHeight = 0;
        let spot = null;
        for (let shrink = 0; shrink < 8; shrink++) {
          galleryDiv.style.transition = 'none';
          cardWidth = galleryDiv.offsetWidth;
          cardHeight = galleryDiv.offsetHeight;
          galleryDiv.style.transition = '';
          const topMax = Math.max(topMin, sectionHeight - padBottom - cardHeight);
          const leftMaxPx = Math.max(0, sectionWidth - cardWidth - EDGE * 2);
          spot = findSpot(cardWidth, cardHeight, leftMaxPx, topMin, topMax);
          if (spot) {
            spot.left += EDGE;
            break;
          }
          if (initialScale <= Math.max(0.5, minScale * 0.6)) break;
          initialScale = Math.max(0.5, initialScale * 0.9);
          galleryDiv.style.setProperty('--card-scale', initialScale.toFixed(2));
        }
        if (!spot) {
          // Last-resort fallback (should only happen if the viewport cannot
          // fit the cards even shrunk); collision solver will still keep
          // them from overlapping while moving.
          const topMax = Math.max(topMin, sectionHeight - padBottom - cardHeight);
          spot = {
            left: rand(EDGE, Math.max(EDGE, sectionWidth - cardWidth - EDGE)),
            top: rand(topMin, topMax)
          };
        }
        galleryDiv.style.left = `${((spot.left / sectionWidth) * 100).toFixed(2)}%`;
        galleryDiv.style.top = `${((spot.top / sectionHeight) * 100).toFixed(2)}%`;

        placedRects.push({
          gapRect: {
            left: spot.left - CARD_GAP / 2,
            top: spot.top - CARD_GAP / 2,
            w: cardWidth + CARD_GAP,
            h: cardHeight + CARD_GAP
          }
        });

        const tilt = parseFloat(galleryDiv.style.getPropertyValue('--tilt')) || 1;
        interactiveCards.push({
          el: galleryDiv,
          baseZ: parseFloat(galleryDiv.style.getPropertyValue('--z')) || 1,
          depth: rand(0.4, 1.15),
          ampX: Math.abs(ampX) * 0.55,
          ampY: isMobileLayout ? rand(12, 22) : rand(26, 42),
          periodX: duration * rand(0.95, 1.25),
          periodY: duration * rand(0.85, 1.15),
          periodTilt: duration * rand(0.9, 1.3),
          phaseX: rand(0, Math.PI * 2),
          phaseX2: rand(0, Math.PI * 2),
          phaseY: rand(0, Math.PI * 2),
          phaseY2: rand(0, Math.PI * 2),
          phaseTilt: rand(0, Math.PI * 2),
          phaseTilt2: rand(0, Math.PI * 2),
          tilt: isMobileLayout ? tilt * 0.5 : tilt
        });

        let currentIndex = 0;

        const renderImage = () => {
          const imgData = group.images[currentIndex];
          if (!imgData || !imgData.src) return;

          const resolvedSrc = resolveImageSrc(imgData.src, crops);
          const srcset = buildSrcset(manifest, resolvedSrc);

          // Load the responsive WebP candidate (srcset/sizes before src) so the
          // full-size original is never fetched for images that have variants.
          const preload = new Image();
          if (srcset) {
            preload.srcset = srcset;
            preload.sizes = MISC_SIZES;
          }
          preload.onload = () => {
            img.classList.toggle('bw', !!imgData.bw);
            img.alt = group.caption || group.project || '';
            img.style.filter = miscImageFilter(imgData);
            fitImage(img);
            if (srcset) {
              img.srcset = srcset;
              img.sizes = MISC_SIZES;
            } else {
              img.removeAttribute('srcset');
              img.removeAttribute('sizes');
            }
            img.src = resolvedSrc;
          };
          preload.src = resolvedSrc;
        };

        renderImage();

        if (group.images.length > 1 && !prefersReducedMotion) {
          const rescaleToFit = () => {
            // Only shrink the card so it stays within the section (never grow).
            const topPx = (parseFloat(galleryDiv.style.top) / 100) * sectionHeight;
            const availableHeight = sectionHeight - padBottom - topPx - DRIFT_BUFFER;
            const aspect = cardHeight / cardWidth;
            const availableWidth = availableHeight / aspect;
            const { base, minWidth } = baseCardWidth(viewportWidth);
            const targetWidth = base * initialScale;
            if (availableWidth >= targetWidth) return;
            const newScale = Math.max(minWidth / base, availableWidth / base);
            galleryDiv.style.setProperty('--card-scale', Math.min(newScale, initialScale).toFixed(2));
          };

          let rotateTimer = null;
          let inView = false;
          const scheduleNext = () => {
            clearTimeout(rotateTimer);
            rotateTimer = setTimeout(() => {
              rotateTimer = null;
              if (document.hidden || !inView) return;
              currentIndex = (currentIndex + 1) % group.images.length;
              if (Math.random() < 0.5) rescaleToFit();
              renderImage();
              scheduleNext();
            }, rand(2000, 4000));
          };
          const stopRotation = () => {
            clearTimeout(rotateTimer);
            rotateTimer = null;
          };

          // Only rotate cards that are on screen, and pause while the tab is
          // hidden (avoids downloading images the user can't see).
          let cardObserver = null;
          if ('IntersectionObserver' in window) {
            cardObserver = new IntersectionObserver(
              (entries) => {
                entries.forEach((entry) => {
                  inView = entry.isIntersecting;
                  if (inView && !document.hidden) {
                    if (!rotateTimer) scheduleNext();
                  } else {
                    stopRotation();
                  }
                });
              },
              { threshold: 0.01 }
            );
            cardObserver.observe(galleryDiv);
          } else {
            inView = true;
            scheduleNext();
          }
          const onVisibilityChange = () => {
            if (document.hidden) stopRotation();
            else if (inView && !rotateTimer) scheduleNext();
          };
          document.addEventListener('visibilitychange', onVisibilityChange);
          cleanups.push(() => {
            stopRotation();
            cardObserver?.disconnect();
            document.removeEventListener('visibilitychange', onVisibilityChange);
          });
        }
      });

      if (!prefersReducedMotion && interactiveCards.length) {
        const stopMotion = enableMiscMotion(section, interactiveCards, prefersReducedMotion);
        if (typeof stopMotion === 'function') cleanups.push(stopMotion);
      }
    } catch (e) {
      console.error('Could not load misc images:', e);
    }
  })();

  return miscPromise;
}

function reloadMiscImages() {
  return loadMiscImages(true);
}

export { loadMiscImages, reloadMiscImages };

if (!isCompact()) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadMiscImages);
  } else {
    loadMiscImages();
  }
}
