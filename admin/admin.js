// Admin UI: visual editor for projects, gallery entries, text fragments and images.

const $ = (sel) => document.querySelector(sel);

let state = null; // { projects, misc, manifest, fragments:{id:[...]}, images:{id:[...]}, orphans }
let currentId = null;
let miscMode = false;
let selectedMiscGroup = 0;
let miscDirty = false;
let miscNeedsSeo = false;
let uploadMode = 'library';
const adminChannel = 'BroadcastChannel' in window ? new BroadcastChannel('portfolio-admin') : null;

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || 'HTTP ' + res.status);
  return data;
}

let statusTimer = null;
function status(msg, isError = false) {
  const el = $('#status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  clearTimeout(statusTimer);
  if (msg) statusTimer = setTimeout(() => { el.textContent = ''; }, 7000);
}

let busyCount = 0;

function syncBusyButtons() {
  if (busyCount <= 0) {
    document.querySelectorAll('button[data-busy-locked]').forEach((b) => {
      b.disabled = false;
      delete b.dataset.busyLocked;
    });
    return;
  }
  document.querySelectorAll('button').forEach((b) => {
    if (b.closest('#project-list')) return;
    if (b.disabled || b.dataset.busyLocked) return;
    b.disabled = true;
    b.dataset.busyLocked = '1';
  });
}

function setBusy(on) {
  busyCount = Math.max(0, busyCount + (on ? 1 : -1));
  syncBusyButtons();
}

function btn(label, onClick, cls = '') {
  const b = document.createElement('button');
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}

function imgUrl(id, name) {
  return '/images/' + encodeURIComponent(id) + '/' + encodeURIComponent(name);
}

function urlForRel(rel) {
  return '/' + String(rel).split('/').map(encodeURIComponent).join('/');
}

// Click a gallery thumbnail to open it full size in a lightbox overlay.
function ensureLightbox() {
  let el = $('#lightbox');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'lightbox';
  el.className = 'lightbox hidden';
  const im = document.createElement('img');
  im.alt = '';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'lightbox-close';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Close');
  el.append(im, close);
  el.addEventListener('click', () => el.classList.add('hidden'));
  document.body.appendChild(el);
  return el;
}

function openLightbox(url) {
  const el = ensureLightbox();
  el.querySelector('img').src = url;
  el.classList.remove('hidden');
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const el = document.getElementById('lightbox');
  if (el) el.classList.add('hidden');
});

const srcToFilename = (src) => String(src).split('/').pop();

// Mirror of the public site's project-loader imageFilter(): builds the CSS
// filter string for an entry's bw / contrast / threshold / negative options,
// so the admin thumbnail previews exactly what the live image will look like.
function entryFilter(entry) {
  const boost = entry.negative && entry.negativeBrightness
    ? `brightness(${(entry.negativeBrightness / 100).toFixed(2)})`
    : '';
  if (entry.threshold) {
    const t = Math.min(0.99, Math.max(0.01, entry.threshold / 100));
    const b = 0.5 / t;
    const filter = `grayscale(100%) brightness(${b.toFixed(3)}) contrast(1000)`;
    return entry.negative ? `${filter} invert(1)${boost ? ` ${boost}` : ''}` : filter;
  }
  const parts = [];
  if (entry.negative && entry.negativeColor) {
    // Colour-preserving negative: invert lightness, then rotate the hue back
    // so the image keeps approximately its original colours.
    if (entry.contrast != null) parts.push(`contrast(${entry.contrast}%)`);
    parts.push('invert(1)', 'hue-rotate(180deg)');
    if (boost) parts.push(boost);
    return parts.join(' ');
  }
  if (entry.bw || entry.negative) parts.push('grayscale(100%)');
  if (entry.contrast != null) parts.push(`contrast(${entry.contrast}%)`);
  if (entry.negative) {
    parts.push('invert(1)');
    if (boost) parts.push(boost);
  }
  return parts.join(' ') || '';
}

// Re-apply the current filter to every thumbnail in an entry card, called live
// as the B&W / contrast / threshold controls change.
function refreshThumbs(card, entry) {
  const filter = entryFilter(entry);
  card.querySelectorAll('.thumb img').forEach((im) => { im.style.filter = filter; });
}

// Update an entry's summary text and thumbnails after an option changes.
function refreshCard(entry, idx) {
  const card = document.querySelectorAll('#gallery-list .entry')[idx];
  if (!card) return;
  const summary = card.querySelector('.summary');
  if (summary) summary.textContent = summarize(entry);
  refreshThumbs(card, entry);
}

const fragLabel = (i) => 'text' + (i + 1);
function labelToIndex(label) {
  const m = /^text(\d+)$/.exec(String(label || '').trim().toLowerCase());
  return m ? parseInt(m[1], 10) - 1 : null;
}

function activeId() {
  return miscMode ? 'misc' : currentId;
}
function project() {
  return state.projects.find((p) => p.id === currentId);
}
function frags() {
  if (!state.fragments[currentId]) state.fragments[currentId] = [];
  return state.fragments[currentId];
}
function miscGroups() {
  if (!Array.isArray(state.misc)) state.misc = [];
  return state.misc;
}
function miscLibrary() {
  return (state.images && state.images.misc) || [];
}
function library() {
  return (state.images && state.images[activeId()]) || [];
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// ---- Load / resolve ----

async function loadState() {
  state = await api('/admin-api/state');
  if (!Array.isArray(state.misc)) state.misc = [];
  if (!state.images) state.images = {};
  if (!Array.isArray(state.images.misc)) state.images.misc = [];
  resolveLinks();
  const ids = state.projects.map((p) => p.id);
  if (!ids.includes(currentId)) currentId = ids[0] || null;
  if (selectedMiscGroup >= state.misc.length) selectedMiscGroup = Math.max(0, state.misc.length - 1);
  renderAll();
}

function resolveLinks() {
  for (const p of state.projects) {
    const fr = state.fragments[p.id] || [];
    for (const e of p.gallery || []) {
      const i = labelToIndex(e.text);
      e.__frag = i != null && i < fr.length ? i : null;
    }
  }
}

function renderAll() {
  renderProjectList();
  renderOrphans();
  applyModeVisibility();
  renderGallery();
  renderMisc();
  renderFragments();
  renderLibrary();
  renderPdfs();
  syncHiddenCheckbox();
  syncBusyButtons();
}

function applyModeVisibility() {
  $('#misc-panel').classList.toggle('hidden', !miscMode);
  $('#gallery-panel').classList.toggle('hidden', miscMode);
  $('#fragments-panel').classList.toggle('hidden', miscMode);
  $('#pdfs-panel').classList.toggle('hidden', miscMode);
  $('#btn-misc').classList.toggle('active', miscMode);
  const hint = $('#library-hint');
  if (hint) {
    hint.innerHTML = miscMode
      ? 'Images in <code>images/misc/</code>. "＋" appends to the selected misc group (or creates one); "🗑" deletes the file + WebP variants and removes it from misc.'
      : 'Images in <code>images/&lt;project&gt;/</code>. "＋" appends to gallery; "🗑" deletes the file + WebP variants.';
  }
}

// ---- Project list / hidden / orphans ----

function renderProjectList() {
  const list = $('#project-list');
  list.innerHTML = '';
  state.projects.forEach((p, index) => {
    const li = document.createElement('li');
    li.className = 'project-row';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'project-item' + (!miscMode && p.id === currentId ? ' active' : '');
    b.dataset.id = p.id;
    b.textContent = (p.label || p.id.toUpperCase()) + (p.hidden ? ' · hidden' : '');
    b.title = p.id;
    li.appendChild(b);

    const move = document.createElement('div');
    move.className = 'project-move';
    const up = btn('↑', () => moveProject(p.id, -1));
    up.title = 'Move up';
    up.disabled = index === 0;
    const down = btn('↓', () => moveProject(p.id, 1));
    down.title = 'Move down';
    down.disabled = index === state.projects.length - 1;
    move.appendChild(up);
    move.appendChild(down);
    li.appendChild(move);

    list.appendChild(li);
  });
}

function moveProject(id, delta) {
  const index = state.projects.findIndex((p) => p.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= state.projects.length) return;
  const [p] = state.projects.splice(index, 1);
  state.projects.splice(target, 0, p);
  renderProjectList();
  markDirty();
  status('Project order changed — saving…');
}

function syncHiddenCheckbox() {
  const p = project();
  $('#project-hidden').checked = !!p?.hidden;
}

function renderOrphans() {
  const wrap = $('#orphans');
  wrap.innerHTML = '';
  const list = state.orphans || [];
  if (!list.length) return;
  const label = document.createElement('span');
  label.className = 'orphans-label';
  label.textContent = 'Orphan folders: ';
  wrap.appendChild(label);
  for (const o of list) {
    const b = document.createElement('button');
    b.textContent = `+ ${o.id}`;
    b.title = 'Create project from folder';
    b.addEventListener('click', () => createProject(o.id));
    wrap.appendChild(b);
  }
}

async function createProject(id) {
  setBusy(true);
  try {
    await api('/admin-api/create-project', { id });
    await loadState();
    currentId = id;
    renderAll();
    status('Created project ' + id);
  } catch (e) {
    status('Create failed: ' + e.message, true);
  }
  setBusy(false);
}

// ---- Gallery ----

function entryType(e) {
  if (Array.isArray(e.src) && e.src.length >= 2) return 'dual';
  if (e.src) return e.__frag != null ? 'imgtext' : 'img';
  return 'text';
}

function summarize(e) {
  let s;
  if (Array.isArray(e.src)) s = e.src.map(srcToFilename).join(' + ');
  else if (e.src) s = srcToFilename(e.src);
  else s = '(no image)';
  if (e.bw) s += ' · B&W';
  if (e.contrast != null) s += ` · C${e.contrast}%`;
  if (e.threshold) s += ` · T${e.threshold}`;
  if (e.negative) {
    s += e.negativeColor ? ' · NEG COLOR' : ' · NEG';
    if (e.negativeBrightness) s += ` · W${e.negativeBrightness}%`;
  }
  if (e.caption) s += ' · ' + e.caption;
  return s;
}

function renderGallery() {
  const list = $('#gallery-list');
  list.innerHTML = '';
  const p = project();
  if (!p) return;
  if (!p.gallery.length) {
    list.innerHTML = '<li class="empty">No entries yet. Add one above.</li>';
    return;
  }
  p.gallery.forEach((entry, idx) => list.appendChild(buildEntryCard(entry, idx)));
}

function buildEntryCard(entry, idx) {
  const li = document.createElement('li');
  li.className = 'entry';

  // Top row: type badge, file summary, row actions.
  const head = document.createElement('div');
  head.className = 'entry-head';

  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = { img: 'IMG', dual: 'IMG×2', imgtext: 'IMG+TXT', text: 'TXT' }[entryType(entry)];
  head.appendChild(badge);

  const summary = document.createElement('span');
  summary.className = 'summary';
  summary.textContent = summarize(entry);
  head.appendChild(summary);

  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    btn('↑', () => moveEntry(idx, -1)),
    btn('↓', () => moveEntry(idx, 1)),
    btn('✎', () => toggleRawJson(li, idx)),
    btn('🗑', () => deleteEntryFiles(idx), 'danger'),
    btn('✕', () => removeEntry(idx))
  );
  head.appendChild(actions);

  li.appendChild(head);

  // Two-column body: the image fills the left column at full card height,
  // the setup controls sit to its right.
  const grid = document.createElement('div');
  grid.className = 'entry-main';

  const thumb = document.createElement('div');
  thumb.className = 'thumb';
  const addThumb = (s) => {
    const filename = srcToFilename(s);
    const cropEntry = state.crops && state.crops[s];
    const url = cropEntry && cropEntry.output ? urlForRel(cropEntry.output) : imgUrl(currentId, filename);
    const cell = document.createElement('div');
    cell.className = 'thumb-cell';
    const im = document.createElement('img');
    im.src = url;
    im.loading = 'lazy';
    im.title = 'Click to enlarge';
    im.addEventListener('click', (e) => { e.stopPropagation(); openLightbox(url); });
    cell.appendChild(im);
    if (/\.(png|jpe?g|webp|gif)$/i.test(filename)) {
      const cropBtn = btn('Crop', () => openCropEditor(filename), 'thumb-crop' + (cropEntry ? ' has-crop' : ''));
      cropBtn.title = 'Crop (original kept)';
      cropBtn.addEventListener('click', (e) => e.stopPropagation());
      cell.appendChild(cropBtn);
    }
    thumb.appendChild(cell);
  };
  if (Array.isArray(entry.src)) {
    entry.src.forEach(addThumb);
  } else if (entry.src) {
    addThumb(entry.src);
  }
  // Preview the entry's bw / contrast / threshold settings on the thumbnail.
  const filter = entryFilter(entry);
  if (filter) thumb.querySelectorAll('img').forEach((im) => { im.style.filter = filter; });
  const hasThumb = thumb.childElementCount > 0;
  if (hasThumb) grid.appendChild(thumb);

  // Editor body
  const body = document.createElement('div');
  body.className = 'entry-body';
  body.appendChild(buildEntryEditor(entry, idx));
  grid.appendChild(body);

  if (hasThumb) li.appendChild(grid);
  else li.appendChild(body);

  // Raw JSON editor (hidden)
  const json = document.createElement('div');
  json.className = 'json-editor';
  li.appendChild(json);

  return li;
}

