// Optimize images: generate responsive WebP variants + a manifest for the loaders.
// Usage: node scripts/optimize-images.mjs              (all images, rebuild manifest)
//        node scripts/optimize-images.mjs <file> ...  (only those files, merge into manifest)

import sharp from 'sharp';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getHiddenProjectIds } from './project-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const IMAGES_DIR = path.join(ROOT, 'images');
const MANIFEST_PATH = path.join(ROOT, 'images-manifest.json');

const TARGET_WIDTHS = [480, 800, 1200, 1800];
const MAX_WIDTH = 1800;
const QUALITY = 80;

const EXT_RE = /\.(png|jpe?g)$/i;
const VARIANT_RE = /@\d+w\.(webp|png|jpe?g)$/i;

async function walk(dir, skipDirs = new Set()) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      // Hidden project folders stay local only: never add them to the manifest.
      if (dir === IMAGES_DIR && skipDirs.has(e.name)) continue;
      files.push(...(await walk(p, skipDirs)));
    } else if (EXT_RE.test(e.name) && !VARIANT_RE.test(e.name)) {
      files.push(p);
    }
  }
  return files;
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

async function readManifest() {
  try {
    return JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  } catch {
    return {};
  }
}

async function main() {
  const requested = process.argv.slice(2);
  const force = requested.includes('--force');
  const targets = requested.filter((a) => !a.startsWith('--'));
  const targeted = targets.length > 0;
  const hiddenIds = new Set(await getHiddenProjectIds());
  const isHiddenImage = (absPath) => {
    const rel = toPosix(path.relative(IMAGES_DIR, absPath));
    const [folder] = rel.split('/');
    return hiddenIds.has(folder);
  };
  const candidates = targeted
    ? targets.map((p) => path.resolve(ROOT, p))
    : await walk(IMAGES_DIR, hiddenIds);
  const files = candidates.filter(
    (file) => EXT_RE.test(file) && !VARIANT_RE.test(file) && !isHiddenImage(file)
  );
  if (!files.length) {
    console.log('No matching PNG/JPG files to optimize.');
    return;
  }

  // Targeted runs keep the rest of the manifest (fast admin uploads); full runs
  // rebuild it so removed images/variants are dropped. Always compare against
  // the previous manifest so unchanged images can be skipped.
  const previous = await readManifest();
  const manifest = targeted ? { ...previous } : {};
  let variantCount = 0;
  let imageCount = 0;
  let skippedCount = 0;

  for (const file of files) {
    const rel = toPosix(path.relative(ROOT, file));
    const meta = await sharp(file).metadata();
    const srcW = meta.width;
    if (!srcW) continue;

    const widths = new Set();
    for (const w of TARGET_WIDTHS) {
      if (w <= srcW) widths.add(w);
    }
    widths.add(Math.min(srcW, MAX_WIDTH));
    const sorted = [...widths].sort((a, b) => a - b);

    const planned = sorted.map((w) => {
      const outName = `${path.basename(file, path.extname(file))}@${w}w.webp`;
      const outPath = path.join(path.dirname(file), outName);
      return {
        w,
        outPath,
        src: toPosix(path.relative(ROOT, outPath))
      };
    });

    const prev = previous[rel];
    const matchesManifest =
      prev &&
      prev.w === meta.width &&
      prev.h === meta.height &&
      Array.isArray(prev.variants) &&
      prev.variants.length === planned.length &&
      planned.every(
        (v, i) => prev.variants[i] && prev.variants[i].w === v.w && prev.variants[i].src === v.src
      );

    let upToDate = false;
    if (!force && matchesManifest) {
      const srcStat = await fs.stat(file);
      upToDate = true;
      for (const v of planned) {
        try {
          const stat = await fs.stat(v.outPath);
          if (stat.mtimeMs < srcStat.mtimeMs) {
            upToDate = false;
            break;
          }
        } catch {
          upToDate = false;
          break;
        }
      }
    }

    if (upToDate) {
      skippedCount++;
    } else {
      for (const v of planned) {
        await sharp(file)
          .resize({ width: v.w, withoutEnlargement: true })
          .webp({ quality: QUALITY })
          .toFile(v.outPath);
        variantCount++;
      }
      console.log(
        `  ${rel} -> ${planned.length} variants (source ${meta.width}x${meta.height}px)`
      );
    }

    manifest[rel] = {
      w: meta.width,
      h: meta.height,
      variants: planned.map((v) => ({ src: v.src, w: v.w }))
    };
    imageCount++;
  }

  await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log(
    `\nDone: ${imageCount} images (${skippedCount} already up to date), ${variantCount} WebP variants.`
  );
  console.log(`Manifest written to ${toPosix(path.relative(ROOT, MANIFEST_PATH))}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
