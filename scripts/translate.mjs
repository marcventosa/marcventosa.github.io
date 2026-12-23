// Translate project texts + UI strings (Catalan -> English).
// Usage: npm run translate
//
// - Each //-block's BODY (after the first single "/") is translated.
// - Title (*...*) and the subtitle's FIRST line (workshop name) are NOT
//   translated (proper names). The subtitle's remaining lines (project
//   purpose) are translated like the body.
// - $italic$ spans in the translated parts are translated too.
// - Glossary: glossary.json provides CA->EN terms (forced in the output) plus
//   protected tokens (proper nouns, acronyms, URLs, numbers) kept verbatim.
//   Editing glossary.json re-translates the affected content.
// - Incremental: results are cached by source hash in .translate-cache.json, so
//   re-running only re-translates blocks whose Catalan text changed.
//
// Config (env vars, or a .env file at the repo root):
//   TRANSLATE_DELAY   ms between requests (default 1200)
//   TRANSLATE_RETRIES retries on failure (default 4, with backoff)
//   LIBRE_URL         LibreTranslate base URL (default http://localhost:5000)
//   LIBRETRANSLATE_API_KEY  for the hosted API (set LIBRE_URL=https://libretranslate.com)
//   MYMEMORY_EMAIL    raise MyMemory's daily rate limit (e.g. your@email.com)
//   DEEPL_API_KEY     use DeepL instead of MyMemory

import { promises as fs, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { Translator } from 'deepl-node';
import { watch } from 'chokidar';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const IMAGES_DIR = path.join(ROOT, 'images');
const CACHE_PATH = path.join(ROOT, '.translate-cache.json');
const STRINGS_PATH = path.join(ROOT, 'strings.json');
const STRINGS_EN_PATH = path.join(ROOT, 'strings.en.json');
const PUBLIC_DIR = path.join(ROOT, 'public');

const DELAY = Number(process.env.TRANSLATE_DELAY) || 1200;
const RETRIES = Number(process.env.TRANSLATE_RETRIES) || 3;

// ---- .env loader (no external dependency) ----
function loadDotEnv() {
  try {
    const raw = readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  } catch (e) {
    // no .env file — env vars only
  }
}

loadDotEnv();

// Providers, tried in order:
//  1. LibreTranslate — self-hosted (docker compose up -d, default http://localhost:5000)
//     or the hosted API (set LIBRE_URL=https://libretranslate.com + LIBRETRANSLATE_API_KEY).
//  2. DeepL        — set DEEPL_API_KEY (best quality, free tier available)
//  3. MyMemory     — free, no key (always tried last)
const DEEPL_KEY = process.env.DEEPL_API_KEY || '';
const LIBRE_URL = process.env.LIBRE_URL || 'http://localhost:5000';
const LIBRE_API_KEY = process.env.LIBRETRANSLATE_API_KEY || '';
const MYMEMORY_EMAIL = process.env.MYMEMORY_EMAIL || '';
const deepl = DEEPL_KEY ? new Translator(DEEPL_KEY) : null;
let libreAvailable = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ---- Glossary --------------------------------------------------------------
const GLOSSARY_PATH = path.join(ROOT, 'glossary.json');
let glossary = { terms: {}, protected: [] };
let glossaryHash = '';

const pad = (i) => String(i).padStart(2, '0');
const LETTERS = '[A-Za-zÀ-ÖØ-öø-ÿ0-9]';

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Regex matching any of the given phrases (longest first), only when NOT
// surrounded by letters/digits (so "META" won't match inside "metallic").
function phraseRegex(phrases, flags = 'gi') {
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  return new RegExp(`(?<!${LETTERS})(?:${sorted.map(escapeRe).join('|')})(?!${LETTERS})`, flags);
}

async function loadGlossary() {
  try {
    const g = JSON.parse(await fs.readFile(GLOSSARY_PATH, 'utf8'));
    glossary = { terms: g.terms || {}, protected: g.protected || [] };
  } catch (e) {
    glossary = { terms: {}, protected: [] };
  }
  glossaryHash = hash(JSON.stringify(glossary));
}

// Replace non-translatable content with ASCII placeholders before sending to a
// provider, then restore the original values afterwards. Glossary terms become
// their English equivalent; protected names, URLs/emails and numbers are kept
// verbatim. ASCII placeholders survive every provider (MyMemory mangles the
// non-ASCII ⟦…⟧ tokens used for italics, so those are shielded here too).
function protectText(input) {
  const tokens = [];
  const glossaryHits = [];
  let text = input;

  // 1. Shield $italic$ placeholders (⟦N⟧) from all other protections below.
  text = text.replace(/⟦(\d+)⟧/g, (m) => {
    tokens.push(m);
    return `TX${pad(tokens.length - 1)}`;
  });

  // 2. Protected proper names / acronyms — kept verbatim.
  if (glossary.protected.length) {
    text = text.replace(phraseRegex(glossary.protected), (m) => {
      tokens.push(m);
      return `TX${pad(tokens.length - 1)}`;
    });
  }

  // 3. URLs / emails.
  text = text.replace(/https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.]+/g, (m) => {
    tokens.push(m);
    return `TX${pad(tokens.length - 1)}`;
  });

  // 4. Numbers & dimensions — kept verbatim by every provider.
  text = text.replace(/\b\d[\d_.,/-]*\d?\b/g, (m) => {
    tokens.push(m);
    return `TX${pad(tokens.length - 1)}`;
  });

  // 5. Glossary terms — forced to their English equivalent. Applied last so the
  //    inserted GX placeholders are never reprocessed above.
  if (Object.keys(glossary.terms).length) {
    text = text.replace(phraseRegex(Object.keys(glossary.terms)), (m) => {
      glossaryHits.push(glossary.terms[m.toLowerCase()] || m);
      return `GX${pad(glossaryHits.length - 1)}`;
    });
  }

  return {
    text,
    restore(out) {
      let s = out;
      s = s.replace(/GX(\d{2})/g, (_, i) => glossaryHits[Number(i)]);
      s = s.replace(/TX(\d{2})/g, (_, i) => tokens[Number(i)]);
      return s;
    }
  };
}

