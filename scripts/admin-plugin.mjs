// Dev-only admin backend for the static portfolio.
// Exposes a JSON API (under /admin-api) and redirects /admin -> the editor UI.
// Only active inside the Vite dev server (`npm run admin`), never in production.

import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { convertPdf, pruneMissingPdfs } from './pdf-convert.mjs';
import {
  cropOutputFor,
  generateCrop,
  isCropSupported,
  normalizeCrop,
  readCrops,
  removeOutputFile,
  writeCrops
} from './crop-image.mjs';
import { syncProjectStore, writeAllProjects } from './project-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROJECTS_PATH = path.join(ROOT, 'projects.json');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PUBLIC_PROJECTS_PATH = path.join(PUBLIC_DIR, 'projects.json');
const MISC_PATH = path.join(ROOT, 'misc.json');
const PUBLIC_MISC_PATH = path.join(PUBLIC_DIR, 'misc.json');
const MANIFEST_PATH = path.join(ROOT, 'images-manifest.json');
const GLOSSARY_PATH = path.join(ROOT, 'glossary.json');
const IMAGES_DIR = path.join(ROOT, 'images');
const PDFS_DIR = path.join(ROOT, 'pdfs');
const PDF_STATE_PATH = path.join(PDFS_DIR, '.pdf-state.json');
const OPTIMIZE_SCRIPT = path.join(ROOT, 'scripts', 'optimize-images.mjs');
const TRANSLATE_SCRIPT = path.join(ROOT, 'scripts', 'translate.mjs');
const MIGRATE_SCRIPT = path.join(ROOT, 'scripts', 'migrate-inline-text.mjs');
const SEO_SCRIPT = path.join(ROOT, 'scripts', 'seo.mjs');

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;
const VARIANT_RE = /@\d+w\.(webp|png|jpe?g)$/i;

const readJson = async (p, fallback) => {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
};

const writeJson = (p, data) =>
  fs.writeFile(p, JSON.stringify(data, null, 2) + '\n', 'utf8');

// Vite serves public/ before the repo root, so the admin must keep both copies
// in sync. The build then copies public/projects.json into dist/.
const writeProjects = async (projects) => writeAllProjects(projects);

const readAllProjects = async () => {
  const { visible, hidden } = await syncProjectStore();
  return [...visible, ...hidden];
};

// --- Misc collage (misc.json: ordered groups -> ordered images) ---

function normalizeMiscImage(image) {
  if (!image || typeof image !== 'object') return null;
  const src = typeof image.src === 'string' ? image.src.trim() : '';
  if (!src || src.includes('..') || path.isAbsolute(src)) return null;
  const out = { src };
  if (image.bw) out.bw = true;
  if (typeof image.contrast === 'number' && Number.isFinite(image.contrast) && image.contrast !== 100) {
    out.contrast = Math.round(image.contrast);
  }
  if (typeof image.threshold === 'number' && Number.isFinite(image.threshold) && image.threshold > 0) {
    out.threshold = Math.round(image.threshold);
  }
  return out;
}

function normalizeMiscGroups(groups) {
  if (!Array.isArray(groups)) throw new Error('groups must be an array');
  return groups
    .filter((group) => group && typeof group === 'object')
    .map((group) => {
      const out = {};
      const project = typeof group.project === 'string' ? group.project.trim() : '';
      if (project) out.project = project;
      const caption = typeof group.caption === 'string' ? group.caption.trim() : '';
      if (caption) out.caption = caption;
      const rawYear =
        typeof group.year === 'number' && Number.isFinite(group.year)
          ? String(group.year)
          : typeof group.year === 'string'
            ? group.year.trim()
            : '';
      if (rawYear) out.year = rawYear.slice(0, 40);
      if (typeof group.scale === 'number' && Number.isFinite(group.scale)) {
        const scale = Math.round(Math.min(1.6, Math.max(0.5, group.scale)) * 100) / 100;
        if (scale !== 1) out.scale = scale;
      }
      out.images = Array.isArray(group.images)
        ? group.images.map(normalizeMiscImage).filter(Boolean)
        : [];
      return out;
    });
}

