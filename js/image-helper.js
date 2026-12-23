// Shared responsive-image helpers: WebP srcset from images-manifest.json.

let manifestPromise = null;
let cropsPromise = null;

function getManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch('images-manifest.json')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return manifestPromise;
}

// image-crops.json maps an original image path to a non-destructive cropped
// derivative (see the admin crop editor).
function getCrops() {
  if (!cropsPromise) {
    cropsPromise = fetch('image-crops.json')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return cropsPromise;
}

function resolveImageSrc(src, crops) {
  const entry = crops && crops[src];
  return entry && entry.output ? entry.output : src;
}

// Encode each path segment for srcset (spaces/accents/commas break candidate
// parsing in some mobile browsers when left raw). Keep '@' unencoded: Vite's
// dev static middleware fails to serve '%40' URLs.
function encodeUrlPath(url) {
  return String(url)
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/%40/g, '@'))
    .join('/');
}

function buildSrcset(manifest, src) {
  const entry = manifest[src];
  if (!entry || !entry.variants || !entry.variants.length) return null;
  return entry.variants.map((v) => `${encodeUrlPath(v.src)} ${v.w}w`).join(', ');
}

// Set src + (optionally) srcset/sizes on an image element.
// `manifest` is the resolved manifest object (pass in to avoid repeated awaits).
function applyResponsive(img, src, manifest, sizes) {
  img.loading = 'lazy';
  img.decoding = 'async';
  // Set srcset/sizes BEFORE src so WebKit picks a WebP candidate instead of
  // starting a download of the full-size original.
  const srcset = buildSrcset(manifest, src);
  if (srcset) {
    img.srcset = srcset;
    if (sizes) img.sizes = sizes;
  }
  img.src = src;
}

export { getManifest, getCrops, resolveImageSrc, buildSrcset, applyResponsive };
