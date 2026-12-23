import { getManifest, getCrops, resolveImageSrc, buildSrcset } from './image-helper.js';
import { getLang, initLangToggle } from './i18n.js';

const GALLERY_SIZES = '(max-width: 768px) 100vw, 70vw';
// Negative line drawings (CAD) lose their fine lines when downscaled, so they
// ask the browser for the largest WebP variant on desktop.
const NEGATIVE_GALLERY_SIZES = '(max-width: 768px) 100vw, 140vw';
const COPY_WIDTH = 'min(24vw, 300px)';
const COPY_COL_GAP = '1rem';

// Older Safari / Android browsers read theme-color; Safari 26+ also samples
// opaque fixed elements at the viewport edges (see .negative-edge below).
function setThemeColor(color) {
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    (document.head || document.documentElement).appendChild(meta);
  }
  if (meta.getAttribute('content') === color) return;
  const next = meta.cloneNode(false);
  next.setAttribute('content', color);
  meta.parentNode.replaceChild(next, meta);
}

let negativeEdgeStrips = null;

function ensureNegativeEdgeStrips() {
  if (negativeEdgeStrips) return;
  const top = document.createElement('div');
  top.className = 'negative-edge negative-edge--top';
  top.setAttribute('aria-hidden', 'true');
  const bottom = document.createElement('div');
  bottom.className = 'negative-edge negative-edge--bottom';
  bottom.setAttribute('aria-hidden', 'true');
  document.body.append(top, bottom);
  negativeEdgeStrips = { top, bottom };
}