const MISC_PREFIX_RE = /^\d{2}-[a-z0-9-]+_\d{2}_/i;
const miscSlug = (value) =>
  String(value || 'group')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'group';

// Keep the files in images/misc/ ordered like misc.json:
// `<group>-<group-slug>_<image>_<original-name>.<ext>`.
// Also renames WebP variants, updates the manifest and crop paths.
async function syncMiscFilenames(groups) {
  const miscDir = path.join(IMAGES_DIR, 'misc');
  const manifest = await readJson(MANIFEST_PATH, {});
  const crops = await readCrops();
  const keyMap = new Map(); // old src -> new src
  const renamedStems = new Map(); // old stem -> new stem (for manifest/crops)
  let renamed = false;

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi];
    const gpad = String(gi + 1).padStart(2, '0');
    const slug = miscSlug(group.project);
    if (!Array.isArray(group.images)) continue;
    for (let ii = 0; ii < group.images.length; ii++) {
      const image = group.images[ii];
      if (!image || typeof image.src !== 'string') continue;
      if (!image.src.startsWith('images/misc/')) continue;
      const oldRel = image.src;
      if (keyMap.has(oldRel)) {
        image.src = keyMap.get(oldRel);
        continue;
      }
      const oldName = path.basename(oldRel);
      const originalName = oldName.replace(MISC_PREFIX_RE, '');
      const ipad = String(ii + 1).padStart(2, '0');
      const newName = `${gpad}-${slug}_${ipad}_${originalName}`;
      const newRel = `images/misc/${newName}`;

      const newAbs = path.join(miscDir, newName);
      let actualOldName = oldName;
      let oldAbs = path.join(miscDir, oldName);
      let oldExists = true;
      try {
        await fs.access(oldAbs);
      } catch {
        oldExists = false;
      }
      let targetExists = true;
      try {
        await fs.access(newAbs);
      } catch {
        targetExists = false;
      }

      if (!oldExists && !targetExists) {
        // Stale client reference: find the actual file by its original name.
        const entries = await fs.readdir(miscDir).catch(() => []);
        const matches = entries.filter(
          (entry) => !entry.includes('@') && entry.replace(MISC_PREFIX_RE, '') === originalName
        );
        if (matches.length === 1) {
          actualOldName = matches[0];
          oldAbs = path.join(miscDir, actualOldName);
          oldExists = true;
        }
      }

      if (oldExists && !targetExists) {
        await fs.rename(oldAbs, newAbs);
        renamed = true;
        const actualOldRel = `images/misc/${actualOldName}`;
        const oldStem = path.basename(actualOldName, path.extname(actualOldName));
        const newStem = path.basename(newName, path.extname(newName));
        renamedStems.set(oldStem, newStem);
        const entries = await fs.readdir(miscDir);
        for (const entry of entries) {
          if (!entry.startsWith(`${oldStem}@`)) continue;
          const variantNew = `${newStem}${entry.slice(oldStem.length)}`;
          await fs.rename(path.join(miscDir, entry), path.join(miscDir, variantNew));
        }
        keyMap.set(actualOldRel, newRel);
        keyMap.set(oldRel, newRel);
        image.src = newRel;
      } else if (!oldExists && targetExists) {
        // Already renamed by a previous save.
        keyMap.set(oldRel, newRel);
        keyMap.set(newRel, newRel);
        image.src = newRel;
      } else {
        // Missing file or unexpected collision: keep the current reference.
        keyMap.set(oldRel, oldRel);
      }
    }
  }

  if (!keyMap.size) return false;

  let manifestChanged = false;
  const nextManifest = {};
  for (const [key, value] of Object.entries(manifest)) {
    const newKey = keyMap.get(key);
    if (!newKey) {
      nextManifest[key] = value;
      continue;
    }
    if (newKey === key) {
      nextManifest[key] = value;
      continue;
    }
    const oldBase = key.slice(0, -path.extname(key).length);
    const newBase = newKey.slice(0, -path.extname(newKey).length);
    const variants = (value.variants || []).map((variant) => ({
      ...variant,
      src: typeof variant.src === 'string' && variant.src.startsWith(oldBase)
        ? newBase + variant.src.slice(oldBase.length)
        : variant.src
    }));
    nextManifest[newKey] = { ...value, variants };
    manifestChanged = true;
  }
  if (manifestChanged) {
    await fs.writeFile(MANIFEST_PATH, JSON.stringify(nextManifest, null, 2), 'utf8');
  }

  let cropsChanged = false;
  const nextCrops = {};
  for (const [key, value] of Object.entries(crops)) {
    const newKey = keyMap.get(key);
    if (!newKey || newKey === key) {
      nextCrops[key] = value;
      continue;
    }
    cropsChanged = true;
    const updated = { ...value, source: newKey };
    if (typeof value.output === 'string') {
      const oldStem = path.basename(key, path.extname(key));
      const newStem = path.basename(newKey, path.extname(newKey));
      const outDir = path.posix.dirname(value.output);
      const outName = path.posix.basename(value.output);
      if (outName.startsWith(oldStem)) {
        const newOutput = `${outDir}/${newStem}${outName.slice(oldStem.length)}`;
        try {
          await fs.rename(path.join(ROOT, value.output), path.join(ROOT, newOutput));
        } catch {
          // output missing: keep the mapped path anyway
        }
        updated.output = newOutput;
      }
    }
    nextCrops[newKey] = updated;
  }
  if (cropsChanged) await writeCrops(nextCrops);

  return renamed;
}

