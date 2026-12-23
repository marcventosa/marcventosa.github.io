// Shared PDF → PNG conversion queue used by the Vite watcher and the admin.
// Serializes conversions so overlapping manifest/state writes never race, and
// deduplicates the add/change events fired by the watcher and the admin upload.

import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PDF_ROOT = path.join(ROOT, 'pdfs');
const SCRIPT = path.join(__dirname, 'pdf-to-png.py');
const PYTHON = process.env.PYTHON || 'python';

let queue = Promise.resolve();
const inFlight = new Map();
const doneSignatures = new Map();

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => {},
    () => {}
  );
  return run;
}

function parseResult(stdout) {
  const lines = String(stdout || '')
    .trim()
    .split(/\r?\n/)
    .reverse();
  for (const line of lines) {
    if (!line.trim().startsWith('{')) continue;
    try {
      return JSON.parse(line);
    } catch {
      // keep looking
    }
  }
  return null;
}

export async function convertPdf(relPath, { force = false } = {}) {
  const rel = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '');
  const abs = path.resolve(ROOT, rel);
  if (!(abs === PDF_ROOT || abs.startsWith(PDF_ROOT + path.sep))) {
    return { ok: false, code: 1, outputs: [], removed: [], errors: ['PDF path outside pdfs/'] };
  }

  let stat;
  try {
    stat = await fs.stat(abs);
  } catch {
    return { ok: false, code: 1, outputs: [], removed: [], errors: [`PDF not found: ${rel}`] };
  }
  if (!stat.isFile() || path.extname(rel).toLowerCase() !== '.pdf') {
    return { ok: false, code: 1, outputs: [], removed: [], errors: [`Not a PDF: ${rel}`] };
  }

  const signature = `${stat.mtimeMs}:${stat.size}`;
  if (!force) {
    if (doneSignatures.get(rel) === signature) {
      return { ok: true, skipped: true, code: 0, outputs: [], removed: [], errors: [] };
    }
    if (inFlight.has(rel)) return inFlight.get(rel);
  }

  const job = enqueue(
    () =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        const child = spawn(PYTHON, [SCRIPT, '--json', rel], { cwd: ROOT });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => (out += d.toString()));
        child.stderr.on('data', (d) => (err += d.toString()));
        child.on('error', (e) => {
          finish({ ok: false, code: 1, outputs: [], removed: [], errors: [e.message], rawOut: out, rawErr: err });
        });
        child.on('close', (code) => {
          const parsed = parseResult(out);
          const errors = parsed?.errors?.length ? parsed.errors : code === 0 ? [] : [err || out || 'PDF conversion failed'];
          if (code === 0 && parsed?.ok !== false) {
            doneSignatures.set(rel, signature);
            finish({
              ok: true,
              code: 0,
              outputs: parsed?.outputs || [],
              removed: parsed?.removed || [],
              errors: [],
              rawOut: out,
              rawErr: err
            });
          } else {
            doneSignatures.delete(rel);
            finish({
              ok: false,
              code: code || 1,
              outputs: parsed?.outputs || [],
              removed: parsed?.removed || [],
              errors,
              rawOut: out,
              rawErr: err
            });
          }
        });
      })
  );

  if (!force) inFlight.set(rel, job);
  try {
    return await job;
  } finally {
    if (!force) inFlight.delete(rel);
  }
}

function stateSignature(stat) {
  return `${Math.round(stat.mtimeMs * 1_000_000)}:${stat.size}`;
}

async function walkPdfs(dir) {
  const out = [];
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walkPdfs(full)));
    else if (entry.isFile() && /\.pdf$/i.test(entry.name)) out.push(full);
  }
  return out;
}

// Convert only PDFs whose source changed or whose PNG outputs are missing.
// Used at dev-server startup so edits made while Vite was closed are picked up.
export async function syncPdfs() {
  let state = {};
  try {
    state = JSON.parse(await fs.readFile(path.join(PDF_ROOT, '.pdf-state.json'), 'utf8'));
  } catch {
    state = {};
  }
  const pdfs = await walkPdfs(PDF_ROOT);
  const results = [];
  for (const file of pdfs) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const key = rel.replace(/^pdfs\//, '');
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      continue;
    }
    const entry = state[key];
    let upToDate =
      entry &&
      entry.signature === stateSignature(stat) &&
      Array.isArray(entry.outputs) &&
      entry.outputs.length > 0;
    if (upToDate) {
      for (const out of entry.outputs) {
        try {
          await fs.access(path.resolve(ROOT, out));
        } catch {
          upToDate = false;
          break;
        }
      }
    }
    if (upToDate) continue;
    const result = await convertPdf(rel, { force: true });
    results.push({ rel, ...result });
  }
  return results;
}

// Remove PNG outputs whose source PDF no longer exists (tracked by the private
// pdfs/.pdf-state.json ledger). PNGs never generated from a PDF are untouched.
export async function pruneMissingPdfs() {
  return enqueue(
    () =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        const child = spawn(PYTHON, [SCRIPT, '--prune-missing', '--json'], { cwd: ROOT });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => (out += d.toString()));
        child.stderr.on('data', (d) => (err += d.toString()));
        child.on('error', (e) => finish({ ok: false, removed: [], errors: [e.message] }));
        child.on('close', (code) => {
          const parsed = parseResult(out);
          finish({
            ok: code === 0 && parsed?.ok !== false,
            removed: parsed?.removed || [],
            errors: parsed?.errors?.length ? parsed.errors : code === 0 ? [] : [err || out || 'prune failed'],
            rawOut: out,
            rawErr: err
          });
        });
      })
  );
}

export { PDF_ROOT, ROOT };