function buildEntryEditor(entry, idx) {
  const wrap = document.createElement('div');
  wrap.className = 'editor-grid';
  const type = entryType(entry);

  // Image select(s)
  if (type === 'dual') {
    wrap.appendChild(field('Image left', imageSelect(entry, 0)));
    wrap.appendChild(field('Image right', imageSelect(entry, 1)));
  } else if (type === 'img' || type === 'imgtext') {
    wrap.appendChild(field('Image', imageSelect(entry, 0)));
  }

  // Alt + caption (the caption is independent from the linked text fragment).
  if (type !== 'text') {
    wrap.appendChild(field('Alt', altInput(entry)));
    wrap.appendChild(captionCard(entry));
  }

  // Image adjustments grouped in their own subcard for clarity.
  if (type !== 'text') {
    wrap.appendChild(adjustmentsCard(entry, idx));
  }

  // Text link + side (single images only; dual excluded per scope)
  if (type === 'img' || type === 'imgtext') {
    wrap.appendChild(field('Linked text', fragSelect(entry)));
    if (entry.__frag != null) {
      wrap.appendChild(field('Text side', textSideSelect(entry)));
    }
  }

  return wrap;
}

// Subcard grouping the visual image adjustments: height, B&W, contrast,
// black threshold and negative inversion.
function adjustmentsCard(entry, idx) {
  const card = document.createElement('div');
  card.className = 'subcard';

  const title = document.createElement('div');
  title.className = 'subcard-title';
  title.textContent = 'Image adjustments';
  card.appendChild(title);

  const grid = document.createElement('div');
  grid.className = 'subcard-grid';

  const type = entryType(entry);
  if (type === 'dual') {
    grid.appendChild(field('Height left', heightSlider(entry, 0)));
    grid.appendChild(field('Height right', heightSlider(entry, 1)));
  } else if (type === 'img' || type === 'imgtext') {
    grid.appendChild(field('Height', heightSlider(entry, 0)));
  }
  grid.appendChild(field('B&W', bwInput(entry, idx)));
  const keepColors = field('Keep colours', negativeColorInput(entry, idx));
  keepColors.hidden = !entry.negative;
  const whiteBoost = field(
    'White boost',
    imageSlider(entry, 'negativeBrightness', 100, 250, 100, 'Lift the whites after inversion. For fine CAD lines try 150–180.', idx)
  );
  whiteBoost.hidden = !entry.negative;
  const leftMargin = field(
    'Left margin (vw)',
    imageSlider(entry, 'negativeMargin', 0, 10, 0, 'Black space to the left of the image (0 = none)', idx)
  );
  leftMargin.hidden = !entry.negative;
  grid.appendChild(field('Negative', negativeInput(entry, idx, (on) => {
    keepColors.hidden = !on;
    whiteBoost.hidden = !on;
    leftMargin.hidden = !on;
  })));
  grid.appendChild(keepColors);
  grid.appendChild(whiteBoost);
  grid.appendChild(leftMargin);
  grid.appendChild(field('Contrast', imageSlider(entry, 'contrast', 50, 400, 100, 'Contrast around the original (100 = unchanged)', idx)));
  grid.appendChild(field('Black threshold', imageSlider(entry, 'threshold', 0, 100, 0, 'Pixels darker than the threshold become black, lighter become white (0 = off). Great for scanned line plans.', idx)));

  card.appendChild(grid);
  return card;
}

function field(label, control) {
  const d = document.createElement('label');
  d.className = 'field';
  const s = document.createElement('span');
  s.textContent = label;
  d.appendChild(s);
  d.appendChild(control);
  return d;
}

function imageSelect(entry, slot) {
  const sel = document.createElement('select');
  sel.innerHTML = '<option value="">(none)</option>';
  for (const name of library()) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  }
  const current = slot === 0 ? entry.src : (Array.isArray(entry.src) ? entry.src[1] : undefined);
  const curName = current ? srcToFilename(current) : '';
  if (curName) sel.value = curName;

  sel.addEventListener('change', () => {
    const name = sel.value;
    if (!name) {
      if (slot === 0) delete entry.src;
      else if (Array.isArray(entry.src)) entry.src.splice(1, 1);
    } else {
      const src = 'images/' + currentId + '/' + name;
      if (slot === 0) entry.src = src;
      else {
        if (!Array.isArray(entry.src)) entry.src = [entry.src, src];
        else entry.src[1] = src;
      }
      rerenderEntrySummary();
    }
    markDirty();
  });
  return sel;
}

function heightSlider(entry, slot) {
  const wrap = document.createElement('div');
  wrap.className = 'height';

  const range = document.createElement('input');
  range.type = 'range';
  range.min = 0;
  range.max = 100;
  range.step = 1;

  const num = document.createElement('input');
  num.type = 'number';
  num.min = 0;
  num.max = 100;
  num.placeholder = 'auto';
  num.style.width = '3.2rem';

  const auto = document.createElement('input');
  auto.type = 'checkbox';
  auto.title = 'Auto (no height cap)';

  const autoLbl = document.createElement('label');
  autoLbl.className = 'check';
  autoLbl.appendChild(auto);
  autoLbl.appendChild(document.createTextNode('auto'));

  function getVal() {
    if (slot === 0) {
      return typeof entry.imageHeight === 'number' ? entry.imageHeight : null;
    }
    if (Array.isArray(entry.imageHeight)) {
      return typeof entry.imageHeight[1] === 'number' ? entry.imageHeight[1] : null;
    }
    return null;
  }
  function setVal(v) {
    if (slot === 0) {
      if (v == null) delete entry.imageHeight;
      else entry.imageHeight = v;
    } else {
      const arr = Array.isArray(entry.imageHeight) ? entry.imageHeight.slice() : [entry.imageHeight, null];
      arr[1] = v;
      if (arr[0] == null && arr[1] == null) delete entry.imageHeight;
      else entry.imageHeight = arr;
    }
  }

  const v = getVal();
  range.value = v == null ? 60 : v;
  num.value = v == null ? '' : v;
  auto.checked = v == null;

  range.addEventListener('input', () => {
    num.value = range.value;
    setVal(parseInt(range.value, 10));
    auto.checked = false;
    markDirty();
  });
  num.addEventListener('input', () => {
    const n = num.value === '' ? null : parseInt(num.value, 10);
    if (n == null) { auto.checked = true; setVal(null); }
    else { range.value = Math.max(0, Math.min(100, n)); setVal(Math.max(0, Math.min(100, n))); }
    markDirty();
  });
  auto.addEventListener('change', () => {
    if (auto.checked) { setVal(null); num.value = ''; }
    else { setVal(parseInt(range.value, 10)); num.value = range.value; }
    markDirty();
  });

  wrap.append(range, num, autoLbl);
  return wrap;
}

