// Single source of truth for public vs hidden projects.
//
// Public projects live in projects.json (+ public/projects.json for Vite dev)
// and are deployed by GitHub Pages. Hidden projects live in
// `_local/hidden-projects.json` (gitignored) and their image folders are kept
// out of git through the managed block in .gitignore.

import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const PROJECTS_PATH = path.join(ROOT, 'projects.json');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PUBLIC_PROJECTS_PATH = path.join(PUBLIC_DIR, 'projects.json');
export const LOCAL_DIR = path.join(ROOT, '_local');
export const HIDDEN_PROJECTS_PATH = path.join(LOCAL_DIR, 'hidden-projects.json');
export const IMAGES_DIR = path.join(ROOT, 'images');
export const GITIGNORE_PATH = path.join(ROOT, '.gitignore');

const HIDDEN_START = '# hidden-projects:start (managed by scripts/project-store.mjs)';
const HIDDEN_END = '# hidden-projects:end';

const readJson = async (p, fallback) => {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
};

const serializeProjects = (projects) => JSON.stringify(projects, null, 2) + '\n';

async function writeIfChanged(filePath, content) {
  let current = null;
  try {
    current = await fs.readFile(filePath, 'utf8');
  } catch {
    // file does not exist yet
  }
  if (current === content) return false;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
  return true;
}

const normalizeId = (id) => String(id || '').trim();

export async function readHiddenProjects() {
  const list = await readJson(HIDDEN_PROJECTS_PATH, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && normalizeId(p.id))
    .map((p) => ({ ...p, hidden: true }));
}

export async function readVisibleProjects() {
  const list = await readJson(PROJECTS_PATH, []);
  if (!Array.isArray(list)) return [];
  return list.filter((p) => p && normalizeId(p.id) && !p.hidden);
}

export async function getHiddenProjectIds() {
  const ids = new Set();
  const hidden = await readHiddenProjects();
  for (const p of hidden) ids.add(normalizeId(p.id));
  // Also catch hidden entries that were manually added to the public file
  // before the next sync.
  const raw = await readJson(PROJECTS_PATH, []);
  if (Array.isArray(raw)) {
    for (const p of raw) {
      if (p && p.hidden && normalizeId(p.id)) ids.add(normalizeId(p.id));
    }
  }
  return [...ids];
}

async function syncHiddenIgnores(hiddenIds) {
  const blockLines = [
    HIDDEN_START,
    ...hiddenIds.map((id) => `/images/${id}/`),
    HIDDEN_END
  ];
  let current = '';
  try {
    current = await fs.readFile(GITIGNORE_PATH, 'utf8');
  } catch {
    current = '';
  }
  const normalized = current.replace(/\r\n/g, '\n');
  const start = normalized.indexOf(HIDDEN_START);
  const end = normalized.indexOf(HIDDEN_END);
  let next;
  if (start !== -1 && end !== -1 && end > start) {
    const afterEnd = end + HIDDEN_END.length;
    next =
      normalized.slice(0, start) +
      blockLines.join('\n') +
      normalized.slice(afterEnd).replace(/^\n/, '');
  } else {
    const base = normalized.replace(/\s+$/, '');
    next = (base ? base + '\n\n' : '') + blockLines.join('\n') + '\n';
  }
  if (!next.endsWith('\n')) next += '\n';
  if (next !== current) await fs.writeFile(GITIGNORE_PATH, next, 'utf8');
}

// Write the split: non-hidden entries go to the deployed files, hidden entries
// go to the gitignored local store.
export async function writeAllProjects(projects) {
  const list = Array.isArray(projects) ? projects.filter((p) => p && normalizeId(p.id)) : [];
  const visible = list.filter((p) => !p.hidden).map((p) => ({ ...p }));
  const hidden = list
    .filter((p) => p.hidden)
    .map((p) => ({ ...p, hidden: true }));
  for (const p of visible) delete p.hidden;

  await writeIfChanged(PROJECTS_PATH, serializeProjects(visible));
  await writeIfChanged(PUBLIC_PROJECTS_PATH, serializeProjects(visible));
  await writeIfChanged(HIDDEN_PROJECTS_PATH, serializeProjects(hidden));
  await syncHiddenIgnores(hidden.map((p) => normalizeId(p.id)));
  return { visible, hidden };
}

// Move any hidden entries found in projects.json into the local store and
// return both lists. Safe to call repeatedly.
export async function syncProjectStore() {
  const raw = await readJson(PROJECTS_PATH, []);
  const existingHidden = await readHiddenProjects();
  const hiddenById = new Map(existingHidden.map((p) => [normalizeId(p.id), p]));
  const visible = [];
  if (Array.isArray(raw)) {
    for (const p of raw) {
      if (!p || !normalizeId(p.id)) continue;
      if (p.hidden) hiddenById.set(normalizeId(p.id), { ...p, hidden: true });
      else visible.push(p);
    }
  }
  // Public copy must never carry hidden entries; writeAllProjects rewrites both.
  const all = [...visible, ...hiddenById.values()];
  return writeAllProjects(all);
}

export async function readAllProjects() {
  const { visible, hidden } = await syncProjectStore();
  return [...visible, ...hidden];
}

// Returns hidden image paths that are still tracked by git (they would stay
// public on GitHub until untracked with `git rm -r --cached <path>`).
export function findTrackedHiddenImages(hiddenIds) {
  const tracked = [];
  for (const id of hiddenIds) {
    try {
      const out = execFileSync('git', ['ls-files', `images/${id}`], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      for (const line of out.split(/\r?\n/)) {
        if (line.trim()) tracked.push(line.trim());
      }
    } catch {
      // not a git repo or git unavailable
    }
  }
  return tracked;
}

// Remove hidden project image folders from the git index while keeping the
// local files so the admin can still edit them. The next commit then drops
// them from GitHub / GitHub Pages.
export function untrackHiddenImages(hiddenIds) {
  const untracked = [];
  for (const id of hiddenIds) {
    try {
      const out = execFileSync('git', ['ls-files', `images/${id}`], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      if (!out.trim()) continue;
      execFileSync('git', ['rm', '-r', '--cached', '--quiet', `images/${id}`], {
        cwd: ROOT,
        stdio: 'ignore'
      });
      untracked.push(`images/${id}`);
    } catch {
      // not a git repo or git unavailable
    }
  }
  return untracked;
}
