// Admin UI: visual editor for projects, gallery entries, text fragments and images.

const $ = (sel) => document.querySelector(sel);

let state = null; // { projects, manifest, fragments:{id:[...]}, images:{id:[...]}, orphans }
let currentId = null;
let uploadMode = 'library';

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

function setBusy(on) {
  document.querySelectorAll('button').forEach((b) => (b.disabled = on));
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

function project() {
  return state.projects.find((p) => p.id === currentId);
}
function frags() {
  if (!state.fragments[currentId]) state.fragments[currentId] = [];
  return state.fragments[currentId];
}
function library() {
  return state.images[currentId] || [];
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
  resolveLinks();
  const ids = state.projects.map((p) => p.id);
  if (!ids.includes(currentId)) currentId = ids[0] || null;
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
  renderGallery();
  renderFragments();
  renderLibrary();
  syncHiddenCheckbox();
}

// ---- Project list / hidden / orphans ----

function renderProjectList() {
  const list = $('#project-list');
  list.innerHTML = '';
  for (const p of state.projects) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'project-item' + (p.id === currentId ? ' active' : '');
    b.dataset.id = p.id;
    b.textContent = (p.label || p.id.toUpperCase()) + (p.hidden ? ' · hidden' : '');
    b.title = p.id;
    li.appendChild(b);
    list.appendChild(li);
  }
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
    const im = document.createElement('img');
    const url = imgUrl(currentId, srcToFilename(s));
    im.src = url;
    im.loading = 'lazy';
    im.title = 'Click to enlarge';
    im.addEventListener('click', (e) => { e.stopPropagation(); openLightbox(url); });
    thumb.appendChild(im);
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

  // Alt
  if (type !== 'text') {
    wrap.appendChild(field('Alt', altInput(entry)));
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

  const title = document.createElement('input');
  title.type = 'text';
  title.placeholder = 'Title';
  title.value = f.title;
  title.addEventListener('input', () => { f.title = title.value; markDirty(); });

  const sub = document.createElement('textarea');
  sub.placeholder = 'Subtitle (workshop, purpose…)';
  sub.rows = 2;
  sub.value = f.subtitle;
  sub.addEventListener('input', () => { f.subtitle = sub.value; markDirty(); });

  const body = document.createElement('textarea');
  body.placeholder = 'Body';
  body.rows = 6;
  body.value = f.body;
  body.addEventListener('input', () => { f.body = body.value; markDirty(); });

  li.append(title, sub, body);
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
  const imgs = library();
  if (!imgs.length) {
    list.innerHTML = '<li class="empty">No images in this project folder.</li>';
    return;
  }
  for (const name of imgs) {
    const li = document.createElement('li');
    li.className = 'library-item';
    const im = document.createElement('img');
    im.src = imgUrl(currentId, name);
    im.loading = 'lazy';
    im.width = 90;
    const span = document.createElement('span');
    span.textContent = name;
    const addBtn = btn('＋', () => { project().gallery.push({ src: 'images/' + currentId + '/' + name, alt: name }); renderGallery(); markDirty(); });
    const delBtn = btn('🗑', () => deleteImage(name));
    li.append(im, span, addBtn, delBtn);
    list.appendChild(li);
  }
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
      await api('/admin-api/projects', { projects: clean });
      if (currentId) {
        await api('/admin-api/text', { projectId: currentId, fragments: frags(), translate });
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

async function refreshImages() {
  setBusy(true);
  status('Refreshing…');
  try {
    const fresh = await api('/admin-api/state');
    state.images = fresh.images;
    state.orphans = fresh.orphans;
    state.manifest = fresh.manifest;
    renderLibrary();
    renderOrphans();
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
    status(r.code === 0 ? 'Images optimized' : 'Optimize finished (code ' + r.code + ')');
    await loadState();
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

async function uploadOne(file) {
  const dataUrl = await readFileAsDataURL(file);
  return api('/admin-api/upload', { projectId: currentId, filename: file.name, dataUrl });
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
    await saveAll();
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
    await api('/admin-api/delete-image', { projectId: currentId, filename });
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
  currentId = btn.dataset.id;
  renderAll();
});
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
  handleUpload(e.target.files, uploadMode);
  e.target.value = '';
});

function openUpload(mode) {
  uploadMode = mode;
  if (mode === 'dual') $('#file-input').setAttribute('multiple', '');
  else $('#file-input').removeAttribute('multiple');
  $('#file-input').click();
}

loadState().catch((e) => status('Could not load state: ' + e.message, true));