function altInput(entry) {
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.value = entry.alt || '';
  inp.placeholder = 'alt text';
  inp.addEventListener('input', () => { entry.alt = inp.value; markDirty(); });
  return inp;
}

// Optional "peu de foto": a short caption shown under the image. It is stored
// on the entry as `caption` (Catalan) and `captionEn` (English) and rendered
// independently from the linked text fragments (title/subtitle/body).
function captionCard(entry) {
  const card = document.createElement('div');
  card.className = 'subcard';

  const title = document.createElement('div');
  title.className = 'subcard-title';
  title.textContent = 'Photo caption (peu de foto)';
  card.appendChild(title);

  const grid = document.createElement('div');
  grid.className = 'subcard-grid';
  grid.appendChild(field('CA', captionInput(entry, 'caption', 'Short caption under the image')));
  grid.appendChild(field('EN (optional)', captionInput(entry, 'captionEn', 'English caption; falls back to CA')));
  card.appendChild(grid);

  return card;
}

function captionInput(entry, key, placeholder) {
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.value = entry[key] || '';
  inp.placeholder = placeholder;
  inp.addEventListener('input', () => {
    const value = inp.value.trim();
    if (value) entry[key] = inp.value;
    else delete entry[key];
    markDirty();
    refreshCard(entry, project().gallery.indexOf(entry));
  });
  return inp;
}

function bwInput(entry, idx) {
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!entry.bw;
  cb.title = 'Render this image in black & white';
  cb.addEventListener('change', () => {
    if (cb.checked) entry.bw = true;
    else delete entry.bw;
    markDirty();
    refreshCard(entry, idx);
  });
  return cb;
}

// Invert the image to a black & white negative. Kept as its own flag so it can
// be combined with contrast or the black threshold. onChange reveals the
// "Keep colours" and "White boost" options only while negative is active.
function negativeInput(entry, idx, onChange) {
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!entry.negative;
  cb.title = 'Render this image as a black & white negative';
  cb.addEventListener('change', () => {
    if (cb.checked) entry.negative = true;
    else delete entry.negative;
    markDirty();
    refreshCard(entry, idx);
    if (onChange) onChange(cb.checked);
  });
  return cb;
}

// Colour-preserving negative: invert the lightness while approximately keeping
// the original hues (invert + hue-rotate 180).
function negativeColorInput(entry, idx) {
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!entry.negativeColor;
  cb.title = 'Invert lightness while keeping the original hues';
  cb.addEventListener('change', () => {
    if (cb.checked) entry.negativeColor = true;
    else delete entry.negativeColor;
    markDirty();
    refreshCard(entry, idx);
  });
  return cb;
}

// Range + number slider that stores a numeric option on the entry, deleting it
// when back at the default so the JSON stays clean.
function imageSlider(entry, key, min, max, def, title, idx) {
  const wrap = document.createElement('div');
  wrap.className = 'height';

  const range = document.createElement('input');
  range.type = 'range';
  range.min = min;
  range.max = max;
  range.step = 1;

  const num = document.createElement('input');
  num.type = 'number';
  num.min = min;
  num.max = max;
  num.style.width = '3.2rem';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = 'reset';
  resetBtn.title = title || `Reset to default (${def})`;

  const getVal = () => (entry[key] != null ? entry[key] : def);
  const setVal = (v) => {
    if (v === def) delete entry[key];
    else entry[key] = v;
    markDirty();
    refreshCard(entry, idx);
  };

  const v = getVal();
  range.value = v;
  num.value = v;

  range.addEventListener('input', () => {
    num.value = range.value;
    setVal(parseInt(range.value, 10));
  });
  num.addEventListener('input', () => {
    const n = num.value === '' ? null : parseInt(num.value, 10);
    if (n == null) return;
    const clamped = Math.max(min, Math.min(max, n));
    range.value = clamped;
    num.value = clamped;
    setVal(clamped);
  });
  resetBtn.addEventListener('click', () => {
    range.value = def;
    num.value = def;
    setVal(def);
  });

  wrap.append(range, num, resetBtn);
  return wrap;
}

function fragSelect(entry) {
  const sel = document.createElement('select');
  sel.innerHTML = '<option value="">(no text)</option>';
  frags().forEach((f, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = fragLabel(i) + (f.title ? ': ' + f.title.slice(0, 24) : '');
    sel.appendChild(opt);
  });
  const optNew = document.createElement('option');
  optNew.value = 'new';
  optNew.textContent = '+ new fragment';
  sel.appendChild(optNew);

  sel.value = entry.__frag != null ? String(entry.__frag) : '';

  sel.addEventListener('change', () => {
    if (sel.value === 'new') {
      frags().push({ title: '', subtitle: '', body: '' });
      entry.__frag = frags().length - 1;
    } else if (sel.value === '') {
      entry.__frag = null;
    } else {
      entry.__frag = parseInt(sel.value, 10);
    }
    renderGallery();
    renderFragments();
    markDirty();
  });
  return sel;
}

function textSideSelect(entry) {
  const sel = document.createElement('select');
  ['right', 'left', 'center'].forEach((side) => {
    const o = document.createElement('option');
    o.value = side;
    o.textContent = side;
    sel.appendChild(o);
  });
  sel.value = entry.textSide || 'right';
  sel.addEventListener('change', () => {
    entry.textSide = sel.value;
    if (entry.layout && entry.layout.textSide) entry.layout.textSide = sel.value;
    markDirty();
  });
  return sel;
}

function rerenderEntrySummary() {
  // Re-render summaries/thumbs after image changes (cheap full re-render).
  renderGallery();
}

// Gallery mutations

function moveEntry(idx, delta) {
  const p = project();
  const arr = p.gallery;
  const to = idx + delta;
  if (to < 0 || to >= arr.length) return;
  [arr[idx], arr[to]] = [arr[to], arr[idx]];
  renderGallery();
  markDirty();
}

async function removeEntry(idx) {
  const ok = await askConfirm({
    title: 'Remove entry',
    text: 'Remove this entry from the gallery? The image files stay on disk.',
    actionLabel: 'Remove'
  });
  if (!ok) return;
  const p = project();
  p.gallery.splice(idx, 1);
  renderGallery();
  markDirty();
}

async function deleteEntryFiles(idx) {
  const p = project();
  const entry = p.gallery[idx];
  if (!entry) return;
  const files = entryFilenames(entry);
  if (!files.length) {
    await removeEntry(idx);
    return;
  }
  const ok = await askConfirm({
    title: 'Delete image files',
    text: 'Delete the source file and its WebP variants, then remove the entry?',
    files: files.map((f) => f + ' (source + WebP variants)'),
    actionLabel: 'Delete files'
  });
  if (!ok) return;
  setBusy(true);
  status('Deleting…');
  try {
    for (const f of files) {
      await api('/admin-api/delete-image', { projectId: currentId, filename: f });
    }
    p.gallery.splice(idx, 1);
    renderGallery();
    markDirty();
    status('Deleted ' + files.join(', '));
  } catch (e) {
    status('Delete failed: ' + e.message, true);
  }
  setBusy(false);
}

function entryFilenames(entry) {
  const srcs = Array.isArray(entry.src) ? entry.src : [entry.src];
  return srcs.filter(Boolean).map(srcToFilename).filter((v, i, a) => a.indexOf(v) === i);
}

function toggleRawJson(li, idx) {
  const editor = li.querySelector('.json-editor');
  if (editor.style.display === 'block') {
    editor.style.display = 'none';
    editor.innerHTML = '';
    return;
  }
  editor.style.display = 'block';
  editor.innerHTML = '';
  const entry = project().gallery[idx];
  const ta = document.createElement('textarea');
  ta.value = JSON.stringify(entry, null, 2);
  ta.rows = 10;
  ta.spellcheck = false;
  const apply = btn('Apply', () => {
    try {
      const parsed = JSON.parse(ta.value);
      project().gallery[idx] = parsed;
      const i = labelToIndex(parsed.text);
      parsed.__frag = i != null && i < frags().length ? i : null;
      renderGallery();
      renderFragments();
      markDirty();
    } catch (e) {
      alert('Invalid JSON: ' + e.message);
    }
  });
  const cancel = btn('Close', () => {
    editor.style.display = 'none';
    editor.innerHTML = '';
  });
  editor.append(ta, apply, cancel);
}

// ---- Misc collage panel ----

