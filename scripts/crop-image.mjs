// Non-destructive image crops.
// originals stay untouched; cropped derivatives live in images/<project>/crops/
// and image-crops.json maps each original to its crop + derivative.
//
// CLI:
//   node scripts/crop-image.mjs --regenerate <source...>  (refresh crops after PDF/update)
//   node scripts/crop-image.mjs --remove <source...>      (clean crops of deleted sources)

import sharp from 'sharp';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const CROPS_PATH = path.join(ROOT, 'image-crops.json');
export const PUBLIC_CROPS_PATH = path.join(ROOT, 'public', 'image-crops.json');
const MANIFEST_PATH = path.join(ROOT, 'images-manifest.json');
const OPTIMIZE_SCRIPT = path.join(ROOT, 'scripts', 'optimize-images.mjs');
const GIF_CROP_SCRIPT = path.join(__dirname, 'crop-gif.py');
const SUPPORTED_RE = /\.(png|jpe?g|webp|gif)$/i;

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function readCrops() {
  return readJson(CROPS_PATH, {});
}

export async function writeCrops(crops) {
  const text = JSON.stringify(crops, null, 2);
  await fs.mkdir(path.dirname(PUBLIC_CROPS_PATH), { recursive: true });
  await Promise.all([
    fs.writeFile(CROPS_PATH, text, 'utf8'),
    fs.writeFile(PUBLIC_CROPS_PATH, text, 'utf8')
  ]);
}

export function isCropSupported(filename) {
  return SUPPORTED_RE.test(String(filename || ''));
}

export function cropOutputFor(projectId, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  return `images/${projectId}/crops/${base}${ext}`;
}

export function normalizeCrop(crop) {
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const x = clamp(num(crop?.x, 0), 0, 0.98);
  const y = clamp(num(crop?.y, 0), 0, 0.98);
  const w = clamp(num(crop?.w, 1), 0.02, 1 - x);
  const h = clamp(num(crop?.h, 1), 0.02, 1 - y);
  const rawRotate = ((Math.round(num(crop?.rotate, 0) / 90) * 90) % 360 + 360) % 360;
  return rawRotate ? { x, y, w, h, rotate: rawRotate } : { x, y, w, h };
}

function runGifRotateCrop(src, dest, crop, rotate) {
  const args = [
    GIF_CROP_SCRIPT,
    src,
    dest,
    String(crop.x),
    String(crop.y),
    String(crop.w),
    String(crop.h),
    String(rotate)
  ];
  const python = process.env.PYTHON || 'python';
  const res = spawnSync(python, args, { cwd: ROOT, encoding: 'utf8' });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error('GIF rotation failed: ' + String(res.stderr || res.stdout || '').trim());
  }
}

