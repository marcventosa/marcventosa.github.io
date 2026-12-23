// Load misc.json and scatter images as a freely floating, overlapping collage

import { getManifest, getCrops, resolveImageSrc, buildSrcset } from './image-helper.js';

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

const DRIFT_BUFFER = 48;
const MAX_VERTICAL_DRIFT = 20;
const MISC_SIZES = '(max-width: 600px) 50vw, 300px';

function baseCardWidth(viewportWidth) {
  if (viewportWidth <= 768) {
    return { base: Math.min(viewportWidth * 0.34, 140), minWidth: 96 };
  }
  if (viewportWidth <= 900) return { base: Math.min(viewportWidth * 0.36, 240), minWidth: 150 };
  return { base: Math.min(viewportWidth * 0.24, 280), minWidth: 180 };
}

function inflateRect(rect, dx, dy) {
  return { left: rect.left - dx, top: rect.top - dy, w: rect.w + dx * 2, h: rect.h + dy * 2 };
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

async function loadMiscImages() {
  if (miscPromise) return miscPromise;

  miscPromise = (async () => {
    const section = document.getElementById('misc-section');
    if (!section) return;

    section.style.position = 'relative';

    try {
      const response = await fetch('misc.json');
      if (!response.ok) return;
      const groups = await response.json();

      const [manifest, crops] = await Promise.all([getManifest(), getCrops()]);

      section.innerHTML = '';

      const mobileHeading = document.createElement('div');
      mobileHeading.className = 'mobile-section-heading';
      mobileHeading.setAttribute('aria-hidden', 'true');
      mobileHeading.textContent = ':~}';
      section.appendChild(mobileHeading);

      const viewportWidth = window.innerWidth;
      const isMobileLayout = viewportWidth <= 768;

      // Cards behave like magnets: overlap is capped at ~35% max so each card
      // stays at least ~65% visible, even while floating. On mobile the whole
      // collage has to fit one viewport, so cards are compact.
      const minScale = isMobileLayout ? 0.6 : 0.7;
      const maxScale = isMobileLayout ? 1.0 : 1.2;

      const styles = getComputedStyle(section);
      const padTop = parseFloat(styles.paddingTop) || 0;
      const padBottom = parseFloat(styles.paddingBottom) || 0;
      const sectionWidth = section.offsetWidth;
      const sectionHeight = section.offsetHeight;

      const placedRects = [];

      const findSpot = (w, h, reachX, leftMaxPx, topMin, topMax) => {
        const MAX_OVERLAP = 0.35;
        let best = null;
        let bestRatio = Infinity;
        for (let attempt = 0; attempt < 600; attempt++) {
          const left = rand(0, leftMaxPx);
          const top = rand(topMin, topMax);
          const inflated = inflateRect({ left, top, w, h }, reachX, MAX_VERTICAL_DRIFT);
          let maxRatio = 0;
          for (const placed of placedRects) {
            const overlap = intersectionArea(inflated, placed.inflated);
            if (overlap > 0) {
              maxRatio = Math.max(maxRatio, overlap / Math.min(w * h, placed.area));
            }
          }
          if (maxRatio < bestRatio) {
            bestRatio = maxRatio;
            best = { left, top };
          }
          if (maxRatio <= MAX_OVERLAP) {
            return best;
          }
        }
        return best;
      };

      groups.forEach((group) => {
        const galleryDiv = document.createElement('div');
        galleryDiv.className = 'misc-mini-gallery';
        galleryDiv.style.position = 'absolute';

        galleryDiv.style.setProperty('--z', String(1 + Math.floor(Math.random() * 20)));
        galleryDiv.style.setProperty('--card-scale', rand(minScale, maxScale).toFixed(2));
        const initialScale = parseFloat(galleryDiv.style.getPropertyValue('--card-scale')) || 1;

        const direction = Math.random() < 0.5 ? -1 : 1;
        const ampX = Math.min(viewportWidth * rand(0.02, 0.05), 120) * direction;
        galleryDiv.style.setProperty('--amp-x', `${ampX.toFixed(1)}px`);

        galleryDiv.style.setProperty('--dy0', `${rand(-20, 20).toFixed(1)}px`);
        galleryDiv.style.setProperty('--dy1', `${rand(-20, 20).toFixed(1)}px`);
        galleryDiv.style.setProperty('--dy2', `${rand(-20, 20).toFixed(1)}px`);
        galleryDiv.style.setProperty('--dy3', `${rand(-20, 20).toFixed(1)}px`);

        const duration = rand(26, 50);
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

        if (group.caption) {
          const caption = document.createElement('div');
          caption.className = 'misc-image-caption';
          caption.textContent = group.caption;
          galleryDiv.appendChild(caption);
        }

        section.appendChild(galleryDiv);

        const cardWidth = galleryDiv.offsetWidth;
        const cardHeight = galleryDiv.offsetHeight;
        const topMin = padTop;
        const topMax = Math.max(topMin, sectionHeight - padBottom - cardHeight - DRIFT_BUFFER);
        const leftMaxPx = Math.max(0, sectionWidth - cardWidth - Math.abs(ampX));

        const spot = findSpot(cardWidth, cardHeight, Math.abs(ampX) / 2, leftMaxPx, topMin, topMax);
        galleryDiv.style.left = `${((spot.left / sectionWidth) * 100).toFixed(2)}%`;
        galleryDiv.style.top = `${((spot.top / sectionHeight) * 100).toFixed(2)}%`;

        placedRects.push({
          inflated: inflateRect(
            { left: spot.left, top: spot.top, w: cardWidth, h: cardHeight },
            Math.abs(ampX) / 2,
            MAX_VERTICAL_DRIFT
          ),
          area: cardWidth * cardHeight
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

        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (group.images.length > 1 && !reducedMotion) {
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
          if ('IntersectionObserver' in window) {
            const cardObserver = new IntersectionObserver(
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
          document.addEventListener('visibilitychange', () => {
            if (document.hidden) stopRotation();
            else if (inView && !rotateTimer) scheduleNext();
          });
        }
      });
    } catch (e) {
      console.error('Could not load misc images:', e);
    }
  })();

  return miscPromise;
}

export { loadMiscImages };

if (window.innerWidth > 768) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadMiscImages);
  } else {
    loadMiscImages();
  }
}