const MISC_SIZE_PRESETS = [
  { label: 'S · small', value: 0.75 },
  { label: 'M · normal', value: 1 },
  { label: 'L · large', value: 1.2 },
  { label: 'XL · extra large', value: 1.4 }
];

function miscGroupScale(group) {
  const n = Number(group.scale);
  return Number.isFinite(n) ? Math.min(1.6, Math.max(0.5, n)) : 1;
}

function miscImageUrl(rel) {
  const cropEntry = state.crops && state.crops[rel];
  if (cropEntry && cropEntry.output) return urlForRel(cropEntry.output);
  return urlForRel(rel);
}

function markMiscDirty() {
  miscDirty = true;
  markDirty();
}

function uniqueMiscProject() {
  const used = new Set(miscGroups().map((g) => g.project).filter(Boolean));
  let n = miscGroups().length + 1;
  let name = 'misc-' + n;
  while (used.has(name)) {
    n += 1;
    name = 'misc-' + n;
  }
  return name;
}

function miscGroupSummary(group) {
  const count = Array.isArray(group.images) ? group.images.length : 0;
  const scale = miscGroupScale(group);
  const size = scale !== 1 ? ' · ×' + scale.toFixed(2) : '';
  const year = group.year ? ' · ' + group.year : '';
  const caption = group.caption ? ' · ' + group.caption : '';
  return (group.project || '(no project)') + year + ' · ' + count + ' image' + (count === 1 ? '' : 's') + size + caption;
}

function selectMiscGroup(index) {
  selectedMiscGroup = index;
  document.querySelectorAll('#misc-group-list .misc-group').forEach((el, i) => {
    el.classList.toggle('selected', i === index);
  });
}

function renderMisc() {
  const list = $('#misc-group-list');
  if (!list) return;
  list.innerHTML = '';
  const groups = miscGroups();
  if (!groups.length) {
    list.innerHTML = '<li class="empty">No misc groups. Add one above or press "＋" on an image in the library.</li>';
    return;
  }
  groups.forEach((group, gi) => list.appendChild(buildMiscGroup(group, gi)));
}

function buildMiscGroup(group, gi) {
  const li = document.createElement('li');
  li.className = 'misc-group' + (gi === selectedMiscGroup ? ' selected' : '');
  li.addEventListener('click', () => selectMiscGroup(gi));
  li.addEventListener('focusin', () => selectMiscGroup(gi));

  const head = document.createElement('div');
  head.className = 'entry-head';
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = 'GROUP ' + (gi + 1);
  const summary = document.createElement('span');
  summary.className = 'summary';
  summary.textContent = miscGroupSummary(group);
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    btn('↑', () => moveMiscGroup(gi, -1)),
    btn('↓', () => moveMiscGroup(gi, 1)),
    btn('✎', () => toggleMiscRawJson(li, gi)),
    btn('✕', () => removeMiscGroup(gi))
  );
  head.append(badge, summary, actions);
  li.appendChild(head);

  const grid = document.createElement('div');
  grid.className = 'editor-grid misc-group-grid';

  const projectInput = document.createElement('input');
  projectInput.type = 'text';
  projectInput.value = group.project || '';
  projectInput.placeholder = 'misc group id';
  projectInput.addEventListener('input', () => {
    const value = projectInput.value.trim();
    if (value) group.project = value;
    else delete group.project;
    summary.textContent = miscGroupSummary(group);
    markMiscDirty();
  });
  grid.appendChild(field('Group id', projectInput));

  const yearInput = document.createElement('input');
  yearInput.type = 'text';
  yearInput.value = group.year || '';
  yearInput.placeholder = 'e.g. 2024';
  yearInput.addEventListener('input', () => {
    const value = yearInput.value.trim();
    if (value) group.year = value;
    else delete group.year;
    summary.textContent = miscGroupSummary(group);
    markMiscDirty();
  });
  grid.appendChild(field('Year (optional)', yearInput));

  const sizeSelect = document.createElement('select');
  const currentScale = miscGroupScale(group);
  for (const preset of MISC_SIZE_PRESETS) {
    const option = document.createElement('option');
    option.value = String(preset.value);
    option.textContent = preset.label;
    sizeSelect.appendChild(option);
  }
  const hasPreset = MISC_SIZE_PRESETS.some((preset) => Math.abs(preset.value - currentScale) < 0.001);
  if (!hasPreset) {
    const option = document.createElement('option');
    option.value = String(currentScale);
    option.textContent = 'Custom · ×' + currentScale.toFixed(2);
    sizeSelect.appendChild(option);
  }
  sizeSelect.value = String(currentScale);
  sizeSelect.addEventListener('change', () => {
    const value = Number(sizeSelect.value);
    if (value === 1) delete group.scale;
    else group.scale = value;
    summary.textContent = miscGroupSummary(group);
    markMiscDirty();
  });
  grid.appendChild(field('Size / prominence', sizeSelect));

  const captionInput = document.createElement('textarea');
  captionInput.rows = 2;
  captionInput.value = group.caption || '';
  captionInput.placeholder = 'Caption shown on hover (Catalan)';
  captionInput.addEventListener('input', () => {
    const value = captionInput.value.trim();
    if (value) group.caption = captionInput.value;
    else delete group.caption;
    summary.textContent = miscGroupSummary(group);
    markMiscDirty();
  });
  grid.appendChild(field('Caption', captionInput));
  li.appendChild(grid);

  const imgList = document.createElement('ul');
  imgList.className = 'misc-images';
  const images = Array.isArray(group.images) ? group.images : (group.images = []);
  if (!images.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = 'No images in this group yet.';
    imgList.appendChild(empty);
  } else {
    images.forEach((image, ii) => imgList.appendChild(buildMiscImageRow(group, gi, image, ii)));
  }
  li.appendChild(imgList);

  const addRow = document.createElement('div');
  addRow.className = 'misc-add-row';
  const select = document.createElement('select');
  select.innerHTML = '<option value="">Choose an image from images/misc/…</option>';
  for (const name of miscLibrary()) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    select.appendChild(option);
  }
  const addBtn = btn('+ Add image', () => {
    if (!select.value) return;
    images.push({ src: 'images/misc/' + select.value });
    renderMisc();
    markMiscDirty();
  });
  addBtn.disabled = !select.value;
  select.addEventListener('change', () => {
    addBtn.disabled = !select.value;
  });
  addRow.append(select, addBtn);
  li.appendChild(addRow);

  const json = document.createElement('div');
  json.className = 'json-editor';
  li.appendChild(json);
  return li;
}

function buildMiscImageRow(group, gi, image, ii) {
  const li = document.createElement('li');
  li.className = 'misc-img-row';

  const thumb = document.createElement('img');
  thumb.className = 'misc-thumb';
  thumb.loading = 'lazy';
  thumb.src = miscImageUrl(image.src);
  thumb.alt = '';
  thumb.title = 'Click to enlarge';
  thumb.addEventListener('click', (e) => {
    e.stopPropagation();
    openLightbox(miscImageUrl(image.src));
  });

  const name = document.createElement('span');
  name.className = 'misc-img-name';
  name.textContent = srcToFilename(image.src);
  name.title = image.src;

  const controls = document.createElement('div');
  controls.className = 'misc-img-controls';

  const bwLbl = document.createElement('label');
  bwLbl.className = 'check misc-check';
  const bw = document.createElement('input');
  bw.type = 'checkbox';
  bw.checked = !!image.bw;
  bw.addEventListener('change', () => {
    if (bw.checked) image.bw = true;
    else delete image.bw;
    markMiscDirty();
  });
  bwLbl.append(bw, document.createTextNode('B&W'));

  const contrast = document.createElement('input');
  contrast.type = 'number';
  contrast.min = 50;
  contrast.max = 400;
  contrast.placeholder = 'contrast';
  contrast.title = 'Contrast around 100 (empty = none)';
  contrast.value = image.contrast != null ? image.contrast : '';
  contrast.addEventListener('input', () => {
    if (contrast.value.trim() === '') {
      delete image.contrast;
    } else {
      const v = Math.max(50, Math.min(400, Math.round(Number(contrast.value) || 100)));
      if (v === 100) delete image.contrast;
      else image.contrast = v;
    }
    markMiscDirty();
  });

  const threshold = document.createElement('input');
  threshold.type = 'number';
  threshold.min = 0;
  threshold.max = 99;
  threshold.placeholder = 'threshold';
  threshold.title = 'Black threshold 0–99 (empty = off)';
  threshold.value = image.threshold != null ? image.threshold : '';
  threshold.addEventListener('input', () => {
    if (threshold.value.trim() === '') {
      delete image.threshold;
    } else {
      const v = Math.max(0, Math.min(99, Math.round(Number(threshold.value) || 0)));
      if (v === 0) delete image.threshold;
      else image.threshold = v;
    }
    markMiscDirty();
  });

  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    btn('↑', () => moveMiscImage(gi, ii, -1)),
    btn('↓', () => moveMiscImage(gi, ii, 1)),
    btn('✕', () => {
      const idx = miscGroups()[gi]?.images.indexOf(image);
      if (idx == null || idx < 0) return;
      miscGroups()[gi].images.splice(idx, 1);
      renderMisc();
      markMiscDirty();
    })
  );

  controls.append(bwLbl, contrast, threshold, actions);
  li.append(thumb, name, controls);
  return li;
}

function moveMiscGroup(index, delta) {
  const groups = miscGroups();
  const to = index + delta;
  if (to < 0 || to >= groups.length) return;
  [groups[index], groups[to]] = [groups[to], groups[index]];
  if (selectedMiscGroup === index) selectedMiscGroup = to;
  else if (selectedMiscGroup === to) selectedMiscGroup = index;
  renderMisc();
  markMiscDirty();
}