async function loadCache() {
  try {
    return JSON.parse(await fs.readFile(CACHE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

async function saveCache(cache) {
  await fs.writeFile(CACHE_PATH, JSON.stringify(cache, null, 2) + '\n', 'utf8');
}

async function translateDeepL(text) {
  const res = await deepl.translateText(text, 'ca', 'en-US');
  return res.text;
}

async function translateLibre(text) {
  const body = { q: text, source: 'ca', target: 'en', format: 'text' };
  if (LIBRE_API_KEY) body.api_key = LIBRE_API_KEY;
  const res = await fetch(`${LIBRE_URL}/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`LibreTranslate ${res.status}`);
  const json = await res.json();
  if (!json.translatedText) throw new Error('LibreTranslate empty response');
  return json.translatedText;
}

// Quick reachability check so we only use LibreTranslate when a server is up.
async function checkLibre() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(`${LIBRE_URL}/languages`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

// MyMemory caps queries at 500 BYTES (not chars; accented Catalan chars are
// 2 bytes each), so split long text into byte-safe chunks, translate each
// part, then rejoin exactly (whitespace is preserved).
const MYMEMORY_MAX_BYTES = 400;

function splitForTranslation(text, maxBytes) {
  const chunks = [];
  const tokens = text.match(/\S+\s*/g) || [text];
  let current = '';
  const push = () => { if (current) { chunks.push(current); current = ''; } };

  for (const tok of tokens) {
    if (Buffer.byteLength(tok, 'utf8') > maxBytes) {
      // Pathological single token (long word/URL): hard-split by characters.
      push();
      let rest = tok;
      while (rest.length) {
        let take = rest.length;
        while (take > 1 && Buffer.byteLength(rest.slice(0, take), 'utf8') > maxBytes) take--;
        chunks.push(rest.slice(0, take));
        rest = rest.slice(take);
      }
      continue;
    }
    if (Buffer.byteLength(current + tok, 'utf8') > maxBytes) push();
    current += tok;
  }
  push();
  return chunks;
}

async function translateMyMemory(text) {
  const chunks = splitForTranslation(text, MYMEMORY_MAX_BYTES);
  const parts = [];
  for (const chunk of chunks) {
    const de = MYMEMORY_EMAIL ? `&de=${encodeURIComponent(MYMEMORY_EMAIL)}` : '';
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=ca|en${de}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`MyMemory ${res.status}`);
    const json = await res.json();
    const out = json.responseData && json.responseData.translatedText;
    if (!out) throw new Error('MyMemory empty response');
    if (out.includes('QUERY LENGTH LIMIT EXCEEDED')) throw new Error('MyMemory query too long');
    if (out.includes('USED ALL AVAILABLE FREE TRANSLATIONS')) {
      throw new Error('MyMemory daily limit reached — set MYMEMORY_EMAIL, DEEPL_API_KEY, or run LibreTranslate');
    }
    parts.push(out);
    if (chunks.length > 1) await sleep(DELAY);
  }
  return parts.join('');
}

async function translateOne(text) {
  if (!text || !text.trim()) return text;

  const { text: safe, restore } = protectText(text);
  const providers = [];
  if (libreAvailable) providers.push(['libre', translateLibre]);
  if (deepl) providers.push(['deepl', translateDeepL]);
  providers.push(['mymemory', translateMyMemory]);

  for (const [name, fn] of providers) {
    let lastErr;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        return restore(await fn(safe));
      } catch (e) {
        lastErr = e;
        if (attempt < RETRIES) {
          const wait = DELAY * Math.pow(2, attempt);
          console.warn(`  ${name}: retrying in ${wait}ms (${e.message})`);
          await sleep(wait);
        }
      }
    }
    console.warn(`  ${name}: failed, trying next provider (${lastErr && lastErr.message})`);
  }

  console.warn('  all providers failed, no translation produced');
  return null;
}

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walk(p)));
    else if (e.name === 'text.txt') files.push(p);
  }
  return files;
}

// Translate text while protecting formatted spans: $italic$, **bold** and
// __underline__. Each span is translated separately and the markers restored;
// nested formatting is handled recursively.
async function translateFormatted(text) {
  const tokens = [];
  const re = /\*\*([^*]+)\*\*|\$([^$]+)\$|__([^_]+)__/g;
  const protectedText = text.replace(re, (_match, bold, italic, underline) => {
    const open = bold != null ? '**' : italic != null ? '$' : '__';
    tokens.push({ open, inner: bold ?? italic ?? underline });
    return `⟦${tokens.length - 1}⟧`;
  });

  const out = await translateOne(protectedText);
  await sleep(DELAY);
  if (out == null) return null;

  let restored = out;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const inner = await translateFormatted(token.inner);
    if (inner == null) return null;
    restored = restored.replace(new RegExp(`⟦${i}⟧`), `${token.open}${inner}${token.open}`);
  }
  return restored;
}

// Translate a block's translatable text, preserving the untranslatable parts:
// the *title* and the subtitle's first line (workshop name). The subtitle's
// remaining lines (project purpose) and the body are translated.
async function translateBlock(block, cache) {
  const key = hash('v4:' + block + ':' + glossaryHash);
  if (cache[key] != null) return cache[key];

  let header = block;
  let body = '';
  const sep = block.indexOf('/');
  if (sep !== -1) {
    header = block.slice(0, sep).trim();
    body = block.slice(sep + 1).trim();
  }

  // Parse header: *title* + subtitle (line 1 = workshop name, untranslated;
  // the rest = purpose, translated like the body).
  let title = '';
  let workshop = '';
  let purpose = '';
  const titleMatch = header.match(/\*([^*]+)\*/);
  let headerRest = header;
  if (titleMatch) {
    title = titleMatch[0];
    headerRest = header.replace(/\*[^*]+\*/, '').trim();
  }
  const headerLines = headerRest.split('\n');
  workshop = (headerLines[0] || '').trim();
  purpose = headerLines.slice(1).join('\n').trim();

  const translatedPurpose = purpose ? await translateFormatted(purpose) : '';
  if (translatedPurpose == null) return null;
  const translatedBody = body ? await translateFormatted(body) : '';
  if (translatedBody == null) return null;

  const newHeader = [title, workshop, translatedPurpose].filter(Boolean).join('\n');
  const result = newHeader
    ? `${newHeader}\n/\n${translatedBody}`
    : (sep === 0 ? `/\n${translatedBody}` : translatedBody);
  cache[key] = result;
  await saveCache(cache);
  return result;
}

async function translateStrings(cache) {
  try {
    const src = JSON.parse(await fs.readFile(STRINGS_PATH, 'utf8'));
    let prev = {};
    try {
      prev = JSON.parse(await fs.readFile(STRINGS_EN_PATH, 'utf8'));
    } catch {
      // no previous English file
    }
    const out = {};
    for (const [key, value] of Object.entries(src)) {
      const ckey = 's:v2:' + key;
      if (cache[ckey] != null && cache[`${ckey}:src`] === hash(value) && cache[`${ckey}:gl`] === glossaryHash) {
        out[key] = cache[ckey];
      } else {
        const translated = await translateOne(value);
        await sleep(DELAY);
        if (translated == null) {
          console.warn(`  string "${key}": keeping previous English text`);
          out[key] = prev[key] != null ? prev[key] : value;
          continue;
        }
        out[key] = translated;
        cache[ckey] = out[key];
        cache[`${ckey}:src`] = hash(value);
        cache[`${ckey}:gl`] = glossaryHash;
        await saveCache(cache);
      }
    }
    await fs.writeFile(STRINGS_EN_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(PUBLIC_DIR, 'strings.en.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log('Translated strings: strings.json -> strings.en.json (and public/)');
  } catch (e) {
    console.warn('Could not translate strings.json:', e.message);
  }
}

async function translateProfile(cache) {
  const srcPath = path.join(ROOT, 'profile.txt');
  try {
    const content = (await fs.readFile(srcPath, 'utf8')).replace(/\r\n?/g, '\n').trim();
    const key = 'profile:v2';
    let out;
    if (cache[key] != null && cache[`${key}:src`] === hash(content) && cache[`${key}:gl`] === glossaryHash) {
      out = cache[key];
    } else {
      out = await translateOne(content);
      await sleep(DELAY);
      if (out == null) {
        console.warn('  profile.txt: translation failed, keeping existing English text');
        return;
      }
      cache[key] = out;
      cache[`${key}:src`] = hash(content);
      cache[`${key}:gl`] = glossaryHash;
      await saveCache(cache);
    }
    const body = out + '\n';
    await fs.writeFile(path.join(ROOT, 'profile.en.txt'), body, 'utf8');
    await fs.writeFile(path.join(PUBLIC_DIR, 'profile.en.txt'), body, 'utf8');
    console.log('Translated profile: profile.txt -> profile.en.txt (and public/)');
  } catch (e) {
    console.warn('Could not translate profile.txt:', e.message);
  }
}

async function main() {
  const cache = await loadCache();
  await loadGlossary();
  console.log(`Glossary: ${Object.keys(glossary.terms).length} terms, ${glossary.protected.length} protected words`);
  libreAvailable = await checkLibre();
  if (libreAvailable) console.log(`LibreTranslate: ${LIBRE_URL}`);
  else console.warn(`LibreTranslate not reachable at ${LIBRE_URL} — using fallbacks.`);

  const files = await walk(IMAGES_DIR);
  if (!files.length) {
    console.log('No text.txt files found.');
  } else {
    for (const file of files) {
      const content = (await fs.readFile(file, 'utf8')).replace(/\r\n?/g, '\n');
      const blocks = content.split('//').map((b) => b.trim()).filter((b) => b);

      const outBlocks = [];
      let failed = false;
      for (const block of blocks) {
        const translated = await translateBlock(block, cache);
        if (translated == null) {
          failed = true;
          break;
        }
        outBlocks.push(translated);
      }

      if (failed) {
        console.warn(`  ${path.relative(ROOT, file)}: translation failed, keeping existing text.en.txt`);
        continue;
      }

      const out = outBlocks.join('\n\n//\n\n');
      const outPath = file.replace(/text\.txt$/, 'text.en.txt');
      await fs.writeFile(outPath, out + '\n', 'utf8');
      console.log(`Translated: ${path.relative(ROOT, file)} -> ${path.relative(ROOT, outPath)}`);
    }
  }

  await translateStrings(cache);
  await translateProfile(cache);

  console.log('\nDone. Review/edit generated files (titles/subtitles left untranslated).');
  console.log('Re-run any time — only changed blocks will be re-translated.');
}

const isWatch = process.argv.includes('--watch');

async function run() {
  try {
    await main();
  } catch (e) {
    console.error(e);
  }
}

if (isWatch) {
  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      run();
    }, 500); // debounce
  };

  const watcher = watch(
    ['images/**/text.txt', 'strings.json', 'profile.txt', 'glossary.json'],
    {
      ignoreInitial: true,
      ignored: ['**/*.en.txt', '.translate-cache.json', '**/node_modules/**']
    }
  );
  watcher.on('add', schedule);
  watcher.on('change', schedule);
  watcher.on('unlink', schedule);

  console.log('Watching for .txt changes — Ctrl+C to stop.');
  run();
} else {
  run();
}