export async function generateCrop(sourceRel, outputRel, crop) {
  const src = path.resolve(ROOT, sourceRel);
  const dest = path.resolve(ROOT, outputRel);
  const c = normalizeCrop(crop);
  const rotate = c.rotate || 0;
  const ext = path.extname(dest).toLowerCase();
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest, ext)}.${process.pid}.tmp${ext}`);

  // Animated GIFs: read every frame so the crop keeps the animation. Sharp
  // cannot rotate multi-page images by 90°, so rotated GIFs go through Pillow.
  if (ext === '.gif') {
    await fs.mkdir(path.dirname(dest), { recursive: true });
    try {
      if (rotate) {
        runGifRotateCrop(src, tmp, c, rotate);
      } else {
        const animated = await sharp(src, { animated: true }).metadata();
        if (!animated.width || !animated.pageHeight) throw new Error('Invalid GIF dimensions');
        const frameW = animated.width;
        const frameH = animated.pageHeight;
        const gLeft = Math.round(c.x * frameW);
        const gTop = Math.round(c.y * frameH);
        const gWidth = Math.max(1, Math.min(frameW - gLeft, Math.round(c.w * frameW)));
        const gHeight = Math.max(1, Math.min(frameH - gTop, Math.round(c.h * frameH)));
        await sharp(src, { animated: true })
          .extract({ left: gLeft, top: gTop, width: gWidth, height: gHeight })
          .gif()
          .toFile(tmp);
      }
      await fs.rename(tmp, dest).catch(async () => {
        await fs.unlink(dest).catch(() => {});
        await fs.rename(tmp, dest);
      });
    } finally {
      await fs.unlink(tmp).catch(() => {});
    }
    const outMeta = await sharp(dest, { animated: true }).metadata();
    return { width: outMeta.width, height: outMeta.pageHeight || outMeta.height };
  }

  const meta = await sharp(src).metadata();
  if (!meta.width || !meta.height) throw new Error('Invalid image dimensions');

  let W = meta.width;
  let H = meta.height;
  let buffer = null;
  if (meta.orientation && meta.orientation > 1) {
    const auto = await sharp(src).rotate().toBuffer({ resolveWithObject: true });
    buffer = auto.data;
    W = auto.info.width;
    H = auto.info.height;
  }
  if (rotate) {
    const base = buffer ? sharp(buffer) : sharp(src);
    const rotated = await base.rotate(rotate).toBuffer({ resolveWithObject: true });
    buffer = rotated.data;
    W = rotated.info.width;
    H = rotated.info.height;
  }

  const left = Math.round(c.x * W);
  const top = Math.round(c.y * H);
  const width = Math.max(1, Math.min(W - left, Math.round(c.w * W)));
  const height = Math.max(1, Math.min(H - top, Math.round(c.h * H)));

  await fs.mkdir(path.dirname(dest), { recursive: true });
  let out = (buffer ? sharp(buffer) : sharp(src)).extract({ left, top, width, height });
  if (ext === '.png') out = out.png();
  else if (ext === '.jpg' || ext === '.jpeg') out = out.jpeg({ quality: 90 });
  else if (ext === '.webp') out = out.webp({ quality: 88 });
  else throw new Error('Unsupported crop format: ' + ext);

  try {
    await out.toFile(tmp);
    await fs.rename(tmp, dest).catch(async () => {
      await fs.unlink(dest).catch(() => {});
      await fs.rename(tmp, dest);
    });
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
  return { width, height };
}

export async function removeOutputFile(relOut) {
  const abs = path.resolve(ROOT, relOut);
  await fs.unlink(abs).catch(() => {});
  const dir = path.dirname(abs);
  const stem = path.basename(abs, path.extname(abs));
  const entries = await fs.readdir(dir).catch(() => []);
  for (const name of entries) {
    if (name.startsWith(stem + '@') && /@\d+w\.webp$/i.test(name)) {
      await fs.unlink(path.join(dir, name)).catch(() => {});
    }
  }
  const manifest = await readJson(MANIFEST_PATH, {});
  if (relOut in manifest) {
    delete manifest[relOut];
    await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  }
}

function runOptimize(outputs) {
  if (!outputs.length) return 0;
  const res = spawnSync(process.execPath, [OPTIMIZE_SCRIPT, ...outputs], {
    cwd: ROOT,
    stdio: 'inherit'
  });
  return res.status ?? 1;
}

async function cli() {
  const args = process.argv.slice(2);
  const mode = args[0];
  const sources = args.slice(1).map((s) => s.replace(/\\/g, '/'));

  if (mode === '--regenerate') {
    const crops = await readCrops();
    const touched = [];
    const outputs = [];
    for (const [source, entry] of Object.entries(crops)) {
      if (!sources.includes(source) || !entry?.output) continue;
      const dims = await generateCrop(source, entry.output, entry.crop);
      touched.push({ source, crop: JSON.stringify(entry.crop || {}), output: entry.output, dims });
      outputs.push(entry.output);
    }
    if (touched.length) {
      // Merge into the latest crop map instead of overwriting a concurrent
      // edit made in the admin while the PDF/crop was regenerating.
      const latest = await readCrops();
      let changed = false;
      for (const t of touched) {
        const cur = latest[t.source];
        if (!cur || cur.output !== t.output) continue;
        if (JSON.stringify(cur.crop || {}) !== t.crop) continue;
        cur.width = t.dims.width;
        cur.height = t.dims.height;
        changed = true;
      }
      if (changed) await writeCrops(latest);
      process.exitCode = runOptimize(outputs);
    }
    return;
  }

  if (mode === '--remove') {
    const crops = await readCrops();
    const targets = sources.filter((source) => crops[source]);
    for (const source of targets) {
      const entry = crops[source];
      if (entry?.output) await removeOutputFile(entry.output);
    }
    if (targets.length) {
      const latest = await readCrops();
      let changed = false;
      for (const source of targets) {
        if (latest[source]) {
          delete latest[source];
          changed = true;
        }
      }
      if (changed) await writeCrops(latest);
    }
    return;
  }

  console.error('Usage: node scripts/crop-image.mjs --regenerate|--remove <source...>');
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