function moveMiscImage(gi, ii, delta) {
  const images = miscGroups()[gi]?.images;
  if (!Array.isArray(images)) return;
  const to = ii + delta;
  if (to < 0 || to >= images.length) return;
  [images[ii], images[to]] = [images[to], images[ii]];
  renderMisc();
  markMiscDirty();
}

async function removeMiscGroup(gi) {
  const ok = await askConfirm({
    title: 'Remove misc group',
    text: 'Remove this group and its image references from misc.json? Files stay on disk.',
    actionLabel: 'Remove'
  });
  if (!ok) return;
  miscGroups().splice(gi, 1);
  if (selectedMiscGroup >= miscGroups().length) {
    selectedMiscGroup = Math.max(0, miscGroups().length - 1);
  }
  renderMisc();
  markMiscDirty();
}

function addMiscGroup() {
  miscGroups().push({ project: uniqueMiscProject(), caption: '', images: [] });
  selectedMiscGroup = miscGroups().length - 1;
  renderMisc();
  markMiscDirty();
}

function appendImageToMisc(name) {
  const groups = miscGroups();
  if (!groups.length || !groups[selectedMiscGroup]) {
    groups.push({ project: uniqueMiscProject(), caption: '', images: [] });
    selectedMiscGroup = groups.length - 1;
  }
  const group = groups[selectedMiscGroup];
  if (!Array.isArray(group.images)) group.images = [];
  group.images.push({ src: 'images/misc/' + name });
  renderMisc();
  markMiscDirty();
}

function toggleMiscRawJson(li, gi) {
  const editor = li.querySelector('.json-editor');
  if (!editor) return;
  if (editor.style.display === 'block') {
    editor.style.display = 'none';
    editor.innerHTML = '';
    return;
  }
  editor.style.display = 'block';
  editor.innerHTML = '';
  const group = miscGroups()[gi];
  const ta = document.createElement('textarea');
  ta.value = JSON.stringify(group, null, 2);
  ta.rows = 10;
  ta.spellcheck = false;
  const apply = btn('Apply', () => {
    try {
      const parsed = JSON.parse(ta.value);
      if (!parsed || typeof parsed !== 'object') throw new Error('group must be an object');
      if (!Array.isArray(parsed.images)) parsed.images = [];
      miscGroups()[gi] = parsed;
      renderMisc();
      markMiscDirty();
    } catch (e) {
      alert('Invalid JSON: ' + e.message);
    }
  });
  const cancel = btn('Close', () => {
    editor.style.display = 'none';
    editor.innerHTML = '';
  });
  editor.append(ta, apply, cancel);
}

// ---- Fragments panel ----

function renderFragments() {
  const list = $('#fragment-list');
  list.innerHTML = '';
  const fr = frags();
  if (!fr.length) {
    list.innerHTML = '<li class="empty">No fragments.</li>';
    return;
  }
  fr.forEach((f, i) => list.appendChild(buildFragmentItem(f, i)));
}

function appendAdminFormatted(parent, text) {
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
    appendAdminFormatted(el, inner);
    parent.appendChild(el);
    last = re.lastIndex;
  }
  if (last < source.length) {
    parent.appendChild(document.createTextNode(source.slice(last)));
  }
}

function applyTextMarker(field, marker) {
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? field.value.length;
  const value = field.value;
  const selected = value.slice(start, end);
  let newValue;
  let selStart;
  let selEnd;

  if (
    selected.length >= marker.length * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    const inner = selected.slice(marker.length, selected.length - marker.length);
    newValue = value.slice(0, start) + inner + value.slice(end);
    selStart = start;
    selEnd = start + inner.length;
  } else if (
    value.slice(Math.max(0, start - marker.length), start) === marker &&
    value.slice(end, end + marker.length) === marker
  ) {
    newValue = value.slice(0, start - marker.length) + selected + value.slice(end + marker.length);
    selStart = start - marker.length;
    selEnd = end - marker.length;
  } else {
    const placeholder = marker === '**' ? 'negreta' : marker === '$' ? 'cursiva' : 'subratllat';
    const inner = selected || placeholder;
    newValue = value.slice(0, start) + marker + inner + marker + value.slice(end);
    selStart = start + marker.length;
    selEnd = selStart + inner.length;
  }

  field.value = newValue;
  field.focus();
  field.setSelectionRange(selStart, selEnd);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function formatToolbar(field) {
  const bar = document.createElement('div');
  bar.className = 'frag-toolbar';
  const make = (marker, text, cls, title) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fmt-btn ' + cls;
    b.textContent = text;
    b.title = title;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => applyTextMarker(field, marker));
    return b;
  };
  bar.append(
    make('**', 'B', 'fmt-bold', 'Bold (**text**)'),
    make('$', 'I', 'fmt-italic', 'Italic ($text$)'),
    make('__', 'U', 'fmt-underline', 'Underline (__text__)')
  );
  const hint = document.createElement('span');
  hint.className = 'frag-toolbar-hint';
  hint.textContent = '**bold** · $italic$ · __underline__';
  bar.appendChild(hint);
  return bar;
}

function fragLabelEl(text) {
  const el = document.createElement('div');
  el.className = 'frag-label';
  el.textContent = text;
  return el;
}

function buildFragmentItem(f, i) {
  const li = document.createElement('li');
  li.className = 'fragment';

  const head = document.createElement('div');
  head.className = 'frag-head';
  const label = document.createElement('span');
  label.className = 'badge';
  label.textContent = fragLabel(i);
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    btn('↑', () => moveFragment(i, -1)),
    btn('↓', () => moveFragment(i, 1)),
    btn('✕', () => removeFragment(i))
  );
  head.append(label, actions);
  li.appendChild(head);

  const preview = document.createElement('div');
  preview.className = 'frag-preview';

  const renderPreview = () => {
    preview.innerHTML = '';
    if (f.title) {
      const el = document.createElement('div');
      el.className = 'frag-preview-title';
      appendAdminFormatted(el, f.title);
      preview.appendChild(el);
    }
    if (f.subtitle) {
      const el = document.createElement('div');
      el.className = 'frag-preview-subtitle';
      appendAdminFormatted(el, f.subtitle);
      preview.appendChild(el);
    }
    const paragraphs = String(f.body || '')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const para of paragraphs) {
      const el = document.createElement('p');
      el.className = 'frag-preview-paragraph';
      appendAdminFormatted(el, para);
      preview.appendChild(el);
    }
    if (!f.title && !f.subtitle && !paragraphs.length) {
      const empty = document.createElement('span');
      empty.className = 'empty';
      empty.textContent = 'Empty fragment';
      preview.appendChild(empty);
    }
  };

  const title = document.createElement('input');
  title.type = 'text';
  title.placeholder = 'Title';
  title.value = f.title || '';
  title.addEventListener('input', () => {
    f.title = title.value;
    renderPreview();
    markDirty();
  });

  const sub = document.createElement('textarea');
  sub.placeholder = 'Subtitle (workshop, purpose…)';
  sub.rows = 2;
  sub.value = f.subtitle || '';
  sub.addEventListener('input', () => {
    f.subtitle = sub.value;
    renderPreview();
    markDirty();
  });

  const body = document.createElement('textarea');
  body.placeholder = 'Body';
  body.rows = 6;
  body.value = f.body || '';
  body.addEventListener('input', () => {
    f.body = body.value;
    renderPreview();
    markDirty();
  });

  li.append(
    fragLabelEl('Title'),
    title,
    fragLabelEl('Subtitle / workshop'),
    formatToolbar(sub),
    sub,
    fragLabelEl('Body'),
    formatToolbar(body),
    body,
    fragLabelEl('Preview'),
    preview
  );
  renderPreview();
  return li;
}

function moveFragment(i, delta) {
  const fr = frags();
  const to = i + delta;
  if (to < 0 || to >= fr.length) return;
  [fr[i], fr[to]] = [fr[to], fr[i]];
  swapEntryLinks(i, to);
  renderGallery();
  renderFragments();
  markDirty();
}

function removeFragment(i) {
  const fr = frags();
  if (!confirm('Delete fragment ' + fragLabel(i) + '?')) return;
  fr.splice(i, 1);
  for (const e of project().gallery) {
    if (e.__frag === i) e.__frag = null;
    else if (e.__frag != null && e.__frag > i) e.__frag -= 1;
  }
  renderGallery();
  renderFragments();
  markDirty();
}

function swapEntryLinks(a, b) {
  for (const e of project().gallery) {
    if (e.__frag === a) e.__frag = b;
    else if (e.__frag === b) e.__frag = a;
  }
}

// ---- Library ----

function renderLibrary() {
  const list = $('#library-list');
  list.innerHTML = '';
  const active = activeId();
  const imgs = library();
  if (!imgs.length) {
    list.innerHTML = '<li class="empty">No images in this folder.</li>';
    return;
  }
  for (const name of imgs) {
    const sourceKey = 'images/' + active + '/' + name;
    const cropEntry = state.crops && state.crops[sourceKey];
    const li = document.createElement('li');
    li.className = 'library-item' + (cropEntry ? ' cropped' : '');
    const im = document.createElement('img');
    im.src = cropEntry && cropEntry.output ? urlForRel(cropEntry.output) : imgUrl(active, name);
    im.loading = 'lazy';
    im.width = 90;
    const span = document.createElement('span');
    span.textContent = name;
    const addBtn = btn('＋', () => {
      if (miscMode) {
        appendImageToMisc(name);
      } else {
        project().gallery.push({ src: sourceKey, alt: name });
        renderGallery();
        markDirty();
      }
    });
    const delBtn = btn('🗑', () => deleteImage(name));
    const buttons = [];
    if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
      const cropBtn = btn('Crop', () => openCropEditor(name), 'crop-btn' + (cropEntry ? ' has-crop' : ''));
      cropBtn.title = cropEntry ? 'Edit crop (original kept)' : 'Crop (original kept)';
      buttons.push(cropBtn);
    }
    li.append(im, span, ...buttons, addBtn, delBtn);
    list.appendChild(li);
  }
}