// Keep the mobile negative field in sync with the scroll geometry: root black
// + status bar strip only when the negative fills the top edge; bottom strip
// whenever the negative reaches the bottom edge (even while peeking at the
// white landing above it). This avoids dark status-bar text on the white menu
// and gives Safari an opaque fixed strip to tint its toolbars with.
export function syncMobileNegativeSurface() {
  const mobile = window.innerWidth <= 768;
  const activeSection = document.querySelector('.project-section.mobile-active-project');
  const isNegative =
    mobile && !!activeSection && activeSection.classList.contains('has-negative');

  let topIsProject = false;
  let bottomIsProject = false;
  if (isNegative) {
    const landing = document.getElementById('home');
    const landingHeight = landing ? landing.offsetHeight : window.innerHeight;
    const y = window.scrollY;
    const viewportHeight =
      (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    topIsProject = y >= landingHeight - 1;
    bottomIsProject = y + viewportHeight > landingHeight + 1;
    if (topIsProject || bottomIsProject) ensureNegativeEdgeStrips();
  }

  const root = document.documentElement;
  const body = document.body;
  root.classList.toggle('mobile-negative-active', topIsProject);
  body.classList.toggle('mobile-negative-active', topIsProject);
  root.classList.toggle('mobile-negative-top', topIsProject);
  body.classList.toggle('mobile-negative-top', topIsProject);
  root.classList.toggle('mobile-negative-bottom', bottomIsProject);
  body.classList.toggle('mobile-negative-bottom', bottomIsProject);
  setThemeColor(topIsProject ? '#000000' : '#ffffff');
}

function protectGalleryImage(image) {
  if (!(image instanceof HTMLImageElement)) return;

  image.draggable = false;
  image.addEventListener('dragstart', (event) => event.preventDefault());
  // Block the OS menu but offer a save that uses the project-N filename.
  const saveWithName = (event) => {
    event.preventDefault();
    downloadGalleryImage(image);
  };
  image.oncontextmenu = saveWithName;
  image.addEventListener('contextmenu', saveWithName);
}

// Trigger a download of the image's current (largest loaded) source, named
// "<project>-<n>". Uses a temporary same-origin <a download>.
function downloadGalleryImage(img) {
  const src = img.currentSrc || img.src || img.dataset.src;
  if (!src) return;
  const name = img.dataset.downloadName || (img.alt || 'image');
  const ext = (String(src).match(/\.(jpe?g|png|webp)$/i) || ['.jpg'])[0];
  const a = document.createElement('a');
  a.href = src;
  a.download = name + ext;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Public download name for a gallery image: "<project>-<n>" (1-based, in
// gallery order), with dual images suffixed "-a"/"-b". The real file on disk
// is untouched; this only affects the name the browser uses on save/download.
function downloadName(projectId, index, slot) {
  const base = `${projectId}-${index}`;
  return slot != null ? `${base}${slot === 0 ? 'a' : 'b'}` : base;
}

function applyDownloadName(img, name) {
  img.dataset.downloadName = name;
  img.setAttribute('download', name);
}

// Build the CSS filter for an image from its per-entry options.
// - bw        → grayscale
// - contrast  → contrast() around the original (100 = unchanged)
// - threshold → hard black/white cut-off (handy for scanned line plans):
//   pixels darker than the threshold become pure black, the rest pure white.
//   Implemented as an extreme contrast step: grayscale → brightness (places the
//   knee at the threshold luminance) → huge contrast snaps each pixel to 0/1.
// - negative  → invert the black & white result (pure photographic negative).
// - negativeBrightness → lift the whites after inversion; useful for fine CAD
//   lines that get visually thinner when they become white on black.
function imageFilter(item) {
  const boost = item.negative && item.negativeBrightness
    ? `brightness(${(item.negativeBrightness / 100).toFixed(2)})`
    : '';
  if (item.threshold) {
    const t = Math.min(0.99, Math.max(0.01, item.threshold / 100));
    const b = 0.5 / t;
    const filter = `grayscale(100%) brightness(${b.toFixed(3)}) contrast(1000)`;
    return item.negative ? `${filter} invert(1)${boost ? ` ${boost}` : ''}` : filter;
  }
  const parts = [];
  if (item.negative && item.negativeColor) {
    // Colour-preserving negative: invert lightness, then rotate the hue back
    // so the image keeps approximately its original colours.
    if (item.contrast != null) parts.push(`contrast(${item.contrast}%)`);
    parts.push('invert(1)', 'hue-rotate(180deg)');
    if (boost) parts.push(boost);
    return parts.join(' ');
  }
  if (item.bw || item.negative) parts.push('grayscale(100%)');
  if (item.contrast != null) parts.push(`contrast(${item.contrast}%)`);
  if (item.negative) {
    parts.push('invert(1)');
    if (boost) parts.push(boost);
  }
  return parts.join(' ') || null;
}

// The non-negative part of an entry's filter. It is the base image shown under
// a negative crossfade when the pointer is on the left (original) side.
function baseFilter(item) {
  if (item.threshold) {
    const t = Math.min(0.99, Math.max(0.01, item.threshold / 100));
    const b = 0.5 / t;
    return `grayscale(100%) brightness(${b.toFixed(3)}) contrast(1000)`;
  }
  const parts = [];
  if (item.bw) parts.push('grayscale(100%)');
  if (item.contrast != null) parts.push(`contrast(${item.contrast}%)`);
  return parts.join(' ') || null;
}

// Duplicate of a negative image carrying the full negative filter. It sits
// exactly over the original and crossfades with it, so the image and the field
// fade in/out as one scene (see css/negative.css).
function createNegativeOverlay(img, item) {
  const overlay = img.cloneNode(true);
  overlay.classList.add('negative-overlay');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.alt = '';
  overlay.draggable = false;
  overlay.style.maxWidth = 'none';
  overlay.style.maxHeight = 'none';
  overlay.style.filter = imageFilter(item) || '';
  overlay.__original = img;
  return overlay;
}

// Sample the negative's background colour so the field can share its tone.
// This keeps the image-field transition seamless without going back to pure
// black. Uses the same CSS filter in a canvas.
function negativeBackgroundColor(img, filter) {
  if (!img || !img.complete || !img.naturalWidth) return null;
  try {
    const size = 16;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.filter !== 'string') return null;
    ctx.filter = filter || 'none';
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    // Use the dominant colour (background) rather than an average: CAD sheets
    // have drawings near the edges, and averaging would pull the tone away from
    // the actual paper/background.
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = `${r >> 4},${g >> 4},${b >> 4}`;
      let entry = buckets.get(key);
      if (!entry) {
        entry = { r: 0, g: 0, b: 0, n: 0 };
        buckets.set(key, entry);
      }
      entry.r += r;
      entry.g += g;
      entry.b += b;
      entry.n++;
    }

    let best = null;
    for (const entry of buckets.values()) {
      if (!best || entry.n > best.n) best = entry;
    }
    return best
      ? `rgb(${Math.round(best.r / best.n)}, ${Math.round(best.g / best.n)}, ${Math.round(best.b / best.n)})`
      : null;
  } catch {
    return null;
  }
}

// Append text to a node, turning $...$ into <em>, **...** into <strong> and
// __...__ into <u>. Nested spans are supported recursively.
function appendFormattedText(parent, text) {
  const source = String(text ?? '');
  const re = /\*\*([^*]+)\*\*|\$([^$]+)\$|__([^_]+)__/g;
  let last = 0;
  let match;
  while ((match = re.exec(source))) {
    if (match.index > last) {
      parent.appendChild(document.createTextNode(source.slice(last, match.index)));
    }
    const tag = match[1] != null ? 'strong' : match[2] != null ? 'em' : 'u';
    const inner = match[1] ?? match[2] ?? match[3];
    const el = document.createElement(tag);
    appendFormattedText(el, inner);
    parent.appendChild(el);
    last = re.lastIndex;
  }
  if (last < source.length) {
    parent.appendChild(document.createTextNode(source.slice(last)));
  }
}

function buildTextBlock({ title = '', subtitle = '', body = '', align = 'center' } = {}) {
  if (!title && !subtitle && !body) return null;

  const textWrap = document.createElement('div');
  textWrap.className = 'gallery-side-copy';
  textWrap.dataset.align = align;

  const cols = document.createElement('div');
  cols.className = 'gallery-text-columns';

  if (title) {
    const titleEl = document.createElement('div');
    titleEl.className = 'gallery-text-title';
    appendFormattedText(titleEl, title);
    cols.appendChild(titleEl);
  }

  if (subtitle) {
    const subEl = document.createElement('div');
    subEl.className = 'gallery-text-subtitle';
    appendFormattedText(subEl, subtitle);
    cols.appendChild(subEl);
  }

  let paragraphs = [];
  let totalChars = 0;

  if (body) {
    const rawParagraphs = Array.isArray(body) ? body : String(body).split(/\n+/);
    paragraphs = rawParagraphs.map((p) => p.trim()).filter(Boolean);
    totalChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
  }

  const useColumns = paragraphs.length >= 4 || totalChars > 2000;
  if (useColumns) cols.classList.add('gallery-text-columns--two');

  paragraphs.forEach((paragraph) => {
    const p = document.createElement('p');
    p.className = 'gallery-text';
    appendFormattedText(p, paragraph);
    cols.appendChild(p);
  });

  textWrap.appendChild(cols);
  return textWrap;
}

// Optional "peu de foto": a short line under the image. It is stored on the
// gallery entry as `caption` (Catalan) and `captionEn` (English) and is
// independent from the linked text fragments (title/subtitle/body).
function resolveCaption(item) {
  if (!item) return '';
  const ca = typeof item.caption === 'string' ? item.caption.trim() : '';
  const en = typeof item.captionEn === 'string' ? item.captionEn.trim() : '';
  return getLang() === 'en' ? (en || ca) : (ca || en);
}

function buildCaption(text) {
  const caption = document.createElement('figcaption');
  caption.className = 'gallery-caption';
  appendFormattedText(caption, text);
  return caption;
}

// Prepare an image for deferred loading: store src/srcset in data-* attrs.
function prepareImage(img, src, manifest, sizes = GALLERY_SIZES) {
  img.decoding = 'async';
  img.dataset.src = src;
  const srcset = buildSrcset(manifest, src);
  if (srcset) {
    img.dataset.srcset = srcset;
    img.dataset.sizes = sizes;
  }
}

// If a responsive candidate fails (missing/unsupported WebP), fall back to the
// original source instead of leaving a broken-image icon.
function bindImageFallback(img) {
  if (img.__fallbackBound) return;
  img.__fallbackBound = true;
  img.addEventListener('error', () => {
    if (!img.hasAttribute('srcset')) return;
    const fallback = img.dataset.src || img.getAttribute('src');
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    if (!fallback) return;
    img.removeAttribute('src');
    img.src = fallback;
  });
}

// Activate an image (set real src/srcset) when its slide becomes visible.
function activateImage(img) {
  if (!img || img.dataset.activated) return;
  img.dataset.activated = '1';
  bindImageFallback(img);
  // srcset/sizes first: otherwise Safari may fetch the full-size original.
  if (img.dataset.srcset) img.srcset = img.dataset.srcset;
  if (img.dataset.sizes) img.sizes = img.dataset.sizes;
  if (img.dataset.src) img.src = img.dataset.src;
}

// Negative overlay clones are only shown on desktop; on mobile they are hidden
// by CSS, so skip downloading/decoding a second copy of the image.
function activateSlideImage(img, priority = 'low') {
  if (!img) return;
  if (window.innerWidth <= 768 && img.classList.contains('negative-overlay')) return;
  if ('fetchPriority' in img) img.fetchPriority = priority;
  activateImage(img);
  if (typeof img.decode === 'function') img.decode().catch(() => {});
}

// Parse a text block: a single "/" separates the header (title + subtitle)
// from the actual text body. Header format: "*title*" + optional subtitle
// text, where the subtitle's first line is the workshop name (untranslated)
// and its remaining lines are the project purpose (translated).
function parseTextBlock(block) {
  let header = block;
  let body = '';
  const sep = block.indexOf('/');
  if (sep !== -1) {
    header = block.slice(0, sep);
    body = block.slice(sep + 1);
  }

  let title = '';
  let subtitle = '';
  const match = header.match(/\*([^*]+)\*/);
  if (match) {
    title = match[1].trim();
    subtitle = header.replace(/\*[^*]+\*/, '').trim();
  } else {
    subtitle = header.trim();
  }

  return { title, subtitle, body: body.trim() };
}

// Resolve a text reference (label "text1"/"text2", inline string, or inline object)
// into a { title, subtitle, body } object. Labels are looked up in the texts map.
function resolveText(textFragment, texts) {
  if (!textFragment) return null;

  if (typeof textFragment === 'string') {
    const label = textFragment.trim().toLowerCase();
    if (/^text\d+$/.test(label)) {
      const block = texts[label];
      if (!block) return null;
      const { title, subtitle, body } = typeof block === 'object' ? block : parseTextBlock(block);
      return { title: title || '', subtitle: subtitle || '', body: body || '' };
    }
    return { title: '', subtitle: '', body: textFragment };
  }

  if (typeof textFragment === 'object') {
    return {
      title: textFragment.title || textFragment.firstWord || '',
      subtitle: textFragment.subtitle || '',
      body: textFragment.body || textFragment.text || ''
    };
  }

  return null;
}

function applyImageLayout(slide, item, projectLayout = {}, imageHeight = null, texts = {}, manifest = null) {
  const itemLayout = item.layout || {};
  const layout = { ...projectLayout, ...itemLayout };
  const mode = layout.cover || layout.mode || 'default';
  const align = layout.align || item.align || 'center';
  const textFragment = layout.text || item.text || null;

  const image = slide.querySelector('img');
  if (!image) return;

  const resolvedText = resolveText(textFragment, texts);
  const captionText = resolveCaption(item);
  const textSide = layout.textSide || item.textSide || (resolvedText ? 'right' : 'center');
  const isSideBySide = mode === 'portrait' || mode === 'large' || !!resolvedText;

  if (isSideBySide) {
    slide.innerHTML = '';
    slide.classList.add('gallery-slide--portrait');
    if (align === 'left') slide.classList.add('gallery-slide--left');
    if (textSide === 'right') slide.classList.add('gallery-slide--text-right');
    if (textSide === 'left') slide.classList.add('gallery-slide--text-left');

    const isMobile = window.innerWidth <= 768;

    // Tall (portrait) images should be bound by height, not by the narrow
    // column width, so they fill --portrait-h instead of leaving margins.
    const entry = (manifest && item.src && !Array.isArray(item.src)) ? manifest[item.src] : null;
    const isTallImg = entry && entry.h > entry.w;

    // imageHeight (0-100) maps to viewport height via the --portrait-h variable.
    // Always set --portrait-h — even without an explicit imageHeight — so the
    // CSS fallback can't override the default. Slides with side text get a
    // taller default image (the text sits beside it), plain slides a shorter one.
    const effImageHeight = imageHeight != null ? imageHeight : (resolvedText ? 88 : 60);
    slide.style.setProperty('--portrait-h', `${effImageHeight}${isMobile ? 'dvh' : 'vh'}`);

    const inner = document.createElement('div');
    inner.className = 'gallery-slide-content';
    if (isMobile) inner.style.width = '100%';
    inner.style.gap = isMobile ? '0.8rem' : 'clamp(1.5rem, 2vw, 3rem)';

    const mediaWrap = document.createElement(captionText ? 'figure' : 'div');
    mediaWrap.className = 'gallery-slide-media';
    if (captionText) {
      mediaWrap.classList.add('gallery-slide-media--captioned');
    }
    mediaWrap.appendChild(image);

    image.style.width = isMobile ? '100%' : 'auto';
    image.style.height = 'auto';
    image.style.maxWidth = isMobile ? '100vw' : (isTallImg ? 'none' : 'min(70vw, 820px)');
    image.style.objectFit = 'contain';
    image.style.objectPosition = 'center';
    if (!isMobile && isTallImg) slide.classList.add('gallery-slide--img-tall');

    if (captionText) mediaWrap.appendChild(buildCaption(captionText));
    inner.appendChild(mediaWrap);

    if (resolvedText) {
      const textBlock = buildTextBlock({
        title: resolvedText.title,
        subtitle: resolvedText.subtitle,
        body: resolvedText.body,
        align: textSide === 'center' ? 'center' : 'left'
      });

      if (textBlock) {
        const hasColumns = textBlock.querySelector('.gallery-text-columns--two');
        const blockWidth = hasColumns && !isMobile
          ? `calc(${COPY_WIDTH} * 2 + ${COPY_COL_GAP})`
          : COPY_WIDTH;
        textBlock.style.width = isMobile ? '100%' : blockWidth;
        textBlock.style.maxWidth = '100%';
        textBlock.style.minWidth = '0';
        textBlock.style.gap = '0.2rem';
        textBlock.style.margin = '0';
        inner.appendChild(textBlock);
      }
    }

    slide.appendChild(inner);
    slide.classList.add('gallery-slide--custom');
    return;
  }

  if (!slide.contains(image)) {
    slide.appendChild(image);
  }
}

let projectsCache = null;
let slideStyleInjected = false;

function injectSlideStyle() {
  if (slideStyleInjected) return;
  slideStyleInjected = true;
  const style = document.createElement('style');
  style.textContent = `
    .gallery-slide {
      transition: none !important;
      animation: none !important;
    }
    .gallery-slide.active {
      transition: opacity 0.5s ease !important;
    }
  `;
  document.head.appendChild(style);
}

async function fetchProjects() {
  if (!projectsCache) {
    const response = await fetch('projects.json');
    projectsCache = await response.json();
  }
  return projectsCache;
}

// Generate the desktop nav project links from projects.json, skipping hidden
// projects. This avoids a "flicker" (links appearing then hiding) and never
// leaves a blank line for hidden projects.
let navReady = null;
function ensureProjectNav() {
  if (!navReady) {
    navReady = (async () => {
      const projects = await fetchProjects();
      const miscLink = document.getElementById('misc-nav-link');
      if (!miscLink) return;
      const frag = document.createDocumentFragment();
      for (const p of projects) {
        if (p.hidden) continue;
        const a = document.createElement('a');
        a.className = 'nav-link';
        a.dataset.section = p.id;
        a.textContent = p.label || p.id.toUpperCase();
        frag.appendChild(a);
        frag.appendChild(document.createElement('br'));
      }
      miscLink.before(frag);
    })();
  }
  return navReady;
}

// Load a project's text and split into labelled blocks (text1, text2, ...)
// separated by "//" in the file. Language-aware: uses text.txt (Catalan) or
// text.en.txt (English), falling back to Catalan if the English file is missing.
const textsCache = new Map();

async function loadProjectTexts(projectId, lang = getLang()) {
  const cacheKey = `${projectId}_${lang}`;
  if (textsCache.has(cacheKey)) return textsCache.get(cacheKey);

  const candidates =
    lang === 'en'
      ? [`images/${projectId}/text.en.txt`, `images/${projectId}/text.txt`]
      : [`images/${projectId}/text.txt`];

  for (const url of candidates) {
    try {
      const response = await fetch(url);
      if (!response.ok) continue;
      const content = (await response.text()).replace(/\r\n?/g, '\n');
      if (content.trim().startsWith('<') || content.includes('<!DOCTYPE')) continue;

      const texts = {};
      content
        .split('//')
        .map((block) => block.trim())
        .filter((block) => block)
        .forEach((block, i) => {
          texts[`text${i + 1}`] = parseTextBlock(block);
        });
      textsCache.set(cacheKey, texts);
      return texts;
    } catch (e) {
      // try next candidate
    }
  }

  textsCache.set(cacheKey, {});
  return {};
}

// Warm the lightweight data caches (projects.json, manifest, text files) so
// tapping a project on mobile renders immediately. No images are prefetched.
let prefetchPromise = null;

function prefetchMobileProjectData(lang = getLang()) {
  if (prefetchPromise) return prefetchPromise;

  prefetchPromise = (async () => {
    try {
      const projects = await fetchProjects();
      await getManifest();
      const languages = new Set([lang]);
      if (lang === 'en') languages.add('en');
      const loaders = [];
      for (const project of projects) {
        for (const l of languages) {
          if (textsCache.has(`${project.id}_${l}`)) continue;
          loaders.push(loadProjectTexts(project.id, l));
        }
      }
      await Promise.all(loaders);
    } catch (e) {
      console.error('Could not prefetch project data:', e);
    }
  })();

  return prefetchPromise;
}

function attachGalleryNavigation(section, gallery) {
  let currentIndex = 0;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let touchIntent = null;
  let touchInCopy = false;
  let suppressClickUntil = 0;
  let suppressNextClick = false;
  let suppressClickTimer = null;

  const REVEAL_CLASS = 'mobile-text-revealed';

  function slidesList() {
    return gallery.querySelectorAll('.gallery-slide');
  }

  let negativeFrame = 0;

  // Place each negative overlay exactly over its original image. It stays
  // hidden until it has a real box, so it can never flash in the corner.
  function positionNegativeOverlays(slide) {
    if (!slide) return;
    slide.querySelectorAll('.negative-overlay').forEach((overlay) => {
      const original = overlay.__original;
      if (!original) return;
      const w = original.offsetWidth;
      const h = original.offsetHeight;
      if (!w || !h) return;
      overlay.style.left = `${original.offsetLeft}px`;
      overlay.style.top = `${original.offsetTop}px`;
      overlay.style.width = `${w}px`;
      overlay.style.height = `${h}px`;
      overlay.classList.add('negative-overlay-ready');
    });
  }

  // Size the grained field from the image's real footprint: it starts at the
  // image's left edge and runs to the right edge of the viewport. A wide image
  // grows the field; a narrow one leaves white space on the left for copy.
  function measureNegativeBackground() {
    if (!section.classList.contains('has-negative')) return;
    const slide = slidesList()[currentIndex];
    if (!slide) return;

    positionNegativeOverlays(slide);

    // Keep the sampled image background on the section for reference. The
    // field itself is pure black + grain; the negative is lighten-blended over
    // it, so image and field share one tone throughout the fade.
    const overlay = slide.querySelector('img.negative-overlay');
    const original = overlay?.__original;
    if (overlay && original) {
      if (!overlay.__negativeBg) {
        const sampled = negativeBackgroundColor(original, overlay.style.filter);
        if (sampled) overlay.__negativeBg = sampled;
      }
      if (overlay.__negativeBg) {
        section.style.setProperty('--negative-bg', overlay.__negativeBg);
      }
    }

    let left = Infinity;
    slide.querySelectorAll('img').forEach((img) => {
      const rect = img.getBoundingClientRect();
      if (rect.width > 0) left = Math.min(left, rect.left);
    });
    if (!Number.isFinite(left)) return;

    // Black breathing room to the left of the image, controlled per entry in
    // the admin (0 = the strip starts exactly at the image edge).
    const marginVw = parseFloat(slide.dataset.negativeMargin || '0');
    const margin = (window.innerWidth * (Number.isFinite(marginVw) ? marginVw : 0)) / 100;
    const stripLeft = Math.max(0, left - margin);

    section.style.setProperty('--negative-left', `${stripLeft}px`);
    section.classList.add('negative-measured');

    // If an unusually wide image reaches the left name column, the site name
    // must flip to white too (it would otherwise be dark on black).
    const nameColumn = document.querySelector('.header-left');
    const nameRight = nameColumn ? nameColumn.getBoundingClientRect().right : 0;
    section.classList.toggle('negative-covers-name', stripLeft < nameRight);
  }

  function scheduleNegativeMeasure() {
    cancelAnimationFrame(negativeFrame);
    // Measure once synchronously so the strip starts its fade in the same
    // frame as the incoming slide, then again after paint for late images.
    measureNegativeBackground();
    negativeFrame = requestAnimationFrame(measureNegativeBackground);
  }

  // A negative slide paints the area behind the image black and flips the
  // right-hand navigation to white (see css/negative.css). Keep that state in
  // sync with the slide currently on screen.
  function syncNegativeState() {
    const slide = slidesList()[currentIndex];
    const isNegative = !!slide && slide.dataset.negative === '1';
    section.classList.toggle('has-negative', isNegative);
    section.classList.remove('negative-hover-off');
    if (section.classList.contains('open')) {
      document.body.classList.toggle('negative-scene', isNegative);
    }
    // Mobile: paint the root (safe areas + rubber-band overscroll) with the
    // negative field so iOS never flashes white around a negative slide.
    if (window.innerWidth <= 768 && section.classList.contains('mobile-active-project')) {
      syncMobileNegativeSurface();
    }
    if (isNegative) {
      scheduleNegativeMeasure();
    } else {
      section.classList.remove('negative-measured', 'negative-covers-name');
    }
  }

  // On desktop, the negative scene is a hover state: the right half (the
  // "next" click zone) shows the negative, the left half shows the original.
  // Moving right to advance therefore reveals it automatically.
  const hoverCapable = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function setNegativeHoverFromPointer(clientX) {
    if (!hoverCapable || !section.classList.contains('has-negative')) {
      section.classList.remove('negative-hover-off');
      return;
    }
    const rect = section.getBoundingClientRect();
    const midpoint = rect.left + rect.width / 2;
    section.classList.toggle('negative-hover-off', clientX < midpoint);
  }

  // On mobile, a slide with side copy has its text revealed one gesture after
  // the image (overlaid, faded in). Desktop never reveals, so this is a no-op
  // there and the existing desktop behavior is preserved.
  function hasRevealableText(slide) {
    return window.innerWidth <= 768 && !!slide.querySelector('.gallery-side-copy');
  }

  function isRevealed(slide) {
    return slide.classList.contains(REVEAL_CLASS);
  }

  // Keep long overlaid copy below the fixed project bar; if it still does not
  // fit, it becomes a scrollable block instead of overlapping the top bar.
  function fitMobileCopy(slide) {
    if (!slide) return;
    const copy = slide.querySelector('.gallery-side-copy');
    if (!copy) return;
    copy.style.removeProperty('--copy-max-height');
    copy.classList.remove('copy-scroll');
    if (window.innerWidth > 768) return;

    const rect = copy.getBoundingClientRect();
    if (!rect.height) return;
    const section = slide.closest('.project-section, #misc-section');
    const heading = section ? section.querySelector('.mobile-section-heading') : null;
    const headingBottom = heading ? heading.getBoundingClientRect().bottom : 0;
    const limit = Math.max(74, headingBottom + 12);
    if (rect.top < limit) {
      copy.style.setProperty(
        '--copy-max-height',
        `${Math.max(160, Math.floor(rect.bottom - limit))}px`
      );
      copy.classList.add('copy-scroll');
    }
  }

  function clearMobileCopy(slide) {
    if (!slide) return;
    slide.querySelectorAll('.gallery-side-copy').forEach((copy) => {
      copy.style.removeProperty('--copy-max-height');
      copy.classList.remove('copy-scroll');
    });
  }

  function activateSlideAt(index) {
    const slides = slidesList();
    if (!slides.length) return;
    const slide = slides[index];
    if (!slide) return;
    const priority = index === currentIndex ? 'high' : 'low';
    slide.querySelectorAll('img').forEach((img) => activateSlideImage(img, priority));
  }

  // Two-step navigation on mobile: the first forward gesture reveals the text
  // belonging to the current image; only the next gesture advances. Backward
  // reverses (hide the text, then go to the previous image).
  function navigateSlides(direction) {
    const slides = slidesList();
    if (!slides.length) return;

    const currentSlide = slides[currentIndex];
    if (hasRevealableText(currentSlide)) {
      if (direction === 'next' && !isRevealed(currentSlide)) {
        currentSlide.classList.add(REVEAL_CLASS);
        requestAnimationFrame(() => fitMobileCopy(currentSlide));
        activateSlideAt(currentIndex);
        return;
      }
      if (direction === 'prev' && isRevealed(currentSlide)) {
        currentSlide.classList.remove(REVEAL_CLASS);
        return;
      }
    }

    slides.forEach((slide) => {
      slide.classList.remove('active');
      slide.classList.remove(REVEAL_CLASS);
      slide.removeAttribute('data-enter');
      slide.style.transform = '';
      slide.style.opacity = '';
      clearMobileCopy(slide);
    });

    if (direction === 'next') {
      currentIndex = (currentIndex + 1) % slides.length;
    } else if (direction === 'prev') {
      currentIndex = (currentIndex - 1 + slides.length) % slides.length;
    }

    const nextSlide = slides[currentIndex];
    if (direction === 'next' || direction === 'prev') {
      nextSlide.dataset.enter = direction;
    }
    nextSlide.classList.add('active');
    activateSlideAt(currentIndex);
    syncNegativeState();

    // Preload adjacent slides for smooth transitions.
    activateSlideAt((currentIndex + 1) % slides.length);
    activateSlideAt((currentIndex - 1 + slides.length) % slides.length);

    // A new slide starts at the top of its project on mobile (a tall text
    // slide may have scrolled the page down before swiping). The landing sits
    // above the project, so align to the section, never to the document top.
    if (window.innerWidth <= 768) {
      requestAnimationFrame(() => {
        if (window.innerWidth > 768) return;
        const sectionTop = section.getBoundingClientRect().top + window.scrollY;
        if (Math.abs(window.scrollY - sectionTop) < 2) return;
        const root = document.documentElement;
        const previous = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto';
        window.scrollTo(0, sectionTop);
        root.style.scrollBehavior = previous;
      });
    }
  }

  function resetGallery() {
    const slides = slidesList();
    if (!slides.length) return;
    slides.forEach((slide) => {
      slide.classList.remove('active');
      slide.classList.remove(REVEAL_CLASS);
      slide.removeAttribute('data-enter');
      slide.style.transform = '';
      slide.style.opacity = '';
      clearMobileCopy(slide);
    });
    currentIndex = 0;
    slides[0].classList.add('active');
    activateSlideAt(0);
    syncNegativeState();
  }

  gallery._resetGallery = resetGallery;

  section.addEventListener('click', (event) => {
    // On mobile, only a scrollable long-copy block catches taps (so the user
    // can scroll/select inside it). Normal revealed copy still advances.
    if (window.innerWidth <= 768) {
      if (event.target.closest && event.target.closest('.gallery-side-copy.copy-scroll')) return;
      if (suppressNextClick) {
        suppressNextClick = false;
        clearTimeout(suppressClickTimer);
        return;
      }
      if (performance.now() < suppressClickUntil) return;
    }

    setNegativeHoverFromPointer(event.clientX);

    const sectionRect = section.getBoundingClientRect();
    const clickX = event.clientX;
    const midpoint = sectionRect.left + sectionRect.width / 2;

    if (clickX < midpoint) {
      navigateSlides('prev');
    } else {
      navigateSlides('next');
    }
  });

  // The hover state follows the pointer side while the project is open.
  if (hoverCapable) {
    section.addEventListener('pointermove', (event) => {
      setNegativeHoverFromPointer(event.clientX);
    });
    section.addEventListener('pointerenter', (event) => {
      setNegativeHoverFromPointer(event.clientX);
    });
  }

  // Touch navigation: lock to horizontal vs vertical after a few pixels so
  // swiping a slide never fights vertical page scroll. A short drag-follow
  // gives feedback; the slide animation runs on release.
  const SWIPE_MIN = 44;
  const SWIPE_VELOCITY = 0.25; // px per ms

  function clearSwipeVisual() {
    const active = slidesList()[currentIndex];
    if (active) {
      active.style.transform = '';
      active.style.opacity = '';
    }
  }

  section.addEventListener('touchstart', (event) => {
    if (window.innerWidth > 768) return;
    const t = event.changedTouches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    touchStartTime = performance.now();
    touchIntent = null;
    touchInCopy = !!(
      event.target.closest &&
      event.target.closest('.gallery-side-copy.copy-scroll')
    );
  }, { passive: true });

  section.addEventListener('touchmove', (event) => {
    if (window.innerWidth > 768 || touchInCopy) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;
    if (!touchIntent && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      touchIntent = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
    }
    if (touchIntent !== 'x') return;
    const active = slidesList()[currentIndex];
    if (!active) return;
    // Negative slides blend with the section field; a transform/opacity on the
    // slide would isolate that blend. Track the gesture without moving it.
    if (active.classList.contains('gallery-slide--negative')) return;
    const offset = Math.max(-14, Math.min(14, dx * 0.12));
    active.style.transform = `translateX(${offset}px)`;
    active.style.opacity = String(1 - Math.min(0.08, Math.abs(offset) / 250));
  }, { passive: true });

  section.addEventListener('touchend', (event) => {
    if (window.innerWidth > 768) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;
    const dt = Math.max(1, performance.now() - touchStartTime);
    const wasHorizontal = touchIntent === 'x';
    touchIntent = null;
    clearSwipeVisual();

    if (touchInCopy) {
      touchInCopy = false;
      return;
    }
    if (!wasHorizontal) return;

    const velocity = Math.abs(dx) / dt;
    const isSwipe =
      (Math.abs(dx) >= SWIPE_MIN || velocity >= SWIPE_VELOCITY) &&
      Math.abs(dx) >= Math.abs(dy) * 1.1;
    if (!isSwipe) return;

    suppressClickUntil = performance.now() + 700;
    suppressNextClick = true;
    clearTimeout(suppressClickTimer);
    suppressClickTimer = setTimeout(() => {
      suppressNextClick = false;
    }, 700);
    if (dx < 0) navigateSlides('next');
    else navigateSlides('prev');
  }, { passive: true });

  section.addEventListener('touchcancel', () => {
    touchIntent = null;
    touchInCopy = false;
    clearSwipeVisual();
  }, { passive: true });

  // Images load lazily: once the active negative image is ready, its real
  // footprint can size the black strip. Re-measure on resize too.
  gallery.querySelectorAll('img').forEach((img) => {
    img.addEventListener('load', () => {
      positionNegativeOverlays(img.closest('.gallery-slide'));
      scheduleNegativeMeasure();
    });
  });
  window.addEventListener('resize', () => {
    scheduleNegativeMeasure();
    const active = slidesList()[currentIndex];
    if (window.innerWidth > 768) {
      if (active) {
        active
          .querySelectorAll('.negative-overlay')
          .forEach((img) => activateSlideImage(img, 'high'));
      }
    } else if (active && isRevealed(active)) {
      requestAnimationFrame(() => fitMobileCopy(active));
    }
  });
  // Safari's toolbars animate the visual viewport height while scrolling.
  let copyViewportFrame = 0;
  window.visualViewport?.addEventListener(
    'resize',
    () => {
      if (window.innerWidth > 768) return;
      cancelAnimationFrame(copyViewportFrame);
      copyViewportFrame = requestAnimationFrame(() => {
        const active = slidesList()[currentIndex];
        if (active && isRevealed(active)) fitMobileCopy(active);
      });
    },
    { passive: true }
  );

  // The section is appended to the document after this function runs, so the
  // first measurement must be repeated once it has a real layout.
  section._refreshNegativeLayout = scheduleNegativeMeasure;

  syncNegativeState();
}

async function buildProjectSection(project) {
  const section = document.createElement('section');
  section.id = project.id;
  section.className = 'project-section';
  section.dataset.section = project.id;

  // Mobile-only running head (hidden on desktop): big project name at the top
  // of the section, like an editorial title, instead of a fixed nav bar.
  const mobileHeading = document.createElement('div');
  mobileHeading.className = 'mobile-section-heading';
  mobileHeading.setAttribute('role', 'heading');
  mobileHeading.setAttribute('aria-level', '2');
  mobileHeading.textContent = project.label || project.id;
  section.appendChild(mobileHeading);

  if (project.mobileLayout) {
    section.dataset.textPosition = project.mobileLayout.textPosition || 'below';
    section.dataset.imageAspect = project.mobileLayout.imageAspect || 'landscape';
    section.dataset.columnCount = project.mobileLayout.columnCount || 1;
  }

  const gallery = document.createElement('div');
  gallery.className = 'project-gallery';

  const [manifest, texts, crops] = await Promise.all([
    getManifest(),
    loadProjectTexts(project.id),
    getCrops()
  ]);

  project.gallery.forEach((item, galleryIndex) => {
    if (!item.src) return;
    const slide = document.createElement('div');
    slide.className = 'gallery-slide';
    if (item.negative) {
      slide.dataset.negative = '1';
      slide.classList.add('gallery-slide--negative');
      slide.style.setProperty('--negative-filter', imageFilter(item) || 'none');
      const margin = typeof item.negativeMargin === 'number' ? item.negativeMargin : 0;
      slide.dataset.negativeMargin = String(margin);
    }
    const imageHeight = (typeof item.imageHeight === 'number') ? item.imageHeight : null;
    const captionText = resolveCaption(item);
    // Leave room for the caption under the image on desktop; mobile sizes the
    // image from its width, so the caption simply stacks below it there.
    const captionSpace = captionText ? ' - 1.9rem' : '';

    if (project.mobileLayout) {
      const textPos = project.mobileLayout.textPosition || 'below';
      slide.classList.add(`mobile-text-${textPos}`);
      if (project.mobileLayout.imageAspect) {
        slide.classList.add(`mobile-aspect-${project.mobileLayout.imageAspect}`);
      }
    }

    const isDual = Array.isArray(item.src) && item.src.length === 2;

    if (isDual) {
      const dualWrap = document.createElement('div');
      dualWrap.className = 'gallery-dual-wrap';
      const heights = Array.isArray(item.imageHeight) ? item.imageHeight : [imageHeight, imageHeight];
      item.src.forEach((src, idx) => {
        const resolvedSrc = resolveImageSrc(src, crops);
        const img = document.createElement('img');
        img.alt = (Array.isArray(item.alt) ? item.alt[idx] : item.alt) || '';
        img.className = 'project-image';
        const filt = item.negative ? baseFilter(item) : imageFilter(item);
        if (filt) img.style.filter = filt;
        const isMobileImg = window.innerWidth <= 768;
        const h = (typeof heights[idx] === 'number') ? heights[idx] : null;
        img.style.width = isMobileImg ? '100%' : '50%';
        img.style.height = 'auto';
        if (!isMobileImg) {
          const baseHeight = h != null ? `${h}vh` : '60vh';
          img.style.maxHeight = `calc(${baseHeight}${captionSpace})`;
        }
        img.style.maxWidth = '100%';
        protectGalleryImage(img);
        applyDownloadName(img, downloadName(project.id, galleryIndex + 1, idx));
        prepareImage(img, resolvedSrc, manifest, item.negative ? NEGATIVE_GALLERY_SIZES : GALLERY_SIZES);
        dualWrap.appendChild(img);
        if (item.negative) {
          dualWrap.appendChild(createNegativeOverlay(img, item));
        }
      });
      if (captionText) {
        const figure = document.createElement('figure');
        figure.className = 'gallery-figure gallery-figure--dual';
        figure.appendChild(dualWrap);
        figure.appendChild(buildCaption(captionText));
        slide.appendChild(figure);
      } else {
        slide.appendChild(dualWrap);
      }
    } else {
      const resolvedSrc = resolveImageSrc(item.src, crops);
      const img = document.createElement('img');
      img.alt = item.alt || '';
      img.className = 'project-image';
      const filt = item.negative ? baseFilter(item) : imageFilter(item);
      if (filt) img.style.filter = filt;
      const isMobileImg = window.innerWidth <= 768;
      img.style.width = isMobileImg ? '100%' : 'auto';
      img.style.height = 'auto';
      if (!isMobileImg) {
        const baseHeight = imageHeight != null ? `${imageHeight}vh` : '60vh';
        img.style.maxHeight = `calc(${baseHeight}${captionSpace})`;
      }
      img.style.maxWidth = '100%';
      protectGalleryImage(img);
      applyDownloadName(img, downloadName(project.id, galleryIndex + 1));
      prepareImage(img, resolvedSrc, manifest, item.negative ? NEGATIVE_GALLERY_SIZES : GALLERY_SIZES);
      slide.appendChild(img);

      if (item.layout || item.text || item.textSide || project.layout) {
        applyImageLayout(
          slide,
          { ...item, src: resolvedSrc },
          project.layout || {},
          imageHeight,
          texts,
          manifest
        );
      }

      // Simple slides: group the image and its caption so the caption sits
      // directly under it. Side-by-side layouts already append the caption
      // inside their .gallery-slide-media wrapper (see applyImageLayout).
      if (captionText && !slide.querySelector('.gallery-slide-media')) {
        const figure = document.createElement('figure');
        figure.className = 'gallery-figure';
        slide.insertBefore(figure, img);
        figure.appendChild(img);
        figure.appendChild(buildCaption(captionText));
      }

      // applyImageLayout may have moved the image into the side-by-side media
      // wrapper, so the overlay is created after it, next to the final parent.
      if (item.negative) {
        img.parentElement.appendChild(createNegativeOverlay(img, item));
      }
    }

    if (item.negative) {
      const bg = document.createElement('div');
      bg.className = 'negative-bg';
      bg.setAttribute('aria-hidden', 'true');
      slide.prepend(bg);
    }

    gallery.appendChild(slide);
  });

  if (window.innerWidth > 768) {
    section.style.height = '100vh';
    section.style.display = 'flex';
    section.style.flexDirection = 'column';
    section.style.justifyContent = 'center';
    section.style.alignItems = 'center';
  }

  section.appendChild(gallery);
  attachGalleryNavigation(section, gallery);

  // Activate the first slide (and its images), and preload the second one so
  // the next swipe doesn't wait for a fetch or a decode.
  if (gallery.firstChild) {
    gallery.firstChild.classList.add('active');
    gallery.firstChild.querySelectorAll('img').forEach((img) => activateSlideImage(img, 'high'));
    const second = gallery.children[1];
    if (second) {
      second.querySelectorAll('img').forEach((img) => activateSlideImage(img, 'low'));
    }
  }

  return section;
}

// Deduplicate concurrent loads of the same project (prefetch on pointerdown can
// overlap the click handler); otherwise two sections with the same id appear.
const projectLoads = new Map();

async function loadProject(projectId) {
  const mainContent = document.querySelector('.main-content');
  if (!mainContent) return null;

  const existing = document.getElementById(projectId);
  if (existing) {
    const gallery = existing.querySelector('.project-gallery');
    if (gallery && gallery._resetGallery) gallery._resetGallery();
    return existing;
  }
  if (projectLoads.has(projectId)) return projectLoads.get(projectId);

  const promise = (async () => {
    const projects = await fetchProjects();
    const project = projects.find((p) => p.id === projectId);
    if (!project || project.hidden) return null;

    // Another path may have inserted the section while we were fetching.
    const already = document.getElementById(projectId);
    if (already) return already;

    injectSlideStyle();
    const section = await buildProjectSection(project);
    if (document.getElementById(projectId)) return document.getElementById(projectId);
    mainContent.appendChild(section);
    section._refreshNegativeLayout?.();
    return section;
  })();

  projectLoads.set(projectId, promise);
  try {
    return await promise;
  } finally {
    projectLoads.delete(projectId);
  }
}

async function loadAllProjects() {
  const mainContent = document.querySelector('.main-content');
  if (!mainContent) return;

  const projects = await fetchProjects();
  injectSlideStyle();

  for (const project of projects) {
    if (project.hidden) continue;
    if (document.getElementById(project.id)) continue;
    const section = await buildProjectSection(project);
    mainContent.appendChild(section);
    section._refreshNegativeLayout?.();
  }
}

// Clear and rebuild project sections (e.g. on language change).
async function reloadAllProjects() {
  const mainContent = document.querySelector('.main-content');
  if (!mainContent) return;
  mainContent.querySelectorAll('.project-section').forEach((s) => s.remove());
  if (window.innerWidth > 768) {
    await loadAllProjects();
  }
}

export { loadProject, loadAllProjects, reloadAllProjects, prefetchMobileProjectData, ensureProjectNav };

// Dev only: when the PDF watcher regenerates PNGs, refresh the open site so
// the new images show up without a manual reload.
if (import.meta.hot) {
  import.meta.hot.on('pdf-updated', () => {
    window.location.reload();
  });
}

initLangToggle();
ensureProjectNav();

if (window.innerWidth > 768) {
  loadAllProjects();
}