async function writeMisc(groups) {
  const clean = normalizeMiscGroups(groups);
  const renamed = await syncMiscFilenames(clean);
  const content = JSON.stringify(clean, null, 2) + '\n';
  await Promise.all([
    fs.writeFile(MISC_PATH, content, 'utf8'),
    fs.writeFile(PUBLIC_MISC_PATH, content, 'utf8')
  ]);
  return { groups: clean, renamed };
}

const seoPayload = (o) => ({
  code: o.code,
  out: (o.out || '').slice(-2000),
  err: (o.err || '').slice(-2000)
});

const writeManifest = (manifest) =>
  fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });

const sendJson = (res, status, data) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
};

// Run a Node script in the repo root; resolve with its exit code + output.
const runNode = (scriptPath, args = []) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], { cwd: ROOT, stdio: 'pipe' });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (err += d.toString()));
    child.on('close', (code) => resolve({ code, out, err }));
  });

const safeSegment = (s) => path.basename(String(s || ''));

// --- Text fragments (the `//`-separated block system in text.txt) ---

function parseBlock(block) {
  let header = block;
  let body = '';
  const sep = block.indexOf('/');
  if (sep !== -1) {
    header = block.slice(0, sep);
    body = block.slice(sep + 1);
  }
  let title = '';
  let subtitle = '';
  const m = header.match(/\*([^*]+)\*/);
  if (m) {
    title = m[1].trim();
    subtitle = header.replace(/\*[^*]+\*/, '').trim();
  } else {
    subtitle = header.trim();
  }
  return { title, subtitle, body: body.trim() };
}

function serializeFragment(f) {
  const title = (f.title || '').trim();
  const subtitle = (f.subtitle || '').trim();
  const body = (f.body || '').trim();
  const lines = [];
  if (title) lines.push(`*${title}*`);
  if (subtitle) lines.push(subtitle);
  const header = lines.join('\n');
  if (header && body) return `${header}\n/\n${body}`;
  if (header) return header;
  return body;
}

async function readFragments(projectId) {
  const p = path.join(IMAGES_DIR, projectId, 'text.txt');
  try {
    const raw = (await fs.readFile(p, 'utf8')).replace(/\r\n?/g, '\n');
    return raw.split('//').map((b) => b.trim()).filter(Boolean).map(parseBlock);
  } catch {
    return [];
  }
}

async function listImages(projectId) {
  const dir = path.join(IMAGES_DIR, projectId);
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && IMAGE_EXT_RE.test(e.name) && !VARIANT_RE.test(e.name))
    .map((e) => e.name)
    .sort();
}