// ---- Non-destructive crop editor ----

let cropEditor = null;
let cropDrag = null;

function cropClamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

async function openCropEditor(filename) {
  const active = activeId();
  if (!active || !filename) return;
  // Refresh the crop map first: another admin tab or a PDF regeneration may
  // have changed it since this page loaded.
  try {
    const fresh = await api('/admin-api/state');
    if (fresh && fresh.crops) {
      state.crops = fresh.crops;
      renderLibrary();
      renderGallery();
    }
  } catch {
    // keep the local state
  }
  const sourceKey = 'images/' + active + '/' + filename;
  const existing = state.crops && state.crops[sourceKey];
  const modal = $('#crop-modal');
  const img = $('#crop-img');
  const existingCrop = existing && existing.crop ? existing.crop : null;
  const initCrop = existingCrop
    ? {
        x: existingCrop.x ?? 0,
        y: existingCrop.y ?? 0,
        w: existingCrop.w ?? 1,
        h: existingCrop.h ?? 1
      }
    : { x: 0, y: 0, w: 1, h: 1 };

  cropEditor = {
    projectId: active,
    filename,
    sourceKey,
    existing: !!existing,
    crop: initCrop,
    rotate: existingCrop?.rotate || 0,
    imgW: 1,
    imgH: 1
  };

  $('#crop-remove').disabled = !cropEditor.existing;
  modal.classList.remove('hidden');
  $('#crop-info').textContent = 'Loading…';

  const loaded = new Promise((resolve) => {
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = imgUrl(active, filename);
    if (img.complete && img.naturalWidth) resolve();
  });
  loaded.then(() => {
    if (!cropEditor) return;
    cropEditor.imgW = img.naturalWidth || 1;
    cropEditor.imgH = img.naturalHeight || 1;
    layoutCropStage();
    renderCropEditor();
  });
}

function cropEditorViewDims() {
  if (!cropEditor) return { w: 1, h: 1 };
  const swap = (cropEditor.rotate || 0) % 180 === 90;
  return swap
    ? { w: cropEditor.imgH, h: cropEditor.imgW }
    : { w: cropEditor.imgW, h: cropEditor.imgH };
}

// Size the stage to the rotated image and rotate the preview image inside it.
// The crop box is positioned in % of the stage, so its coordinates always match
// the rotated image the server will generate.
function layoutCropStage() {
  if (!cropEditor) return;
  const img = $('#crop-img');
  const stage = $('#crop-stage');
  const wrap = $('#crop-stage-wrap');
  if (!img || !stage || !wrap) return;
  const rot = ((cropEditor.rotate || 0) + 360) % 360;
  const swap = rot % 180 === 90;
  const view = cropEditorViewDims();
  const availW = Math.max(120, (wrap.clientWidth || 620) - 20);
  const availH = Math.max(120, Math.min(window.innerHeight * 0.6, 620));
  const scale = Math.min(availW / view.w, availH / view.h, 1);
  const dispW = Math.max(1, Math.round(view.w * scale));
  const dispH = Math.max(1, Math.round(view.h * scale));
  stage.style.width = `${dispW}px`;
  stage.style.height = `${dispH}px`;
  img.style.position = 'absolute';
  img.style.left = '50%';
  img.style.top = '50%';
  img.style.width = `${swap ? dispH : dispW}px`;
  img.style.height = `${swap ? dispW : dispH}px`;
  img.style.maxWidth = 'none';
  img.style.maxHeight = 'none';
  img.style.transformOrigin = 'center center';
  img.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
}

function rotateCropEditor(delta) {
  if (!cropEditor) return;
  cropEditor.rotate = (((cropEditor.rotate || 0) + delta) % 360 + 360) % 360;
  layoutCropStage();
  renderCropEditor();
}

function renderCropEditor() {
  if (!cropEditor) return;
  const c = cropEditor.crop;
  const box = $('#crop-box');
  box.style.left = `${(c.x * 100).toFixed(3)}%`;
  box.style.top = `${(c.y * 100).toFixed(3)}%`;
  box.style.width = `${(c.w * 100).toFixed(3)}%`;
  box.style.height = `${(c.h * 100).toFixed(3)}%`;

  const margins = {
    '#crop-left': c.x * 100,
    '#crop-right': (1 - c.x - c.w) * 100,
    '#crop-top': c.y * 100,
    '#crop-bottom': (1 - c.y - c.h) * 100
  };
  for (const [selector, value] of Object.entries(margins)) {
    const input = $(selector);
    if (document.activeElement !== input) input.value = value.toFixed(1);
  }
  const view = cropEditorViewDims();
  const outW = Math.max(1, Math.round(c.w * view.w));
  const outH = Math.max(1, Math.round(c.h * view.h));
  const rot = ((cropEditor.rotate || 0) + 360) % 360;
  $('#crop-info').textContent =
    `${cropEditor.filename} · original ${view.w}×${view.h}px` +
    (rot ? ` (rotated ${rot}°)` : '') +
    ` → crop ${outW}×${outH}px`;
  const rotateInfo = $('#crop-rotate-info');
  if (rotateInfo) rotateInfo.textContent = `${rot}°`;
}

function syncCropFromInputs() {
  if (!cropEditor) return;
  const val = (selector) => cropClamp(parseFloat($(selector).value) || 0, 0, 98);
  let left = val('#crop-left');
  let right = val('#crop-right');
  let top = val('#crop-top');
  let bottom = val('#crop-bottom');
  if (left + right > 98) right = 98 - left;
  if (top + bottom > 98) bottom = 98 - top;
  cropEditor.crop = {
    x: left / 100,
    y: top / 100,
    w: Math.max(0.02, 1 - (left + right) / 100),
    h: Math.max(0.02, 1 - (top + bottom) / 100)
  };
  renderCropEditor();
}

function onCropDragMove(e) {
  if (!cropDrag || !cropEditor) return;
  const { handle, startX, startY, rect, crop } = cropDrag;
  const dx = (e.clientX - startX) / rect.width;
  const dy = (e.clientY - startY) / rect.height;
  const minW = Math.max(0.02, 24 / rect.width);
  const minH = Math.max(0.02, 24 / rect.height);
  let { x, y, w, h } = crop;

  if (handle === 'move') {
    x = cropClamp(crop.x + dx, 0, 1 - crop.w);
    y = cropClamp(crop.y + dy, 0, 1 - crop.h);
  } else {
    if (handle.includes('w')) {
      const nx = cropClamp(crop.x + dx, 0, crop.x + crop.w - minW);
      w = crop.x + crop.w - nx;
      x = nx;
    }
    if (handle.includes('e')) {
      w = cropClamp(crop.w + dx, minW, 1 - crop.x);
    }
    if (handle.includes('n')) {
      const ny = cropClamp(crop.y + dy, 0, crop.y + crop.h - minH);
      h = crop.y + crop.h - ny;
      y = ny;
    }
    if (handle.includes('s')) {
      h = cropClamp(crop.h + dy, minH, 1 - crop.y);
    }
  }
  cropEditor.crop = { x, y, w, h };
  renderCropEditor();
}

function onCropDragEnd() {
  cropDrag = null;
  window.removeEventListener('pointermove', onCropDragMove);
  window.removeEventListener('pointerup', onCropDragEnd);
}

function closeCropEditor() {
  onCropDragEnd();
  cropEditor = null;
  const modal = $('#crop-modal');
  if (modal) modal.classList.add('hidden');
  const img = $('#crop-img');
  if (img) img.removeAttribute('src');
}

async function applyCropEditor() {
  if (!cropEditor) return;
  const c = cropEditor.crop;
  const rot = ((cropEditor.rotate || 0) + 360) % 360;
  const isFull = !rot && c.x <= 0.0005 && c.y <= 0.0005 && c.w >= 0.999 && c.h >= 0.999;
  if (isFull) {
    if (cropEditor.existing) await removeCropEditor();
    else closeCropEditor();
    return;
  }
  setBusy(true);
  status('Applying crop…');
  try {
    const r = await api('/admin-api/crop-image', {
      projectId: cropEditor.projectId,
      filename: cropEditor.filename,
      crop: rot ? { ...c, rotate: rot } : c
    });
    closeCropEditor();
    await loadState();
    adminChannel?.postMessage({ type: 'crops-updated' });
    status('Crop applied — original kept (' + r.width + '×' + r.height + 'px)');
  } catch (e) {
    status('Crop failed: ' + e.message, true);
  }
  setBusy(false);
}

async function removeCropEditor() {
  if (!cropEditor) return;
  if (!cropEditor.existing) {
    closeCropEditor();
    return;
  }
  setBusy(true);
  status('Removing crop…');
  try {
    await api('/admin-api/remove-crop', {
      projectId: cropEditor.projectId,
      filename: cropEditor.filename
    });
    closeCropEditor();
    await loadState();
    adminChannel?.postMessage({ type: 'crops-updated' });
    status('Crop removed — original restored');
  } catch (e) {
    status('Remove crop failed: ' + e.message, true);
  }
  setBusy(false);
}

// Refresh the parts of the admin that depend on files on disk (crops, image
// library, PDFs) without discarding unsaved project/fragment edits. Called
// when returning to this tab, when another admin tab changes crops, and when
// the PDF watcher has regenerated images.
async function refreshDerivedState() {
  if (!state || cropEditor) return;
  try {
    const fresh = await api('/admin-api/state');
    if (!fresh) return;
    state.crops = fresh.crops || {};
    state.manifest = fresh.manifest || state.manifest;
    state.images = fresh.images || state.images;
    if (fresh.pdfs) state.pdfs = fresh.pdfs;
    if (fresh.misc && !miscDirty) state.misc = fresh.misc;
    renderLibrary();
    renderPdfs();
    const active = document.activeElement;
    const editingEntry = active && active.closest && (active.closest('#gallery-list') || active.closest('#misc-panel'));
    if (!editingEntry) {
      renderGallery();
      renderMisc();
    }
  } catch {
    // ignore transient errors
  }
}

// ---- Private PDF sources ----

function renderPdfs() {
  const list = $('#pdf-list');
  if (!list) return;
  list.innerHTML = '';
  const pdfs = (state.pdfs && state.pdfs[currentId]) || [];
  if (!pdfs.length) {
    list.innerHTML = '<li class="empty">No PDFs in this project folder.</li>';
    return;
  }
  for (const pdf of pdfs) {
    const li = document.createElement('li');
    li.className = 'pdf-item';
    const meta = document.createElement('div');
    meta.className = 'pdf-meta';
    const name = document.createElement('span');
    name.className = 'pdf-name';
    name.textContent = pdf.name;
    name.title = 'pdfs/' + pdf.key;
    const outputs = document.createElement('span');
    outputs.className = 'pdf-outputs';
    outputs.textContent = pdf.outputs && pdf.outputs.length
      ? '→ ' + pdf.outputs.map((o) => o.split('/').pop()).join(', ')
      : 'not converted yet';
    meta.append(name, outputs);
    const conv = btn('Convert', () => convertPdfAdmin(pdf.key));
    const del = btn('🗑', () => deletePdfAdmin(pdf.key));
    del.title = 'Delete PDF and its generated PNGs';
    li.append(meta, conv, del);
    list.appendChild(li);
  }
}

async function convertPdfAdmin(key) {
  setBusy(true);
  status('Converting PDF…');
  try {
    const r = await api('/admin-api/convert-pdf', { pdf: key });
    await loadState();
    status('Converted ' + (r.outputs?.length || 0) + ' PNG(s)');
  } catch (e) {
    status('Convert failed: ' + e.message, true);
  }
  setBusy(false);
}

async function deletePdfAdmin(key) {
  const ok = await askConfirm({
    title: 'Delete PDF',
    text: 'Delete this private PDF and the PNGs generated from it? Images without a linked PDF are not touched.',
    files: [key],
    actionLabel: 'Delete'
  });
  if (!ok) return;
  setBusy(true);
  status('Deleting PDF…');
  try {
    const r = await api('/admin-api/delete-pdf', { pdf: key });
    await loadState();
    status('Deleted PDF and ' + (r.removed?.length || 0) + ' linked PNG(s)');
  } catch (e) {
    status('Delete failed: ' + e.message, true);
  }
  setBusy(false);
}

async function convertAllPdfs() {
  if (!currentId) return;
  setBusy(true);
  status('Converting project PDFs…');
  try {
    const r = await api('/admin-api/convert-pdfs', { projectId: currentId });
    await loadState();
    if (r.errors && r.errors.length) {
      status('Converted ' + (r.outputs?.length || 0) + ' PNG(s); ' + r.errors.length + ' error(s): ' + r.errors.join(' | '), true);
    } else {
      status('Converted ' + (r.outputs?.length || 0) + ' PNG(s) from ' + r.converted + ' PDF(s)');
    }
  } catch (e) {
    status('Convert failed: ' + e.message, true);
  }
  setBusy(false);
}

async function uploadPdfOne(file) {
  const dataUrl = await readFileAsDataURL(file);
  return api('/admin-api/upload-pdf', { projectId: currentId, filename: file.name, dataUrl });
}

async function handlePdfUpload(files) {
  if (!files || !files.length) return;
  setBusy(true);
  status('Uploading + converting PDF(s)…');
  try {
    let pages = 0;
    for (const f of files) {
      const r = await uploadPdfOne(f);
      pages += r.outputs?.length || 0;
    }
    await loadState();
    status('Uploaded ' + files.length + ' PDF(s) → ' + pages + ' PNG(s)');
  } catch (e) {
    status('PDF upload failed: ' + e.message, true);
  }
  setBusy(false);
}

// ---- Server actions ----

let saving = false;
let dirty = false;
let saveTimer = null;

// Debounced autosave: call on any detected change.
function markDirty() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveAll({ translate: false, silent: true });
  }, 1500);
}

function clearAutoSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
}

async function saveAll(opts = {}) {
  const { translate = true, silent = false } = opts;
  if (saving) { dirty = true; return; }
  saving = true;
  if (!silent) setBusy(true);
  try {
    do {
      dirty = false;
      const clean = JSON.parse(JSON.stringify(state.projects));
      for (const p of clean) {
        for (const e of p.gallery || []) {
          if (e.__frag != null) e.text = fragLabel(e.__frag);
          else delete e.text;
          delete e.__frag;
        }
      }
      const withSeo = !silent;
      await api('/admin-api/projects', { projects: clean, seo: withSeo });
      if (currentId) {
        await api('/admin-api/text', { projectId: currentId, fragments: frags(), translate, seo: withSeo });
      }
      if (miscDirty || (miscNeedsSeo && withSeo)) {
        const cleanMisc = JSON.parse(JSON.stringify(state.misc || []));
        const result = await api('/admin-api/misc', { groups: cleanMisc, seo: withSeo });
        miscDirty = false;
        miscNeedsSeo = !withSeo;
        if (result && result.renamed) {
          const fresh = await api('/admin-api/state');
          state.misc = Array.isArray(fresh.misc) ? fresh.misc : state.misc;
          state.images = fresh.images || state.images;
          state.manifest = fresh.manifest || state.manifest;
          state.crops = fresh.crops || state.crops;
          renderMisc();
          renderLibrary();
        }
      }
    } while (dirty);
    status(translate ? 'Saved (translated in background)' : (silent ? 'Auto-saved' : 'Saved'));
  } catch (e) {
    status('Save failed: ' + e.message, true);
  } finally {
    saving = false;
    if (!silent) setBusy(false);
  }
}

function applyImageState(fresh) {
  state.images = fresh.images;
  state.orphans = fresh.orphans;
  state.manifest = fresh.manifest;
  if (fresh.pdfs) state.pdfs = fresh.pdfs;
  if (fresh.crops) state.crops = fresh.crops;
  renderLibrary();
  renderPdfs();
  renderOrphans();
}

async function refreshImages() {
  setBusy(true);
  status('Refreshing…');
  try {
    const fresh = await api('/admin-api/state');
    applyImageState(fresh);
    status('Images refreshed');
  } catch (e) {
    status('Refresh failed: ' + e.message, true);
  }
  setBusy(false);
}

async function runOptimize() {
  setBusy(true);
  status('Optimizing images…');
  try {
    const r = await api('/admin-api/optimize', {});
    const fresh = await api('/admin-api/state');
    applyImageState(fresh);
    status(r.code === 0 ? 'Images optimized' : 'Optimize finished (code ' + r.code + ')');
  } catch (e) {
    status('Optimize failed: ' + e.message, true);
  }
  setBusy(false);
}

async function runTranslate() {
  setBusy(true);
  status('Translating…');
  try {
    const r = await api('/admin-api/translate', {});
    status(r.code === 0 ? 'Translation done' : 'Translate finished (code ' + r.code + ')');
  } catch (e) {
    status('Translate failed: ' + e.message, true);
  }
  setBusy(false);
}

async function runSeo() {
  setBusy(true);
  status('Refreshing SEO…');
  try {
    const r = await api('/admin-api/seo', {});
    if (r.code === 0) miscNeedsSeo = false;
    const detail = (r.error || r.output || '').trim().split('\n').filter(Boolean).slice(-2).join(' · ');
    status(
      r.code === 0 ? 'SEO refreshed' + (detail ? ': ' + detail : '') : 'SEO failed (code ' + r.code + '): ' + detail,
      r.code !== 0
    );
  } catch (e) {
    status('SEO failed: ' + e.message, true);
  }
  setBusy(false);
}

async function uploadOne(file) {
  const dataUrl = await readFileAsDataURL(file);
  return api('/admin-api/upload', { projectId: activeId(), filename: file.name, dataUrl });
}

async function handleUpload(files, mode) {
  if (!files || !files.length) return;
  setBusy(true);
  status('Uploading + optimizing…');
  try {
    const srcs = [];
    for (const f of files) {
      const r = await uploadOne(f);
      srcs.push(r.src);
    }
    const p = project();
    if (mode === 'single') {
      p.gallery.push({ src: srcs[0], alt: srcToFilename(srcs[0]) });
    } else if (mode === 'dual') {
      p.gallery.push({ src: srcs.slice(0, 2), alt: srcs.map(srcToFilename).join(' + ') });
    } else if (mode === 'imgtext') {
      frags().push({ title: '', subtitle: '', body: '' });
      p.gallery.push({ src: srcs[0], alt: srcToFilename(srcs[0]), __frag: frags().length - 1, textSide: 'right' });
    } else {
      // library only
    }
    if (mode !== 'library') await saveAll();
    await loadState();
    status('Uploaded ' + files.length + ' image(s)');
  } catch (e) {
    status('Upload failed: ' + e.message, true);
  }
  setBusy(false);
}