async function listPdfs(projectId) {
  const dir = path.join(PDFS_DIR, projectId);
  const out = [];
  const walk = async (current, prefix) => {
    let entries = [];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        await walk(path.join(current, e.name), prefix ? `${prefix}/${e.name}` : e.name);
      } else if (e.isFile() && /\.pdf$/i.test(e.name)) {
        const name = prefix ? `${prefix}/${e.name}` : e.name;
        out.push({ name, key: `${projectId}/${name}` });
      }
    }
  };
  await walk(dir, '');
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

async function listFolders() {
  let entries = [];
  try {
    entries = await fs.readdir(IMAGES_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

async function buildState() {
  const projects = await readAllProjects();
  const misc = await readJson(MISC_PATH, []);
  const manifest = await readJson(MANIFEST_PATH, {});
  const pdfState = await readJson(PDF_STATE_PATH, {});
  const crops = await readCrops();
  const fragments = {};
  const images = {};
  const pdfs = {};
  for (const p of projects) {
    fragments[p.id] = await readFragments(p.id);
    images[p.id] = await listImages(p.id);
    const list = await listPdfs(p.id);
    pdfs[p.id] = list.map((pdf) => ({
      ...pdf,
      outputs: pdfState[pdf.key]?.outputs || []
    }));
  }
  images.misc = await listImages('misc');
  const known = new Set(projects.map((p) => p.id));
  const orphans = [];
  for (const folder of await listFolders()) {
    if (folder === 'misc' || known.has(folder)) continue;
    orphans.push({ id: folder, images: await listImages(folder) });
  }
  return { projects, misc, manifest, fragments, images, pdfs, crops, orphans };
}

async function handleApi(req, res, pathname) {
  try {
    if (pathname === '/admin-api/state' && req.method === 'GET') {
      return sendJson(res, 200, await buildState());
    }

    if (pathname === '/admin-api/projects' && req.method === 'POST') {
      const { projects, seo = true } = await readBody(req);
      if (!Array.isArray(projects)) throw new Error('projects must be an array');
      await writeProjects(projects);
      const seoResult = seo === false ? null : await runNode(SEO_SCRIPT);
      return sendJson(res, 200, { ok: true, seo: seoResult ? seoPayload(seoResult) : null });
    }

    if (pathname === '/admin-api/misc' && req.method === 'GET') {
      return sendJson(res, 200, await readJson(MISC_PATH, []));
    }

    if (pathname === '/admin-api/misc' && req.method === 'POST') {
      const { groups, seo = true } = await readBody(req);
      const { groups: clean, renamed } = await writeMisc(groups);
      const seoResult = seo === false ? null : await runNode(SEO_SCRIPT);
      return sendJson(res, 200, {
        ok: true,
        groups: clean,
        renamed,
        seo: seoResult ? seoPayload(seoResult) : null
      });
    }

    if (pathname === '/admin-api/text' && req.method === 'POST') {
      const { projectId, fragments, translate = true, seo = true } = await readBody(req);
      if (!projectId) throw new Error('projectId required');
      if (!Array.isArray(fragments)) throw new Error('fragments must be an array');
      const dir = path.join(IMAGES_DIR, safeSegment(projectId));
      await fs.mkdir(dir, { recursive: true });
      const out = fragments.map(serializeFragment).filter(Boolean);
      await fs.writeFile(path.join(dir, 'text.txt'), out.length ? out.join('\n\n//\n\n') + '\n' : '', 'utf8');
      const seoResult = seo === false ? null : await runNode(SEO_SCRIPT);
      if (translate) {
        runNode(TRANSLATE_SCRIPT).then(async (r) => {
          if (r.code === 0) {
            await runNode(SEO_SCRIPT);
            console.log('[admin] translation done');
          } else {
            console.warn('[admin] translation finished with code', r.code);
          }
        });
      }
      return sendJson(res, 200, {
        ok: true,
        translating: translate,
        seo: seoResult ? seoPayload(seoResult) : null
      });
    }

    if (pathname === '/admin-api/glossary' && req.method === 'GET') {
      return sendJson(res, 200, await readJson(GLOSSARY_PATH, { terms: {}, protected: [] }));
    }

    if (pathname === '/admin-api/glossary' && req.method === 'POST') {
      const { terms, protected: protectedWords } = await readBody(req);
      const clean = {
        terms: terms && typeof terms === 'object' && !Array.isArray(terms) ? terms : {},
        protected: Array.isArray(protectedWords) ? protectedWords : []
      };
      await writeJson(GLOSSARY_PATH, clean);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/admin-api/create-project' && req.method === 'POST') {
      const { id } = await readBody(req);
      const safeId = safeSegment(id);
      if (!safeId) throw new Error('id required');
      const projects = await readAllProjects();
      if (projects.some((p) => p.id === safeId)) throw new Error('project already exists');
      const dir = path.join(IMAGES_DIR, safeId);
      await fs.mkdir(dir, { recursive: true });
      const textPath = path.join(dir, 'text.txt');
      try {
        await fs.access(textPath);
      } catch {
        await fs.writeFile(textPath, '', 'utf8');
      }
      const imgs = await listImages(safeId);
      const gallery = imgs.map((name) => ({ src: `images/${safeId}/${name}`, alt: name }));
      projects.push({
        id: safeId,
        mobileLayout: { textPosition: 'below', imageAspect: 'landscape', columnCount: 1 },
        gallery
      });
      await writeProjects(projects);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/admin-api/migrate' && req.method === 'POST') {
      const o = await runNode(MIGRATE_SCRIPT);
      return sendJson(res, 200, { ok: true, code: o.code, output: o.out, error: o.err });
    }

    if (pathname === '/admin-api/upload' && req.method === 'POST') {
      const { projectId, filename, dataUrl } = await readBody(req);
      if (!projectId || !filename || !dataUrl) {
        throw new Error('projectId, filename and dataUrl required');
      }
      const safeId = safeSegment(projectId);
      const safeName = safeSegment(filename);
      if (!safeId || !safeName || safeName === '.' || safeName === '..') {
        throw new Error('invalid project or filename');
      }
      if (!IMAGE_EXT_RE.test(safeName)) {
        throw new Error(
          `Unsupported image format "${path.extname(safeName) || safeName}". Use PNG, JPG, GIF, WebP, SVG or AVIF (HEIC photos must be exported/converted first).`
        );
      }
      const dir = path.join(IMAGES_DIR, safeId);
      await fs.mkdir(dir, { recursive: true });

      const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
      if (!match) throw new Error('invalid dataUrl');
      const buf = Buffer.from(match[2], 'base64');
      const target = path.join(dir, safeName);
      await fs.writeFile(target, buf);

      // Only PNG/JPG get WebP variants, and only the uploaded file is
      // re-optimized (the full run takes minutes on this gallery).
      const rel = `images/${safeId}/${safeName}`;
      let optimizeCode = 0;
      if (/\.(png|jpe?g)$/i.test(safeName)) {
        const o = await runNode(OPTIMIZE_SCRIPT, [rel]);
        optimizeCode = o.code;
        if (o.code !== 0) {
          await fs.unlink(target).catch(() => {});
          const stem = path.parse(safeName).name;
          const entries = await fs.readdir(dir).catch(() => []);
          for (const e of entries) {
            if (e.startsWith(stem + '@') && VARIANT_RE.test(e)) {
              await fs.unlink(path.join(dir, e)).catch(() => {});
            }
          }
          const detail = (o.err || o.out || '').trim().split('\n').filter(Boolean).pop();
          throw new Error('Image optimization failed' + (detail ? ': ' + detail : ''));
        }
      }

      return sendJson(res, 200, {
        ok: true,
        src: rel,
        optimize: { code: optimizeCode }
      });
    }

    if (pathname === '/admin-api/upload-pdf' && req.method === 'POST') {
      const { projectId, filename, dataUrl } = await readBody(req);
      if (!projectId || !filename || !dataUrl) {
        throw new Error('projectId, filename and dataUrl required');
      }
      const safeId = safeSegment(projectId);
      const safeName = safeSegment(filename);
      if (!safeId || !safeName || safeName === '.' || safeName === '..') {
        throw new Error('invalid project or filename');
      }
      if (!/\.pdf$/i.test(safeName)) throw new Error('A PDF file is required');
      const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
      if (!match) throw new Error('invalid dataUrl');

      const dir = path.join(PDFS_DIR, safeId);
      await fs.mkdir(dir, { recursive: true });
      const target = path.join(dir, safeName);
      let backup = null;
      try {
        backup = await fs.readFile(target);
      } catch {
        // new file
      }
      await fs.writeFile(target, Buffer.from(match[2], 'base64'));

      const rel = `pdfs/${safeId}/${safeName}`;
      const result = await convertPdf(rel);
      if (!result.ok) {
        if (backup) await fs.writeFile(target, backup).catch(() => {});
        else await fs.unlink(target).catch(() => {});
        throw new Error('PDF conversion failed: ' + (result.errors || []).join('; '));
      }
      return sendJson(res, 200, {
        ok: true,
        pdf: rel,
        outputs: result.outputs,
        removed: result.removed
      });
    }

    if (pathname === '/admin-api/convert-pdf' && req.method === 'POST') {
      const { pdf } = await readBody(req);
      const cleaned = String(pdf || '')
        .replace(/\\/g, '/')
        .replace(/^pdfs\//, '');
      const rel = `pdfs/${cleaned}`;
      const abs = path.resolve(ROOT, rel);
      if (!abs.startsWith(PDFS_DIR + path.sep) || !/\.pdf$/i.test(abs)) {
        throw new Error('invalid pdf path');
      }
      const result = await convertPdf(rel, { force: true });
      if (!result.ok) {
        throw new Error((result.errors || []).join('; ') || 'PDF conversion failed');
      }
      return sendJson(res, 200, { ok: true, outputs: result.outputs, removed: result.removed });
    }

    if (pathname === '/admin-api/convert-pdfs' && req.method === 'POST') {
      const { projectId } = await readBody(req);
      const safeId = safeSegment(projectId);
      if (!safeId) throw new Error('projectId required');
      const list = await listPdfs(safeId);
      const outputs = [];
      const removed = [];
      const errors = [];
      for (const pdf of list) {
        const result = await convertPdf(`pdfs/${pdf.key}`, { force: true });
        outputs.push(...(result.outputs || []));
        removed.push(...(result.removed || []));
        if (!result.ok) errors.push(`${pdf.name}: ${(result.errors || []).join('; ')}`);
      }
      return sendJson(res, 200, {
        ok: true,
        converted: list.length,
        outputs,
        removed,
        errors
      });
    }

    if (pathname === '/admin-api/delete-pdf' && req.method === 'POST') {
      const { pdf } = await readBody(req);
      const cleaned = String(pdf || '')
        .replace(/\\/g, '/')
        .replace(/^pdfs\//, '');
      const rel = `pdfs/${cleaned}`;
      const abs = path.resolve(ROOT, rel);
      if (!abs.startsWith(PDFS_DIR + path.sep) || !/\.pdf$/i.test(abs)) {
        throw new Error('invalid pdf path');
      }
      await fs.unlink(abs).catch(() => {});
      const result = await pruneMissingPdfs();
      return sendJson(res, 200, { ok: true, removed: result.removed || [] });
    }

    if (pathname === '/admin-api/crop-image' && req.method === 'POST') {
      const { projectId, filename, crop } = await readBody(req);
      if (!projectId || !filename) throw new Error('projectId and filename required');
      const safeId = safeSegment(projectId);
      const safeName = safeSegment(filename);
      if (!isCropSupported(safeName)) {
        throw new Error('Crop supports PNG, JPG, WebP and GIF images only');
      }
      const sourceRel = `images/${safeId}/${safeName}`;
      const sourceAbs = path.join(IMAGES_DIR, safeId, safeName);
      try {
        await fs.access(sourceAbs);
      } catch {
        throw new Error('Source image not found');
      }

      const outputRel = cropOutputFor(safeId, safeName);
      const normalized = normalizeCrop(crop);
      const dims = await generateCrop(sourceRel, outputRel, normalized);
      const opt = await runNode(OPTIMIZE_SCRIPT, [outputRel]);
      if (opt.code !== 0) {
        await removeOutputFile(outputRel);
        const detail = (opt.err || opt.out || '').trim().split('\n').filter(Boolean).pop();
        throw new Error('Optimization failed' + (detail ? ': ' + detail : ''));
      }

      const crops = await readCrops();
      crops[sourceRel] = {
        source: sourceRel,
        output: outputRel,
        crop: normalized,
        width: dims.width,
        height: dims.height
      };
      await writeCrops(crops);
      return sendJson(res, 200, {
        ok: true,
        source: sourceRel,
        output: outputRel,
        crop: normalized,
        width: dims.width,
        height: dims.height
      });
    }

    if (pathname === '/admin-api/remove-crop' && req.method === 'POST') {
      const { projectId, filename } = await readBody(req);
      if (!projectId || !filename) throw new Error('projectId and filename required');
      const safeId = safeSegment(projectId);
      const safeName = safeSegment(filename);
      const sourceRel = `images/${safeId}/${safeName}`;
      const entry = (await readCrops())[sourceRel];
      if (entry) {
        if (entry.output) await removeOutputFile(entry.output);
        // Re-read after the async work so crops created meanwhile are kept.
        const latest = await readCrops();
        if (latest[sourceRel]) {
          delete latest[sourceRel];
          await writeCrops(latest);
        }
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/admin-api/delete-image' && req.method === 'POST') {
      const { projectId, filename } = await readBody(req);
      if (!projectId || !filename) throw new Error('projectId and filename required');
      const safeId = safeSegment(projectId);
      const safeName = safeSegment(filename);
      const dir = path.join(IMAGES_DIR, safeId);

      await fs.unlink(path.join(dir, safeName)).catch(() => {});
      const stem = path.parse(safeName).name;
      const entries = await fs.readdir(dir).catch(() => []);
      for (const e of entries) {
        if (e.startsWith(stem + '@') && VARIANT_RE.test(e)) {
          await fs.unlink(path.join(dir, e)).catch(() => {});
        }
      }

      const manifest = await readJson(MANIFEST_PATH, {});
      const rel = `images/${safeId}/${safeName}`;
      if (rel in manifest) {
        delete manifest[rel];
        await writeManifest(manifest);
      }

      if (safeId === 'misc') {
        const groups = await readJson(MISC_PATH, []);
        const cleaned = (Array.isArray(groups) ? groups : []).map((group) => ({
          ...group,
          images: (Array.isArray(group.images) ? group.images : []).filter((img) => img && img.src !== rel)
        }));
        await writeMisc(cleaned);
      }

      const cropEntry = (await readCrops())[rel];
      if (cropEntry) {
        if (cropEntry.output) await removeOutputFile(cropEntry.output);
        const latest = await readCrops();
        if (latest[rel]) {
          delete latest[rel];
          await writeCrops(latest);
        }
      }
      await runNode(SEO_SCRIPT);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/admin-api/optimize' && req.method === 'POST') {
      const o = await runNode(OPTIMIZE_SCRIPT);
      const seo = await runNode(SEO_SCRIPT);
      return sendJson(res, 200, {
        ok: true,
        code: o.code,
        output: o.out,
        error: o.err,
        seo: seoPayload(seo)
      });
    }

    if (pathname === '/admin-api/translate' && req.method === 'POST') {
      const o = await runNode(TRANSLATE_SCRIPT);
      const seo = await runNode(SEO_SCRIPT);
      return sendJson(res, 200, {
        ok: true,
        code: o.code,
        output: o.out,
        error: o.err,
        seo: seoPayload(seo)
      });
    }

    if (pathname === '/admin-api/seo' && req.method === 'POST') {
      const o = await runNode(SEO_SCRIPT);
      return sendJson(res, 200, { ok: true, ...seoPayload(o) });
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    return sendJson(res, 500, { ok: false, error: e.message });
  }
}

export default function adminPlugin() {
  return {
    name: 'portfolio-admin',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (url === '/admin' || url === '/admin/') {
          res.statusCode = 302;
          res.setHeader('Location', '/admin/admin.html');
          res.end();
          return;
        }
        if (url.startsWith('/admin-api/')) {
          handleApi(req, res, url);
          return;
        }
        next();
      });
    }
  };
}