async function deleteImage(filename) {
  const ok = await askConfirm({
    title: 'Delete image',
    text: 'Delete the source file and its WebP variants?',
    files: [filename + ' (source + WebP variants)'],
    actionLabel: 'Delete'
  });
  if (!ok) return;
  setBusy(true);
  status('Deleting…');
  try {
    await api('/admin-api/delete-image', { projectId: activeId(), filename });
    await loadState();
    status('Deleted ' + filename);
  } catch (e) {
    status('Delete failed: ' + e.message, true);
  }
  setBusy(false);
}

// ---- Two-step confirmation modal ----

let confirmResolve = null;

function askConfirm({ title = 'Confirm', text = '', files = [], actionLabel = 'Confirm' } = {}) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  const list = $('#confirm-files');
  list.innerHTML = '';
  for (const f of files) {
    const li = document.createElement('li');
    li.textContent = f;
    list.appendChild(li);
  }
  $('#confirm-ok').textContent = actionLabel;
  $('#confirm-modal').classList.remove('hidden');
  return new Promise((resolve) => {
    confirmResolve = resolve;
  });
}

function closeConfirm(result) {
  $('#confirm-modal').classList.add('hidden');
  if (confirmResolve) {
    confirmResolve(result);
    confirmResolve = null;
  }
}

// ---- Glossary editor ----

let glossaryData = { terms: {}, protected: [] };

function renderGlossaryEditor(data) {
  const termsList = $('#glossary-terms');
  const protectedList = $('#glossary-protected');
  termsList.innerHTML = '';
  protectedList.innerHTML = '';

  const terms = data.terms || {};
  Object.entries(terms).forEach(([ca, en]) => {
    const li = document.createElement('li');
    li.className = 'glossary-row';
    const caIn = document.createElement('input');
    caIn.type = 'text';
    caIn.value = ca;
    caIn.placeholder = 'Catalan term';
    const enIn = document.createElement('input');
    enIn.type = 'text';
    enIn.value = en;
    enIn.placeholder = 'English translation';
    const del = btn('✕', () => {
      li.remove();
    });
    li.append(caIn, enIn, del);
    termsList.appendChild(li);
  });

  (data.protected || []).forEach((word) => {
    const li = document.createElement('li');
    li.className = 'glossary-row';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = word;
    inp.placeholder = 'Proper noun / acronym';
    const del = btn('✕', () => {
      li.remove();
    });
    li.append(inp, del);
    protectedList.appendChild(li);
  });

  $('#glossary-add-term').onclick = () => {
    const li = document.createElement('li');
    li.className = 'glossary-row';
    const caIn = document.createElement('input');
    caIn.type = 'text';
    caIn.placeholder = 'Catalan term';
    const enIn = document.createElement('input');
    enIn.type = 'text';
    enIn.placeholder = 'English translation';
    const del = btn('✕', () => {
      li.remove();
    });
    li.append(caIn, enIn, del);
    termsList.appendChild(li);
    caIn.focus();
  };

  $('#glossary-add-protected').onclick = () => {
    const li = document.createElement('li');
    li.className = 'glossary-row';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.placeholder = 'Proper noun / acronym';
    const del = btn('✕', () => {
      li.remove();
    });
    li.append(inp, del);
    protectedList.appendChild(li);
    inp.focus();
  };
}

function collectGlossary() {
  const terms = {};
  $('#glossary-terms').querySelectorAll('li').forEach((li) => {
    const [caIn, enIn] = li.querySelectorAll('input');
    const ca = caIn.value.trim();
    const en = enIn.value.trim();
    if (ca && en) terms[ca.toLowerCase()] = en;
  });
  const protectedWords = [];
  $('#glossary-protected').querySelectorAll('li').forEach((li) => {
    const v = li.querySelector('input').value.trim();
    if (v) protectedWords.push(v);
  });
  return { terms, protected: protectedWords };
}

async function openGlossary() {
  try {
    glossaryData = await api('/admin-api/glossary');
  } catch (e) {
    status('Could not load glossary: ' + e.message, true);
    return;
  }
  renderGlossaryEditor(glossaryData);
  $('#glossary-modal').classList.remove('hidden');
}

function closeGlossary() {
  $('#glossary-modal').classList.add('hidden');
}

async function saveGlossary() {
  setBusy(true);
  try {
    const data = collectGlossary();
    await api('/admin-api/glossary', data);
    glossaryData = data;
    closeGlossary();
    status('Glossary saved — run Translate to apply it');
  } catch (e) {
    status('Glossary save failed: ' + e.message, true);
  }
  setBusy(false);
}

// ---- Wiring ----

$('#project-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.project-item');
  if (!btn) return;
  setMiscMode(false);
  currentId = btn.dataset.id;
  renderAll();
});
$('#btn-misc').addEventListener('click', () => {
  setMiscMode(true);
  renderAll();
});
$('#btn-add-misc-group').addEventListener('click', addMiscGroup);
$('#project-hidden').addEventListener('change', (e) => {
  const p = project();
  if (!p) return;
  p.hidden = e.target.checked;
  renderProjectList();
  markDirty();
});
$('#btn-save').addEventListener('click', () => {
  clearAutoSave();
  saveAll({ translate: true });
});
$('#btn-optimize').addEventListener('click', runOptimize);
$('#btn-seo').addEventListener('click', runSeo);
$('#btn-translate').addEventListener('click', runTranslate);
$('#btn-glossary').addEventListener('click', openGlossary);
$('#glossary-close').addEventListener('click', closeGlossary);
$('#glossary-cancel').addEventListener('click', closeGlossary);
$('#glossary-save').addEventListener('click', saveGlossary);
$('#confirm-ok').addEventListener('click', () => closeConfirm(true));
$('#confirm-cancel').addEventListener('click', () => closeConfirm(false));
$('#confirm-close').addEventListener('click', () => closeConfirm(false));
$('#btn-refresh').addEventListener('click', refreshImages);
$('#btn-new-project').addEventListener('click', () => {
  const id = prompt('New project id (folder name):');
  if (id) createProject(id.trim());
});
$('#btn-add-fragment').addEventListener('click', () => {
  frags().push({ title: '', subtitle: '', body: '' });
  renderFragments();
  markDirty();
});
$('#btn-add-image').addEventListener('click', () => openUpload('single'));
$('#btn-add-dual').addEventListener('click', () => openUpload('dual'));
$('#btn-add-imgtext').addEventListener('click', () => openUpload('imgtext'));
$('#btn-upload').addEventListener('click', () => openUpload('library'));
$('#file-input').addEventListener('change', (e) => {
  // Copy the FileList before clearing the input: clearing empties the live
  // FileList and handleUpload would receive 0 files.
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  handleUpload(files, uploadMode);
});
$('#btn-upload-pdf').addEventListener('click', () => $('#pdf-input').click());
$('#btn-convert-pdfs').addEventListener('click', convertAllPdfs);
$('#pdf-input').addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  handlePdfUpload(files);
});

$('#crop-close').addEventListener('click', closeCropEditor);
$('#crop-cancel').addEventListener('click', closeCropEditor);
$('#crop-apply').addEventListener('click', applyCropEditor);
$('#crop-remove').addEventListener('click', removeCropEditor);
$('#crop-rotate-left').addEventListener('click', () => rotateCropEditor(-90));
$('#crop-rotate-right').addEventListener('click', () => rotateCropEditor(90));
window.addEventListener('resize', () => {
  if (cropEditor && !$('#crop-modal').classList.contains('hidden')) layoutCropStage();
});
for (const selector of ['#crop-left', '#crop-right', '#crop-top', '#crop-bottom']) {
  $(selector).addEventListener('change', syncCropFromInputs);
}
$('#crop-box').addEventListener('pointerdown', (e) => {
  if (!cropEditor) return;
  e.preventDefault();
  const handleEl = e.target.closest ? e.target.closest('.crop-handle') : null;
  const handle = handleEl ? handleEl.dataset.handle : 'move';
  const stage = $('#crop-stage');
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  cropDrag = {
    handle,
    startX: e.clientX,
    startY: e.clientY,
    rect,
    crop: { ...cropEditor.crop }
  };
  window.addEventListener('pointermove', onCropDragMove);
  window.addEventListener('pointerup', onCropDragEnd);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#crop-modal') && !$('#crop-modal').classList.contains('hidden')) {
    closeCropEditor();
  }
});

let focusRefreshTimer = null;
window.addEventListener('focus', () => {
  clearTimeout(focusRefreshTimer);
  focusRefreshTimer = setTimeout(refreshDerivedState, 150);
});
if (adminChannel) {
  adminChannel.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'crops-updated') refreshDerivedState();
  });
}

function setMiscMode(on) {
  miscMode = !!on;
  try {
    sessionStorage.setItem('admin-misc-mode', miscMode ? '1' : '0');
  } catch {
    // ignore storage restrictions
  }
}

function openUpload(mode) {
  uploadMode = mode;
  if (mode === 'dual' || mode === 'library') $('#file-input').setAttribute('multiple', '');
  else $('#file-input').removeAttribute('multiple');
  $('#file-input').click();
}

try {
  miscMode = sessionStorage.getItem('admin-misc-mode') === '1';
} catch {
  miscMode = false;
}

loadState().catch((e) => status('Could not load state: ' + e.message, true));
