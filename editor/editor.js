// ─────────────────────────────────────────────────────────────
// Pocket Pals map editor. Plain JS, no build step.
//
// A project holds:
//   sheets      tileset / sprite sheet images (embedded as data URLs)
//   characters  NPC and trainer looks (+ an optional reference sprite)
//   maps        areas: three art layers, a Logic layer, and placed things
//
// The Logic layer uses the game's tile codes (see js/world/map.js) and is
// what "Export map.js" and "Playtest" send to the game. The art layers are
// saved in the project file, ready for when the game draws tile art.
// ─────────────────────────────────────────────────────────────
import { CREATURES, ENCOUNTERS } from '../js/data/creatures.js';
import { trainerSheet, TRAINER_FRAME, DIRS, PLAYER_LOOKS } from '../js/sprites.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const T = 16; // map tile size in editor pixels (the game's tiles are 16px too)
const ART_LAYERS = [
  { id: 'ground', name: 'Ground', key: '1' },
  { id: 'detail', name: 'Detail', key: '2' },
  { id: 'overhead', name: 'Overhead', key: '3' },
];
const LOGIC = [
  { code: '.', name: 'Grass (walkable)', color: '#8ad46e' },
  { code: ',', name: 'Path', color: '#e6cf96' },
  { code: 'g', name: 'Tall grass (encounters)', color: '#3f9c3c' },
  { code: 'f', name: 'Flowers', color: '#ff9ac0' },
  { code: 'T', name: 'Tree (solid)', color: '#2f6b3a' },
  { code: '~', name: 'Water (solid)', color: '#4f9be0' },
  { code: '#', name: 'Wall (solid, invisible)', color: '#8a8aa0' },
];
const LOGIC_COLOR = Object.fromEntries(LOGIC.map((l) => [l.code, l.color]));
const SOLID = new Set(['T', '~', '#', 's']);
const ENTITY_TYPES = [
  { type: 'npc', name: 'NPC', icon: '💬' },
  { type: 'trainer', name: 'Trainer', icon: '⚔' },
  { type: 'sign', name: 'Sign', icon: '🪧' },
  { type: 'building', name: 'Building', icon: '🏠' },
  { type: 'start', name: 'Player start', icon: '★' },
  { type: 'heal', name: 'Heal spot', icon: '✚' },
];
const DIR_NAMES = ['down', 'left', 'right', 'up'];
const BUILD = 5; // keep in step with js/world/testmap.js
const DB_NAME = 'pocket-pals-editor', DB_STORE = 'kv', DB_KEY = 'project';

// ── State ──
let project = null;
const ui = {
  tool: 'brush', layer: 'ground', visible: { ground: true, detail: true, overhead: true, logic: true, entities: true },
  zoom: 2, grid: true, entityType: 'npc', logicCode: '.', sheetId: null, paletteZoom: 1, palettePan: false,
  stamp: null,            // { kind:'art', w, h, cells:[...] } | { kind:'logic', code }
  paletteSel: null,       // { c0, r0, c1, r1 } on the current sheet
  selected: null,         // entity uid
  hover: null, drag: null, tab: 'sheets', charId: null,
};
const sheetImg = new Map();   // sheet id -> canvas (transparency key applied)
const charSheetCache = new Map();
let undoStack = [], redoStack = [];

const map = () => project.maps.find((m) => m.id === project.current) || project.maps[0];
const sheetById = (id) => project.sheets.find((s) => s.id === id);
const charById = (id) => project.characters.find((c) => c.id === id);

// ── Project creation ──
function newMap(name = 'New Area', w = 30, h = 20) {
  return {
    id: uid(), name, w, h, encounterTable: Object.keys(ENCOUNTERS)[0] || '', encounterRate: 0.12,
    layers: { ground: Array(w * h).fill(null), detail: Array(w * h).fill(null), overhead: Array(w * h).fill(null) },
    logic: Array(w * h).fill('.'), entities: [],
  };
}
function newProject() {
  const m = newMap('Willowby Town');
  return { version: 1, sheets: [], characters: [], maps: [m], current: m.id };
}

// ── Persistence (IndexedDB autosave; survives reloads in this browser) ──
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(DB_STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function dbGet() {
  const d = await db();
  return new Promise((res) => { const q = d.transaction(DB_STORE).objectStore(DB_STORE).get(DB_KEY); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
}
async function dbPut(v, key = DB_KEY) {
  const d = await db();
  return new Promise((res) => { const tx = d.transaction(DB_STORE, 'readwrite'); tx.objectStore(DB_STORE).put(v, key); tx.oncomplete = res; tx.onerror = res; });
}
let saveTimer = 0;
function dirty() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => { await dbPut(project); status('Autosaved'); }, 600);
}

// ── Sheets ──
function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
async function prepareSheet(s) {
  const img = await loadImage(s.src);
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const c = cv.getContext('2d'); c.drawImage(img, 0, 0);
  if (s.key) {
    const n = parseInt(s.key.slice(1), 16), kr = n >> 16, kg = (n >> 8) & 255, kb = n & 255;
    const d = c.getImageData(0, 0, cv.width, cv.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - kr) < 6 && Math.abs(p[i + 1] - kg) < 6 && Math.abs(p[i + 2] - kb) < 6) p[i + 3] = 0;
    c.putImageData(d, 0, 0);
  }
  sheetImg.set(s.id, cv);
}
const step = (s) => s.tile + s.gap;
const sheetCols = (s) => { const cv = sheetImg.get(s.id); return cv ? Math.max(1, Math.floor((cv.width - s.ox + s.gap) / step(s))) : 1; };
const sheetRows = (s) => { const cv = sheetImg.get(s.id); return cv ? Math.max(1, Math.floor((cv.height - s.oy + s.gap) / step(s))) : 1; };

async function addSheetFiles(files) {
  for (const f of files) {
    const src = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
    const s = { id: uid(), name: f.name.replace(/\.[^.]+$/, ''), src, tile: 16, ox: 0, oy: 0, gap: 0, key: null, tags: {} };
    project.sheets.push(s);
    await prepareSheet(s);
    ui.sheetId = s.id;
  }
  ui.paletteSel = null; renderSheetsTab(); autoPaletteZoom();
  dirty(); renderSheetsTab(); status(`Added ${files.length} sheet(s). Set the tile size if it isn't 16px.`);
}

// cell value for art layers: "sheetId:col:row"
function drawCell(c, val, dx, dy, size) {
  if (!val) return;
  const [sid, col, row] = val.split(':');
  const s = sheetById(sid), cv = sheetImg.get(sid);
  if (!s || !cv) { c.fillStyle = '#f0f'; c.fillRect(dx, dy, size, size); return; }
  c.drawImage(cv, s.ox + col * step(s), s.oy + row * step(s), s.tile, s.tile, dx, dy, size, size);
}

// ── Characters ──
function defaultLook() { return { ...PLAYER_LOOKS[Math.floor(Math.random() * PLAYER_LOOKS.length)] }; }
function randomLook() {
  const h = () => '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  const skins = ['#f2c9a0', '#e8b88f', '#c98f62', '#8d5a3b', '#f6d8bd'];
  const hairs = ['#2a2420', '#4a2f22', '#7a4a2a', '#e6c15a', '#b0b0b8', '#c0392b', '#3b5bd8'];
  return { hat: h(), shirt: h(), pants: h(), hair: hairs[Math.floor(Math.random() * hairs.length)], skin: skins[Math.floor(Math.random() * skins.length)] };
}
function newCharacter(name = 'New character', look = defaultLook()) {
  const ch = { id: uid(), name, look, ref: null };
  project.characters.push(ch);
  return ch;
}
function charSheet(ch) {
  const k = JSON.stringify(ch?.look || PLAYER_LOOKS[0]);
  if (!charSheetCache.has(k)) charSheetCache.set(k, trainerSheet(ch?.look || PLAYER_LOOKS[0]));
  return charSheetCache.get(k);
}

// ── Undo ──
function snapshot() {
  const m = map();
  return { mapId: m.id, data: JSON.stringify({ w: m.w, h: m.h, layers: m.layers, logic: m.logic, entities: m.entities }) };
}
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 150) undoStack.shift(); redoStack = []; }
function restore(snap) {
  const m = project.maps.find((x) => x.id === snap.mapId); if (!m) return;
  Object.assign(m, JSON.parse(snap.data));
  project.current = m.id; ui.selected = null;
  refreshMapSelect(); layout(); renderProps(); dirty(); draw();
}
function undo() { const s = undoStack.pop(); if (!s) return; const cur = project.maps.find((x) => x.id === s.mapId); if (cur) { project.current = cur.id; redoStack.push(snapshot()); } restore(s); }
function redo() { const s = redoStack.pop(); if (!s) return; const cur = project.maps.find((x) => x.id === s.mapId); if (cur) { project.current = cur.id; undoStack.push(snapshot()); } restore(s); }

// ── Map editing ──
const inBounds = (m, x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h;
function getVal(m, layer, x, y) { return layer === 'logic' ? m.logic[y * m.w + x] : m.layers[layer][y * m.w + x]; }
function setVal(m, layer, x, y, v) {
  if (!inBounds(m, x, y)) return;
  const i = y * m.w + x;
  if (layer === 'logic') { m.logic[i] = v || '.'; return; }
  m.layers[layer][i] = v;
  if (v && $('#autoLogic').checked) {
    const [sid, col, row] = v.split(':');
    const tag = sheetById(sid)?.tags[col + ',' + row];
    if (tag) m.logic[i] = tag;
  }
}
// value the current stamp puts at (x,y), tiling the stamp from origin (ox,oy)
function stampAt(x, y, ox, oy) {
  if (ui.tool === 'erase') return null;
  const st = ui.stamp;
  if (ui.layer === 'logic') return ui.logicCode;
  if (!st || st.kind !== 'art') return undefined;
  const sx = (((x - ox) % st.w) + st.w) % st.w, sy = (((y - oy) % st.h) + st.h) % st.h;
  return st.cells[sy * st.w + sx];
}
function paintBrush(x, y) {
  const m = map();
  if (ui.tool === 'erase' || ui.layer === 'logic') { setVal(m, ui.layer, x, y, ui.tool === 'erase' ? null : ui.logicCode); return; }
  const st = ui.stamp; if (!st || st.kind !== 'art') return;
  for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) setVal(m, ui.layer, x + i, y + j, st.cells[j * st.w + i]);
}
function paintRect(x0, y0, x1, y1) {
  const m = map();
  const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)], [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) { const v = stampAt(x, y, ax, ay); if (v !== undefined) setVal(m, ui.layer, x, y, v); }
}
function floodFill(x0, y0) {
  const m = map(), target = getVal(m, ui.layer, x0, y0);
  if (stampAt(x0, y0, x0, y0) === undefined) return;
  const seen = new Uint8Array(m.w * m.h), q = [[x0, y0]];
  while (q.length) {
    const [x, y] = q.pop();
    if (!inBounds(m, x, y) || seen[y * m.w + x] || getVal(m, ui.layer, x, y) !== target) continue;
    seen[y * m.w + x] = 1;
    q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (seen[y * m.w + x]) setVal(m, ui.layer, x, y, stampAt(x, y, x0, y0));
}
function pickAt(x, y) {
  const m = map();
  if (ui.layer === 'logic') { ui.logicCode = m.logic[y * m.w + x]; renderLogicPalette(); return; }
  const v = m.layers[ui.layer][y * m.w + x];
  if (!v) return;
  const [sid, col, row] = v.split(':');
  ui.stamp = { kind: 'art', w: 1, h: 1, cells: [v] };
  ui.sheetId = sid; ui.paletteSel = { c0: +col, r0: +row, c1: +col, r1: +row };
  setTool('brush'); renderSheetsTab();
}
function resizeMap(m, w, h) {
  const re = (arr, fill) => { const out = Array(w * h).fill(fill); for (let y = 0; y < Math.min(h, m.h); y++) for (let x = 0; x < Math.min(w, m.w); x++) out[y * w + x] = arr[y * m.w + x]; return out; };
  for (const l of ART_LAYERS) m.layers[l.id] = re(m.layers[l.id], null);
  m.logic = re(m.logic, '.');
  m.entities = m.entities.filter((e) => e.x < w && e.y < h);
  m.w = w; m.h = h;
}

// ── Entities ──
function entityAt(m, x, y) {
  for (let i = m.entities.length - 1; i >= 0; i--) {
    const e = m.entities[i];
    if (e.type === 'building' ? (x >= e.x && x < e.x + e.w && y >= e.y && y < e.y + e.d) : (e.x === x && e.y === y)) return e;
  }
  return null;
}
function placeEntity(x, y) {
  const m = map(), t = ui.entityType;
  const ensureChar = () => project.characters[0]?.id || newCharacter('Townsperson').id;
  let e = { uid: uid(), type: t, x, y };
  if (t === 'npc') Object.assign(e, { id: 'npc_' + uid().slice(0, 4), dir: 'down', char: ensureChar(), text: 'Hello there!' });
  if (t === 'trainer') Object.assign(e, { id: 'trainer_' + uid().slice(0, 4), name: 'Trainer', dir: 'down', sight: 4, char: ensureChar(), before: "Let's battle!", after: 'You win this time...', party: [[Object.keys(CREATURES)[0], 3]] });
  if (t === 'sign') Object.assign(e, { text: 'A sign.' });
  if (t === 'building') Object.assign(e, { id: 'house_' + uid().slice(0, 4), w: 5, d: 3, h: 2.0, wall: '#f3ead8', roof: '#d0533f', doorX: 2, label: 'House', care: false });
  if (t === 'start' || t === 'heal') { m.entities = m.entities.filter((o) => o.type !== t); Object.assign(e, { dir: t === 'start' ? 'up' : 'down' }); }
  m.entities.push(e);
  return e;
}

// ── Viewport / drawing ──
const vp = $('#viewport'), cv = $('#mapCanvas'), ctx = cv.getContext('2d');
let raf = 0;
function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (project?.maps.length) render(); }); }
function layout() {
  const m = map(), z = ui.zoom;
  $('#spacer').style.width = m.w * T * z + 'px';
  $('#spacer').style.height = m.h * T * z + 'px';
  $('#zoomLabel').textContent = z + '×';
  sizeCanvas();
}
function sizeCanvas() {
  const dpr = devicePixelRatio || 1;
  cv.width = vp.clientWidth * dpr; cv.height = vp.clientHeight * dpr;
  cv.style.width = vp.clientWidth + 'px'; cv.style.height = vp.clientHeight + 'px';
  draw();
}
function render() {
  const m = map(), z = ui.zoom, dpr = devicePixelRatio || 1, s = T * z;
  cv.style.left = vp.scrollLeft + 'px'; cv.style.top = vp.scrollTop + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#120f1f'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.translate(-vp.scrollLeft, -vp.scrollTop);
  const x0 = Math.max(0, Math.floor(vp.scrollLeft / s)), y0 = Math.max(0, Math.floor(vp.scrollTop / s));
  const x1 = Math.min(m.w, Math.ceil((vp.scrollLeft + vp.clientWidth) / s)), y1 = Math.min(m.h, Math.ceil((vp.scrollTop + vp.clientHeight) / s));
  ctx.fillStyle = '#2b2740'; ctx.fillRect(0, 0, m.w * s, m.h * s);
  const hasArt = (i) => (ui.visible.ground && m.layers.ground[i]) || (ui.visible.detail && m.layers.detail[i]);
  for (const l of ART_LAYERS) {
    if (l.id === 'overhead' || !ui.visible[l.id]) continue;
    const a = m.layers[l.id];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) drawCell(ctx, a[y * m.w + x], x * s, y * s, s);
  }
  if (ui.visible.logic) {
    // Unpainted cells show their logic colour solid, so the map stays readable while art
    // is half done. Over painted art, only the interesting codes get a tint (all of them
    // while you're on the Logic layer).
    const onLogic = ui.layer === 'logic' && ui.tool !== 'entity';
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * m.w + x, c = m.logic[i], art = hasArt(i);
      if (art && !onLogic && (c === '.' || c === ',')) continue;
      ctx.globalAlpha = art ? (onLogic ? 0.55 : 0.35) : 0.9;
      ctx.fillStyle = LOGIC_COLOR[c] || '#f0f'; ctx.fillRect(x * s, y * s, s, s);
    }
    ctx.globalAlpha = 1;
    if (z >= 2) {
      ctx.fillStyle = '#0008'; ctx.font = `bold ${Math.round(s * 0.45)}px monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = y * m.w + x, c = m.logic[i];
        if (c !== '.' && (onLogic || !hasArt(i))) ctx.fillText(c, x * s + s / 2, y * s + s / 2);
      }
    }
  }
  if (ui.visible.entities) drawEntities(m, s);
  if (ui.visible.overhead) { const a = m.layers.overhead; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) drawCell(ctx, a[y * m.w + x], x * s, y * s, s); }
  if (ui.grid && z >= 1) {
    ctx.strokeStyle = '#ffffff22'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = x0; x <= x1; x++) { ctx.moveTo(x * s + 0.5, y0 * s); ctx.lineTo(x * s + 0.5, y1 * s); }
    for (let y = y0; y <= y1; y++) { ctx.moveTo(x0 * s, y * s + 0.5); ctx.lineTo(x1 * s, y * s + 0.5); }
    ctx.stroke();
  }
  drawCursor(m, s);
}
function drawEntities(m, s) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const e of m.entities) {
    const px = e.x * s, py = e.y * s, sel = e.uid === ui.selected;
    if (e.type === 'building') {
      ctx.fillStyle = e.wall; ctx.fillRect(px, py, e.w * s, e.d * s);
      ctx.fillStyle = e.roof; ctx.fillRect(px, py, e.w * s, Math.max(s * 0.6, (e.d - 1) * s));
      ctx.fillStyle = e.care ? '#7fd0ff' : '#7a4c2c'; ctx.fillRect((e.x + e.doorX) * s + s * 0.2, (e.y + e.d - 1) * s + s * 0.25, s * 0.6, s * 0.75);
      ctx.strokeStyle = '#1d1a33'; ctx.lineWidth = 2; ctx.strokeRect(px + 1, py + 1, e.w * s - 2, e.d * s - 2);
      ctx.fillStyle = '#1d1a33'; ctx.font = `bold ${Math.max(9, s * 0.4)}px system-ui`; ctx.fillText(e.label || e.id, px + e.w * s / 2, py + s * 0.5);
    } else if (e.type === 'npc' || e.type === 'trainer') {
      const sh = charSheet(charById(e.char)), row = DIRS.indexOf(e.dir);
      const fw = TRAINER_FRAME.w, fh = TRAINER_FRAME.h, k = s / fw;
      ctx.drawImage(sh, 0, Math.max(0, row) * fh, fw, fh, px, py + s - fh * k, s, fh * k);
      if (e.type === 'trainer') {
        ctx.fillStyle = '#ee4b4b33';
        const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[e.dir];
        for (let i = 1; i <= e.sight; i++) ctx.fillRect((e.x + d[0] * i) * s, (e.y + d[1] * i) * s, s, s);
        ctx.fillStyle = '#ee4b4b'; ctx.fillRect(px + s - s * 0.3, py, s * 0.3, s * 0.3);
      }
    } else {
      const col = { sign: '#c89a5e', start: '#ffcf4a', heal: '#ff6b8a' }[e.type];
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, s * 0.38, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1d1a33'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#1d1a33'; ctx.font = `bold ${Math.max(9, s * 0.45)}px system-ui`;
      ctx.fillText({ sign: 'S', start: '★', heal: '✚' }[e.type], px + s / 2, py + s / 2 + 1);
    }
    if (sel) {
      const w = e.type === 'building' ? e.w : 1, h = e.type === 'building' ? e.d : 1;
      ctx.strokeStyle = '#ffcf4a'; ctx.lineWidth = 3; ctx.setLineDash([6, 4]); ctx.strokeRect(px - 2, py - 2, w * s + 4, h * s + 4); ctx.setLineDash([]);
    }
  }
}
function drawCursor(m, s) {
  const h = ui.hover; if (!h || !inBounds(m, h.x, h.y)) return;
  ctx.lineWidth = 2;
  if (ui.drag?.kind === 'rect') {
    const { x0, y0 } = ui.drag, ax = Math.min(x0, h.x), ay = Math.min(y0, h.y);
    ctx.strokeStyle = '#ffcf4a'; ctx.strokeRect(ax * s, ay * s, (Math.abs(h.x - x0) + 1) * s, (Math.abs(h.y - y0) + 1) * s);
    return;
  }
  let w = 1, hh = 1;
  if (ui.tool === 'brush' && ui.layer !== 'logic' && ui.stamp?.kind === 'art') {
    w = ui.stamp.w; hh = ui.stamp.h;
    ctx.globalAlpha = 0.6;
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) drawCell(ctx, ui.stamp.cells[j * w + i], (h.x + i) * s, (h.y + j) * s, s);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = ui.tool === 'erase' ? '#ee5b5b' : '#ffffffcc';
  ctx.strokeRect(h.x * s, h.y * s, w * s, hh * s);
}

// ── Pointer input on the map ──
let spaceDown = false;
function cellFromEvent(ev) {
  const r = vp.getBoundingClientRect(), s = T * ui.zoom;
  return { x: Math.floor((ev.clientX - r.left + vp.scrollLeft) / s), y: Math.floor((ev.clientY - r.top + vp.scrollTop) / s) };
}
const mapPointers = new Map();
vp.addEventListener('pointerdown', (ev) => {
  if (ev.target !== cv) return;
  vp.setPointerCapture(ev.pointerId);
  mapPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (mapPointers.size >= 2) {
    // A second finger: undo whatever the first finger just started, then pan/pinch.
    if (ui.drag && ['paint', 'rect', 'move'].includes(ui.drag.kind)) { const snap = undoStack.pop(); if (snap) restore(snap); }
    const g = gestureOf(mapPointers);
    ui.drag = { kind: 'gesture', last: g, startDist: g.dist, startZoom: ui.zoom };
    draw(); return;
  }
  const { x, y } = cellFromEvent(ev), m = map();
  if (ui.tool === 'hand' || spaceDown || ev.button === 1) { ui.drag = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, l: vp.scrollLeft, t: vp.scrollTop }; return; }
  if (!inBounds(m, x, y)) return;
  if (ui.tool === 'entity') {
    const e = entityAt(m, x, y);
    pushUndo();
    if (e) { ui.selected = e.uid; ui.drag = { kind: 'move', e, dx: x - e.x, dy: y - e.y, moved: false }; }
    else { const n = placeEntity(x, y); ui.selected = n.uid; ui.drag = { kind: 'move', e: n, dx: 0, dy: 0, moved: true }; dirty(); }
    showTab('props'); renderProps(); draw(); return;
  }
  if (ui.tool === 'pick') { pickAt(x, y); return; }
  if (ui.layer !== 'logic' && ui.tool !== 'erase' && ui.stamp?.kind !== 'art') { status('Pick a tile from a sheet first (right panel), or switch to the Logic layer.'); return; }
  pushUndo();
  if (ui.tool === 'fill') { floodFill(x, y); dirty(); draw(); return; }
  if (ui.tool === 'rect') { ui.drag = { kind: 'rect', x0: x, y0: y }; draw(); return; }
  ui.drag = { kind: 'paint', last: `${x},${y}` }; paintBrush(x, y); draw();
});
vp.addEventListener('pointermove', (ev) => {
  if (mapPointers.has(ev.pointerId)) mapPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (ui.drag?.kind === 'gesture') {
    const d = ui.drag, g = gestureOf(mapPointers);
    vp.scrollLeft -= g.cx - d.last.cx; vp.scrollTop -= g.cy - d.last.cy;
    if (g.dist && d.startDist) setZoom(Math.round(d.startZoom * g.dist / d.startDist), { clientX: g.cx, clientY: g.cy });
    d.last = g; return;
  }
  const c = cellFromEvent(ev), m = map();
  ui.hover = c;
  $('#coords').textContent = inBounds(m, c.x, c.y) ? `x ${c.x}, y ${c.y} · ${m.logic[c.y * m.w + c.x]}` : '';
  const d = ui.drag;
  if (d?.kind === 'pan') { vp.scrollLeft = d.l - (ev.clientX - d.sx); vp.scrollTop = d.t - (ev.clientY - d.sy); return; }
  if (d?.kind === 'paint' && `${c.x},${c.y}` !== d.last) { d.last = `${c.x},${c.y}`; paintBrush(c.x, c.y); }
  if (d?.kind === 'move') {
    const nx = clamp(c.x - d.dx, 0, m.w - (d.e.w || 1)), ny = clamp(c.y - d.dy, 0, m.h - (d.e.d || 1));
    if (nx !== d.e.x || ny !== d.e.y) { d.e.x = nx; d.e.y = ny; d.moved = true; renderProps(); }
  }
  draw();
});
const endDrag = (ev) => {
  mapPointers.delete(ev.pointerId);
  if (ui.drag?.kind === 'gesture') {
    if (mapPointers.size) { const g = gestureOf(mapPointers); Object.assign(ui.drag, { last: g, startDist: g.dist, startZoom: ui.zoom }); }
    else ui.drag = null;
    return;
  }
  const d = ui.drag; ui.drag = null;
  if (!d) return;
  if (d.kind === 'rect' && ui.hover) paintRect(d.x0, d.y0, ui.hover.x, ui.hover.y);
  if (d.kind === 'move' && !d.moved) undoStack.pop(); // just a click-to-select
  if (d.kind !== 'pan') dirty();
  draw();
};
vp.addEventListener('pointerup', endDrag);
vp.addEventListener('pointercancel', endDrag);
vp.addEventListener('pointerleave', () => { ui.hover = null; draw(); });
vp.addEventListener('scroll', draw);
vp.addEventListener('wheel', (ev) => { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); setZoom(ui.zoom + (ev.deltaY < 0 ? 1 : -1), ev); } }, { passive: false });
addEventListener('resize', sizeCanvas);

function setZoom(z, ev) {
  z = clamp(z, 1, 6); if (z === ui.zoom) return;
  const r = vp.getBoundingClientRect();
  const fx = ev ? ev.clientX - r.left : vp.clientWidth / 2, fy = ev ? ev.clientY - r.top : vp.clientHeight / 2;
  const wx = (vp.scrollLeft + fx) / ui.zoom, wy = (vp.scrollTop + fy) / ui.zoom;
  ui.zoom = z; layout();
  vp.scrollLeft = wx * z - fx; vp.scrollTop = wy * z - fy;
}

// ── Left panel: tools, layers, logic, entity types ──
function setTool(t) {
  ui.tool = t;
  $$('#tools [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  $('#entityPanel').hidden = t !== 'entity';
  if (t === 'entity') ui.visible.entities = true;
  vp.style.cursor = t === 'hand' ? 'grab' : 'crosshair';
  renderLayers(); draw();
}
function setLayer(l) { ui.layer = l; ui.visible[l] = true; renderLayers(); $('#logicPanel').hidden = l !== 'logic'; draw(); }
function renderLayers() {
  const rows = [...ART_LAYERS, { id: 'logic', name: 'Logic', key: '4' }, { id: 'entities', name: 'Things', key: 'V' }];
  $('#layers').innerHTML = rows.map((l) => `<div class="layer ${(l.id === 'entities' ? ui.tool === 'entity' : ui.layer === l.id && ui.tool !== 'entity') ? 'on' : ''}" data-layer="${l.id}">
    <button class="eye" data-eye="${l.id}" title="Show/hide">${ui.visible[l.id] ? '👁' : '–'}</button>${l.name}<span class="key">${l.key}</span></div>`).join('');
}
$('#layers').addEventListener('click', (ev) => {
  const eye = ev.target.closest('[data-eye]');
  if (eye) { ui.visible[eye.dataset.eye] = !ui.visible[eye.dataset.eye]; renderLayers(); draw(); return; }
  const row = ev.target.closest('[data-layer]'); if (!row) return;
  if (row.dataset.layer === 'entities') setTool('entity');
  else { if (ui.tool === 'entity') setTool('brush'); setLayer(row.dataset.layer); }
});
function renderLogicPalette() {
  $('#logicPalette').innerHTML = LOGIC.map((l) => `<button data-code="${esc(l.code)}" class="${ui.logicCode === l.code ? 'on' : ''}"><span class="swatch" style="background:${l.color}">${esc(l.code)}</span>${l.name}</button>`).join('');
}
$('#logicPalette').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-code]'); if (!b) return;
  ui.logicCode = b.dataset.code; setLayer('logic'); if (!['brush', 'rect', 'fill'].includes(ui.tool)) setTool('brush'); renderLogicPalette();
});
$('#entityTypes').innerHTML = ENTITY_TYPES.map((t) => `<button data-et="${t.type}">${t.icon} ${t.name}</button>`).join('');
$('#entityTypes').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-et]'); if (!b) return;
  ui.entityType = b.dataset.et; $$('#entityTypes [data-et]').forEach((x) => x.classList.toggle('on', x === b));
});
$('#tools').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });

// ── Right panel: tabs ──
function showTab(t) {
  ui.tab = t;
  $$('#tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $$('aside.right .tab').forEach((s) => { s.hidden = s.dataset.tab !== t; });
  if (t === 'sheets') renderSheetsTab();
  if (t === 'chars') renderCharsTab();
  if (t === 'props') renderProps();
}
$('#tabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });

// ── Sheets tab ──
const pcv = $('#paletteCanvas'), pctx = pcv.getContext('2d');
let pickingKey = false, tagCode = 'T';
function renderSheetsTab() {
  const sel = $('#sheetSelect');
  if (!sheetById(ui.sheetId)) ui.sheetId = project.sheets[0]?.id || null;
  sel.innerHTML = project.sheets.length ? project.sheets.map((s) => `<option value="${s.id}" ${s.id === ui.sheetId ? 'selected' : ''}>${esc(s.name)}</option>`).join('') : '<option>No sheets yet</option>';
  const s = sheetById(ui.sheetId);
  $('#sheetSettings').innerHTML = s ? `
    <div class="form">
      <label>Name</label><input type="text" data-sk="name" value="${esc(s.name)}">
      <label>Tile size</label><div><input type="number" min="4" max="128" data-sk="tile" value="${s.tile}"> px</div>
      <label>Offset</label><div><input type="number" min="0" data-sk="ox" value="${s.ox}"> <input type="number" min="0" data-sk="oy" value="${s.oy}"></div>
      <label>Gap</label><div><input type="number" min="0" data-sk="gap" value="${s.gap}"> px between tiles</div>
      <label>Transparent</label><div class="row" style="margin:0">
        <span class="swatch" style="background:${s.key || 'transparent'}">${s.key ? '' : '–'}</span>
        <button data-act="pick-key" class="${pickingKey ? 'on' : ''}">${pickingKey ? 'Click a colour…' : 'Pick colour'}</button>
        ${s.key ? '<button data-act="clear-key">Clear</button>' : ''}</div>
      <label>Tag tiles</label><div class="row" style="margin:0">
        <select id="tagCode">${LOGIC.map((l) => `<option value="${esc(l.code)}" ${l.code === tagCode ? 'selected' : ''}>${esc(l.code)} ${l.name}</option>`).join('')}</select>
        <button data-act="tag" title="Tag the selected palette tiles">Tag</button><button data-act="untag" title="Remove tags from selected tiles">Untag</button></div>
      <div class="full row" style="margin:0"><button data-act="del-sheet" class="danger">Remove sheet</button></div>
    </div>` : `<p class="hint">Add a tileset or sprite sheet (PNG). Sheets are stored inside your project in this browser, not uploaded anywhere.</p>`;
  $$('[data-pz]').forEach((b) => b.classList.toggle('on', b.dataset.pz !== 'fit' && +b.dataset.pz === ui.paletteZoom));
  drawPalette();
}
function drawPalette() {
  const s = sheetById(ui.sheetId), img = s && sheetImg.get(s.id);
  if (!img) { pcv.width = pcv.height = 0; return; }
  const z = ui.paletteZoom;
  pcv.width = img.width * z; pcv.height = img.height * z;
  pctx.imageSmoothingEnabled = false;
  pctx.drawImage(img, 0, 0, img.width * z, img.height * z);
  const st = step(s) * z;
  if (s.tile * z >= 8) {
    pctx.strokeStyle = '#ffffff30'; pctx.lineWidth = 1; pctx.beginPath();
    for (let c = 0; c <= sheetCols(s); c++) { const x = s.ox * z + c * st + 0.5; pctx.moveTo(x, 0); pctx.lineTo(x, pcv.height); }
    for (let r = 0; r <= sheetRows(s); r++) { const y = s.oy * z + r * st + 0.5; pctx.moveTo(0, y); pctx.lineTo(pcv.width, y); }
    pctx.stroke();
  }
  pctx.font = `bold ${Math.max(9, s.tile * z * 0.5)}px monospace`; pctx.textAlign = 'center'; pctx.textBaseline = 'middle';
  for (const [k, code] of Object.entries(s.tags)) {
    const [c, r] = k.split(',').map(Number), x = s.ox * z + c * st, y = s.oy * z + r * st;
    pctx.fillStyle = (LOGIC_COLOR[code] || '#f0f') + 'aa'; pctx.fillRect(x, y, s.tile * z * 0.45, s.tile * z * 0.45);
    pctx.fillStyle = '#000'; pctx.fillText(code, x + s.tile * z * 0.22, y + s.tile * z * 0.24);
  }
  const p = ui.paletteSel;
  if (p) {
    const [c0, c1] = [Math.min(p.c0, p.c1), Math.max(p.c0, p.c1)], [r0, r1] = [Math.min(p.r0, p.r1), Math.max(p.r0, p.r1)];
    pctx.strokeStyle = '#ffcf4a'; pctx.lineWidth = 2;
    pctx.strokeRect(s.ox * z + c0 * st, s.oy * z + r0 * st, (c1 - c0) * st + s.tile * z, (r1 - r0) * st + s.tile * z);
  }
}
function paletteCell(ev) {
  const s = sheetById(ui.sheetId), r = pcv.getBoundingClientRect(), z = ui.paletteZoom;
  const px = (ev.clientX - r.left) / z, py = (ev.clientY - r.top) / z;
  return { c: clamp(Math.floor((px - s.ox) / step(s)), 0, sheetCols(s) - 1), r: clamp(Math.floor((py - s.oy) / step(s)), 0, sheetRows(s) - 1), px, py };
}
// Touch-friendly gestures: two fingers pan (and pinch to zoom); "Move sheet" mode,
// the middle mouse button or holding Space pans with one pointer too.
function gestureOf(pointers) {
  const pts = [...pointers.values()], n = pts.length;
  const cx = pts.reduce((a, p) => a + p.x, 0) / n, cy = pts.reduce((a, p) => a + p.y, 0) / n;
  return { cx, cy, dist: n > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0 };
}
const palWrap = $('#paletteWrap'), palPointers = new Map();
let palDrag = false, palPan = null;
function setPaletteZoom(z, cx, cy, exact = false) {
  const img = sheetImg.get(ui.sheetId); if (!img) return;
  z = clamp(exact ? z : Math.round(z * 8) / 8, 0.05, 4);
  if (z === ui.paletteZoom) return;
  const r = palWrap.getBoundingClientRect();
  const fx = (cx ?? r.left + r.width / 2) - r.left, fy = (cy ?? r.top + r.height / 2) - r.top;
  const ix = (palWrap.scrollLeft + fx) / ui.paletteZoom, iy = (palWrap.scrollTop + fy) / ui.paletteZoom;
  ui.paletteZoom = z; drawPalette();
  palWrap.scrollLeft = ix * z - fx; palWrap.scrollTop = iy * z - fy;
  $$('[data-pz]').forEach((b) => b.classList.toggle('on', b.dataset.pz !== 'fit' && +b.dataset.pz === z));
}
pcv.addEventListener('pointerdown', (ev) => {
  const s = sheetById(ui.sheetId); if (!s) return;
  pcv.setPointerCapture(ev.pointerId);
  palPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (palPointers.size >= 2 || ui.palettePan || spaceDown || ev.button === 1) {
    if (palDrag && palPointers.size >= 2) { palDrag = false; ui.paletteSel = palPan?.prevSel ?? ui.paletteSel; }
    const g = gestureOf(palPointers);
    palPan = { last: g, startDist: g.dist, startZoom: ui.paletteZoom, prevSel: palPan?.prevSel };
    drawPalette(); return;
  }
  const p = paletteCell(ev);
  if (pickingKey) {
    const t = document.createElement('canvas'); t.width = 1; t.height = 1;
    loadImage(s.src).then(async (im) => {
      t.getContext('2d').drawImage(im, -Math.floor(p.px), -Math.floor(p.py));
      const [r, g, b] = t.getContext('2d').getImageData(0, 0, 1, 1).data;
      s.key = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
      pickingKey = false; await prepareSheet(s); dirty(); renderSheetsTab(); draw();
    });
    return;
  }
  palPan = { prevSel: ui.paletteSel }; palPan.last = null;
  palDrag = true;
  ui.paletteSel = { c0: p.c, r0: p.r, c1: p.c, r1: p.r }; drawPalette();
});
pcv.addEventListener('pointermove', (ev) => {
  if (!palPointers.has(ev.pointerId)) return;
  palPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (palPan?.last) {
    const g = gestureOf(palPointers);
    palWrap.scrollLeft -= g.cx - palPan.last.cx; palWrap.scrollTop -= g.cy - palPan.last.cy;
    if (g.dist && palPan.startDist) setPaletteZoom(palPan.startZoom * g.dist / palPan.startDist, g.cx, g.cy);
    else if (g.dist) { palPan.startDist = g.dist; palPan.startZoom = ui.paletteZoom; }
    palPan.last = g; return;
  }
  if (!palDrag) return;
  const p = paletteCell(ev); ui.paletteSel.c1 = p.c; ui.paletteSel.r1 = p.r; drawPalette();
});
const palUp = (ev) => {
  palPointers.delete(ev.pointerId);
  if (palPan?.last) {
    if (palPointers.size) { const g = gestureOf(palPointers); palPan.last = g; palPan.startDist = g.dist; palPan.startZoom = ui.paletteZoom; }
    else palPan = null;
    return;
  }
  if (!palDrag) return; palDrag = false; palPan = null;
  const p = ui.paletteSel, s = sheetById(ui.sheetId);
  const [c0, c1] = [Math.min(p.c0, p.c1), Math.max(p.c0, p.c1)], [r0, r1] = [Math.min(p.r0, p.r1), Math.max(p.r0, p.r1)];
  const cells = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(`${s.id}:${c}:${r}`);
  ui.stamp = { kind: 'art', w: c1 - c0 + 1, h: r1 - r0 + 1, cells };
  if (ui.layer === 'logic') setLayer('ground');
  if (!['brush', 'rect', 'fill'].includes(ui.tool)) setTool('brush');
  status(`Stamp: ${ui.stamp.w}×${ui.stamp.h} tile(s) on the ${ui.layer} layer`);
};
pcv.addEventListener('pointerup', palUp);
pcv.addEventListener('pointercancel', palUp);
palWrap.addEventListener('wheel', (ev) => { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); setPaletteZoom(ui.paletteZoom * (ev.deltaY < 0 ? 1.25 : 0.8), ev.clientX, ev.clientY); } }, { passive: false });
function autoPaletteZoom() {
  const img = sheetImg.get(ui.sheetId); if (!img) return;
  ui.paletteZoom = img.width * 2 <= palWrap.clientWidth ? 2 : 1;
  palWrap.scrollLeft = palWrap.scrollTop = 0;
}
$('#sheetSelect').addEventListener('change', (ev) => { ui.sheetId = ev.target.value; ui.paletteSel = null; autoPaletteZoom(); renderSheetsTab(); });
$('#sheetFile').addEventListener('change', (ev) => { if (ev.target.files.length) addSheetFiles([...ev.target.files]); ev.target.value = ''; });
$('#sheetSettings').addEventListener('change', async (ev) => {
  const s = sheetById(ui.sheetId), k = ev.target.dataset.sk;
  if (ev.target.id === 'tagCode') { tagCode = ev.target.value; return; }
  if (!s || !k) return;
  s[k] = k === 'name' ? ev.target.value : Math.max(k === 'tile' ? 4 : 0, +ev.target.value || 0);
  dirty(); if (k === 'name') renderSheetsTab(); else { drawPalette(); draw(); }
});
$$('[data-pz]').forEach((b) => b.addEventListener('click', () => {
  const img = sheetImg.get(ui.sheetId); if (!img) return;
  if (b.dataset.pz === 'fit') setPaletteZoom(Math.min(4, (palWrap.clientWidth - 2) / img.width), undefined, undefined, true);
  else setPaletteZoom(+b.dataset.pz);
}));
function selectedPaletteCells() {
  const p = ui.paletteSel; if (!p) return [];
  const out = [];
  for (let r = Math.min(p.r0, p.r1); r <= Math.max(p.r0, p.r1); r++) for (let c = Math.min(p.c0, p.c1); c <= Math.max(p.c0, p.c1); c++) out.push(c + ',' + r);
  return out;
}

// ── Characters tab ──
function renderCharsTab() {
  if (!charById(ui.charId)) ui.charId = project.characters[0]?.id || null;
  $('#charSelect').innerHTML = project.characters.length ? project.characters.map((c) => `<option value="${c.id}" ${c.id === ui.charId ? 'selected' : ''}>${esc(c.name)}</option>`).join('') : '<option>No characters yet</option>';
  const ch = charById(ui.charId);
  if (!ch) { $('#charForm').innerHTML = '<p class="hint">Characters are the looks you give NPCs and trainers. Make one with ＋ New.</p>'; return; }
  const used = project.maps.flatMap((m) => m.entities.filter((e) => e.char === ch.id).map(() => m.name));
  $('#charForm').innerHTML = `
    <div class="form">
      <label>Name</label><input type="text" data-ck="name" value="${esc(ch.name)}">
      <label>Colours</label><div class="colors">${['hat', 'shirt', 'pants', 'hair', 'skin'].map((k) => `<label>${k}<input type="color" data-look="${k}" value="${ch.look[k]}"></label>`).join('')}</div>
      <div class="full row"><canvas id="charPreview" class="preview"></canvas><button data-act="random-look">🎲 Random</button></div>
      <div class="full"><h3>Reference sprite (optional)</h3>
        <p class="hint">For your artist: point at a frame on any sheet. Select it in the Sheets palette, then press the button. The game still draws the colours above for now.</p>
        <div class="row"><button data-act="ref-from-palette">Use palette selection</button>${ch.ref ? '<button data-act="ref-clear">Clear</button>' : ''}</div>
        ${ch.ref ? `<canvas id="refPreview" class="preview" style="background:#2c2746"></canvas><p class="hint">${esc(sheetById(ch.ref.sheet)?.name || 'missing sheet')} · x${ch.ref.x} y${ch.ref.y} · ${ch.ref.w}×${ch.ref.h}px</p>` : ''}
      </div>
      <p class="full hint">Used by ${used.length} thing(s)${used.length ? ' in ' + esc([...new Set(used)].join(', ')) : ''}.</p>
    </div>`;
  const pv = $('#charPreview'), sh = charSheet(ch), fw = TRAINER_FRAME.w, fh = TRAINER_FRAME.h, k = 3;
  pv.width = fw * 4 * k + 30; pv.height = fh * k + 8;
  const c = pv.getContext('2d'); c.imageSmoothingEnabled = false;
  DIRS.forEach((_, i) => c.drawImage(sh, 0, i * fh, fw, fh, 6 + i * (fw * k + 6), 4, fw * k, fh * k));
  if (ch.ref) {
    const img = sheetImg.get(ch.ref.sheet), rp = $('#refPreview'), z = Math.max(1, Math.floor(160 / Math.max(ch.ref.w, ch.ref.h)));
    rp.width = ch.ref.w * z; rp.height = ch.ref.h * z;
    const rc = rp.getContext('2d'); rc.imageSmoothingEnabled = false;
    if (img) rc.drawImage(img, ch.ref.x, ch.ref.y, ch.ref.w, ch.ref.h, 0, 0, rp.width, rp.height);
  }
}
$('#charSelect').addEventListener('change', (ev) => { ui.charId = ev.target.value; renderCharsTab(); });
$('#charForm').addEventListener('input', (ev) => {
  const ch = charById(ui.charId); if (!ch) return;
  if (ev.target.dataset.look) { ch.look[ev.target.dataset.look] = ev.target.value; renderCharsTabPreviewOnly(); }
  if (ev.target.dataset.ck === 'name') ch.name = ev.target.value;
  dirty(); draw();
});
$('#charForm').addEventListener('change', (ev) => { if (ev.target.dataset.ck === 'name') renderCharsTab(); });
function renderCharsTabPreviewOnly() {
  const ch = charById(ui.charId), pv = $('#charPreview'); if (!pv) return;
  const sh = charSheet(ch), fw = TRAINER_FRAME.w, fh = TRAINER_FRAME.h, k = 3, c = pv.getContext('2d');
  c.clearRect(0, 0, pv.width, pv.height); c.imageSmoothingEnabled = false;
  DIRS.forEach((_, i) => c.drawImage(sh, 0, i * fh, fw, fh, 6 + i * (fw * k + 6), 4, fw * k, fh * k));
}

// ── Properties tab (selected thing, or the map) ──
const sel = () => map().entities.find((e) => e.uid === ui.selected);
function dirSelect(v) { return `<select data-pk="dir">${DIR_NAMES.map((d) => `<option ${d === v ? 'selected' : ''}>${d}</option>`).join('')}</select>`; }
function charSelect(v) { return `<select data-pk="char">${project.characters.map((c) => `<option value="${c.id}" ${c.id === v ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`; }
function renderProps() {
  const f = $('#propsForm'), e = sel(), m = map();
  if (!e) {
    f.innerHTML = `<h3>Map: ${esc(m.name)}</h3>
      <div class="form">
        <label>Name</label><input type="text" data-mk="name" value="${esc(m.name)}">
        <label>Size</label><div><input type="number" id="mapW" min="5" max="256" value="${m.w}"> × <input type="number" id="mapH" min="5" max="256" value="${m.h}"> <button data-act="resize">Resize</button></div>
        <label>Wild table</label><select data-mk="encounterTable">${Object.keys(ENCOUNTERS).map((k) => `<option ${k === m.encounterTable ? 'selected' : ''}>${k}</option>`).join('')}</select>
        <label>Encounter %</label><div><input type="number" data-mk="encounterRate" min="0" max="100" step="1" value="${Math.round(m.encounterRate * 100)}"> per step in tall grass</div>
      </div>
      <p class="hint">Resizing keeps the top-left corner. Wild tables live in js/data/creatures.js (ENCOUNTERS).</p>
      <p class="hint">Tip: pick the Things tool (V) and click something on the map to edit it here.</p>
      <div id="checks"></div>`;
    const issues = validate(m);
    $('#checks').innerHTML = issues.length ? `<h3>Before playtesting</h3><ul class="warn">${issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p class="hint">✓ Ready to playtest.</p>';
    return;
  }
  const head = `<h3>${ENTITY_TYPES.find((t) => t.type === e.type).name} at ${e.x}, ${e.y}</h3>`;
  let body = '';
  if (e.type === 'npc') body = `
    <label>ID</label><input type="text" data-pk="id" value="${esc(e.id)}">
    <label>Character</label>${charSelect(e.char)}
    <label>Facing</label>${dirSelect(e.dir)}
    <label class="full">What they say (one line per text box)</label><textarea class="full" data-pk="text">${esc(e.text)}</textarea>`;
  if (e.type === 'trainer') body = `
    <label>ID</label><input type="text" data-pk="id" value="${esc(e.id)}">
    <label>Name</label><input type="text" data-pk="name" value="${esc(e.name)}">
    <label>Character</label>${charSelect(e.char)}
    <label>Facing</label>${dirSelect(e.dir)}
    <label>Sight</label><div><input type="number" min="0" max="12" data-pk="sight" value="${e.sight}"> tiles</div>
    <label class="full">Before battle</label><textarea class="full" data-pk="before">${esc(e.before)}</textarea>
    <label class="full">After losing</label><textarea class="full" data-pk="after">${esc(e.after)}</textarea>
    <div class="full"><h3>Party</h3>${e.party.map(([sp, lv], i) => `<div class="party-row">
      <select data-party="${i}" data-pf="0">${Object.entries(CREATURES).map(([k, c]) => `<option value="${k}" ${k === sp ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <input type="number" min="1" max="100" data-party="${i}" data-pf="1" value="${lv}"><button data-act="party-del" data-i="${i}">✕</button></div>`).join('')}
      ${e.party.length < 6 ? '<button data-act="party-add">＋ Add creature</button>' : ''}</div>`;
  if (e.type === 'sign') body = `<label class="full">Sign text</label><textarea class="full" data-pk="text">${esc(e.text)}</textarea>`;
  if (e.type === 'building') body = `
    <label>ID</label><input type="text" data-pk="id" value="${esc(e.id)}">
    <label>Label</label><input type="text" data-pk="label" value="${esc(e.label)}">
    <label>Size</label><div><input type="number" min="1" max="20" data-pk="w" value="${e.w}"> wide × <input type="number" min="1" max="20" data-pk="d" value="${e.d}"> deep</div>
    <label>Height</label><input type="number" min="0.5" max="8" step="0.1" data-pk="h" value="${e.h}">
    <label>Door</label><div><input type="number" min="0" max="${e.w - 1}" data-pk="doorX" value="${e.doorX}"> tiles from the left, front row</div>
    <label>Colours</label><div class="colors"><label>wall<input type="color" data-pk="wall" value="${e.wall}"></label><label>roof<input type="color" data-pk="roof" value="${e.roof}"></label></div>
    <label>Care sign</label><input type="checkbox" data-pk="care" ${e.care ? 'checked' : ''}>
    <p class="full hint">Special IDs: <b>center</b> heals your team, <b>home</b> rests, <b>lab</b> shows a note. Any other ID says "Nobody's home." New behaviours go in enterDoor() in js/main.js.</p>`;
  if (e.type === 'start') body = `<label>Facing</label>${dirSelect(e.dir)}<p class="full hint">Where a new game (and every playtest) begins.</p>`;
  if (e.type === 'heal') body = `<label>Facing</label>${dirSelect(e.dir)}<p class="full hint">Where you wake up after losing a battle. Usually in front of the Care Center door.</p>`;
  f.innerHTML = head + `<div class="form">${body}</div><div class="row" style="margin-top:10px"><button data-act="deselect">Done</button><button data-act="del-entity" class="danger">Delete</button></div>`;
}
$('#propsForm').addEventListener('change', (ev) => {
  const t = ev.target, m = map(), e = sel();
  if (t.dataset.mk) {
    const k = t.dataset.mk;
    m[k] = k === 'encounterRate' ? clamp(+t.value, 0, 100) / 100 : t.value;
    if (k === 'name') refreshMapSelect();
    dirty(); return;
  }
  if (!e) return;
  pushUndo();
  if (t.dataset.party !== undefined) { const i = +t.dataset.party; e.party[i][+t.dataset.pf] = t.dataset.pf === '1' ? clamp(+t.value || 1, 1, 100) : t.value; }
  else if (t.dataset.pk) {
    const k = t.dataset.pk, num = ['sight', 'w', 'd', 'h', 'doorX'];
    e[k] = t.type === 'checkbox' ? t.checked : num.includes(k) ? +t.value : t.value;
    if (e.type === 'building') { e.w = clamp(e.w, 1, m.w - e.x); e.d = clamp(e.d, 1, m.h - e.y); e.doorX = clamp(e.doorX, 0, e.w - 1); }
    if (['w', 'd', 'doorX'].includes(k)) renderProps();
  }
  dirty(); draw();
});

// ── Validation + export ──
function validate(m) {
  const out = [], ids = new Set();
  const start = m.entities.find((e) => e.type === 'start');
  if (!start) out.push('Place a Player start (★).');
  if (!m.entities.find((e) => e.type === 'heal')) out.push('No Heal spot (✚): losing a battle will send you to the start instead.');
  const solidAt = (x, y) => SOLID.has(m.logic[y * m.w + x]) || m.entities.some((b) => b.type === 'building' && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.d);
  for (const e of m.entities) {
    if (e.id) { if (ids.has(e.id)) out.push(`Two things share the ID "${e.id}".`); ids.add(e.id); }
    if (['start', 'heal', 'npc', 'trainer'].includes(e.type) && solidAt(e.x, e.y)) out.push(`${e.type === 'start' ? 'Player start' : e.type === 'heal' ? 'Heal spot' : e.id} is on a solid tile (${e.x}, ${e.y}).`);
    if (e.type === 'trainer') {
      if (!e.party.length) out.push(`Trainer ${e.name} has no creatures.`);
      for (const [sp] of e.party) if (!CREATURES[sp]) out.push(`Trainer ${e.name} has an unknown creature "${sp}".`);
    }
    if ((e.type === 'npc' || e.type === 'trainer') && !charById(e.char)) out.push(`${e.id} has no character (look).`);
    if (e.type === 'building' && (e.y + e.d >= m.h)) out.push(`Building ${e.id}'s door is on the map's bottom edge, so it can't be reached.`);
  }
  if (!m.encounterTable || !ENCOUNTERS[m.encounterTable]) out.push('Pick a wild encounter table.');
  return out;
}
function toGameMap(m, withArt = false) {
  const logic = [...m.logic], signs = {}, buildings = [], npcs = [], trainers = [];
  const look = (id) => ({ ...(charById(id)?.look || PLAYER_LOOKS[0]) });
  const lines = (t) => String(t || '').split('\n').map((s) => s.trim()).filter(Boolean);
  for (const e of m.entities) {
    if (e.type === 'sign') { signs[`${e.x},${e.y}`] = lines(e.text).join(' '); logic[e.y * m.w + e.x] = 's'; }
    if (e.type === 'building') buildings.push({ id: e.id, x: e.x, y: e.y, w: e.w, d: e.d, h: e.h, wall: e.wall, roof: e.roof, door: [e.x + e.doorX, e.y + e.d - 1], label: e.label, ...(e.care ? { sign: 'care' } : {}) });
    if (e.type === 'npc') npcs.push({ id: e.id, x: e.x, y: e.y, dir: e.dir, look: look(e.char), text: lines(e.text) });
    if (e.type === 'trainer') trainers.push({ id: e.id, x: e.x, y: e.y, dir: e.dir, sight: e.sight, name: e.name, look: look(e.char), before: lines(e.before).join(' '), after: lines(e.after).join(' '), party: e.party.filter(([sp]) => CREATURES[sp]) });
  }
  const st = m.entities.find((e) => e.type === 'start'), hl = m.entities.find((e) => e.type === 'heal');
  const start = st ? { x: st.x, y: st.y, dir: st.dir } : { x: Math.floor(m.w / 2), y: Math.floor(m.h / 2), dir: 'down' };
  const tiles = [];
  for (let y = 0; y < m.h; y++) tiles.push(logic.slice(y * m.w, (y + 1) * m.w).join(''));
  const out = { name: m.name, encounterTable: m.encounterTable, encounterRate: m.encounterRate, tiles, buildings, signs, npcs, trainers, start, healSpot: hl ? { x: hl.x, y: hl.y, dir: hl.dir } : { ...start } };
  // Playtests carry the painted art; the game loads the sheet images from this browser.
  if (withArt && ART_LAYERS.some((l) => m.layers[l.id].some(Boolean))) out.art = { layers: { ground: [...m.layers.ground], detail: [...m.layers.detail], overhead: [...m.layers.overhead] } };
  return out;
}
function mapJs(gm) {
  const J = (v) => JSON.stringify(v);
  const objs = (arr) => arr.length ? '\n' + arr.map((o) => '    ' + J(o) + ',').join('\n') + '\n  ' : '';
  return `// ─────────────────────────────────────────────────────────────
// Map data. One character per tile:
//   T tree   . grass   , path   g tall grass (wild encounters)
//   ~ water  f flowers  s sign
//   # invisible wall (solid, drawn as grass)
// Buildings, NPCs and trainers are listed separately below.
//
// Made in the map editor (editor/index.html)? Its "Export map.js" button
// writes a whole replacement for this file. Its "Playtest" button opens the
// game with ?testmap, which loads the editor's map instead of this one.
//
// Exported from the map editor: "${gm.name.replace(/[\r\n]/g, ' ')}"
// ─────────────────────────────────────────────────────────────
import { TEST_MODE, TEST_MAP } from './testmap.js';
export { TEST_MODE };

export const MAP = TEST_MAP || {
  name: ${J(gm.name)},
  encounterTable: ${J(gm.encounterTable)},
  encounterRate: ${gm.encounterRate},
  tiles: [
${gm.tiles.map((r) => '    ' + J(r) + ',').join('\n')}
  ],
  // x, y = top-left tile; w, d = footprint in tiles; door = tile on front edge.
  buildings: [${objs(gm.buildings)}],
  signs: ${JSON.stringify(gm.signs, null, 4).replace(/\n}$/, '\n  }')},
  npcs: [${objs(gm.npcs)}],
  trainers: [${objs(gm.trainers)}],
  start: ${J(gm.start)},
  healSpot: ${J(gm.healSpot)},
};

export const BLOCKED = new Set(['T', '~', 's', '#']);
`;
}
function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function modal(html, actions = [['OK', true]]) {
  return new Promise((res) => {
    const d = document.createElement('div'); d.className = 'modal';
    d.innerHTML = `<div>${html}<div class="actions">${actions.map(([l, v, cls], i) => `<button data-i="${i}" class="${cls || ''}">${l}</button>`).join('')}</div></div>`;
    document.body.appendChild(d);
    d.addEventListener('click', (ev) => { const b = ev.target.closest('[data-i]'); if (!b) return; d.remove(); res(actions[+b.dataset.i][1]); });
  });
}
async function checkBeforeExport(m) {
  const issues = validate(m);
  if (!issues.length) return true;
  return modal(`<h3>Heads up</h3><ul class="warn">${issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`, [['Fix first', false], ['Continue anyway', true, 'primary']]);
}

// ── Import the game's current map ──
async function importGameMap() {
  const mod = await import('../js/world/map.js?' + Date.now());
  const g = mod.MAP, h = g.tiles.length, w = g.tiles[0].length;
  const m = newMap(g.name, w, h);
  m.encounterTable = g.encounterTable; m.encounterRate = g.encounterRate;
  m.logic = g.tiles.join('').split('').map((c) => (c === 's' ? '.' : c));
  const charFor = (look, name) => {
    const k = JSON.stringify(look);
    return (project.characters.find((c) => JSON.stringify(c.look) === k) || newCharacter(name, { ...look })).id;
  };
  for (const b of g.buildings) m.entities.push({ uid: uid(), type: 'building', id: b.id, x: b.x, y: b.y, w: b.w, d: b.d, h: b.h, wall: b.wall, roof: b.roof, doorX: b.door[0] - b.x, label: b.label || '', care: b.sign === 'care' });
  for (const [k, text] of Object.entries(g.signs || {})) { const [x, y] = k.split(',').map(Number); m.entities.push({ uid: uid(), type: 'sign', x, y, text }); }
  for (const n of g.npcs || []) m.entities.push({ uid: uid(), type: 'npc', id: n.id, x: n.x, y: n.y, dir: n.dir, char: charFor(n.look, n.id), text: [].concat(n.text).join('\n') });
  for (const t of g.trainers || []) m.entities.push({ uid: uid(), type: 'trainer', id: t.id, name: t.name, x: t.x, y: t.y, dir: t.dir, sight: t.sight, char: charFor(t.look, t.name), before: t.before, after: t.after, party: t.party.map((p) => [...p]) });
  m.entities.push({ uid: uid(), type: 'start', ...g.start });
  if (g.healSpot) m.entities.push({ uid: uid(), type: 'heal', ...g.healSpot });
  project.maps.push(m); project.current = m.id;
  return m;
}

// ── Top bar actions ──
function refreshMapSelect() {
  $('#mapSelect').innerHTML = project.maps.map((m) => `<option value="${m.id}" ${m.id === project.current ? 'selected' : ''}>${esc(m.name)} (${m.w}×${m.h})</option>`).join('');
}
$('#mapSelect').addEventListener('change', (ev) => { project.current = ev.target.value; ui.selected = null; layout(); renderProps(); dirty(); });
async function loadProject(p) {
  project = p; sheetImg.clear(); charSheetCache.clear(); undoStack = []; redoStack = [];
  ui.selected = null; ui.stamp = null; ui.paletteSel = null; ui.sheetId = p.sheets[0]?.id || null;
  await Promise.all(p.sheets.map((s) => prepareSheet(s).catch(() => status(`Couldn't load sheet ${s.name}`))));
  refreshMapSelect(); layout(); showTab(ui.tab); draw();
}
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, m = map(), e = sel();
  switch (act) {
    case 'new-project':
      if (await modal('<p>Start a new, empty project? The current one is replaced (save it first if you want to keep it).</p>', [['Cancel', false], ['New project', true, 'danger']])) { await loadProject(newProject()); dirty(); }
      break;
    case 'open': $('#openFile').click(); break;
    case 'save': {
      const withImages = await modal(`<h3>Save project</h3><p>Include the sheet images in the file? Without them the file is small, but you'll need to add the same sheets again after opening it.</p>
        <p class="hint">If these are placeholder rips of someone else's art, keep the project file out of your public GitHub repo.</p>`, [['Cancel', null], ['Without images', false], ['With images', true, 'primary']]);
      if (withImages === null) break;
      const out = withImages ? project : { ...project, sheets: project.sheets.map((s) => ({ ...s, src: '' })) };
      download(`${(project.maps[0]?.name || 'project').replace(/\W+/g, '-').toLowerCase()}.pals.json`, JSON.stringify(out));
      break;
    }
    case 'import-game': await importGameMap(); refreshMapSelect(); layout(); renderProps(); dirty(); status('Imported the game map as a new map.'); break;
    case 'add-map': {
      const name = prompt('Name for the new area?', 'Route 2'); if (!name) break;
      const nm = newMap(name, m.w, m.h); project.maps.push(nm); project.current = nm.id; refreshMapSelect(); layout(); renderProps(); dirty(); break;
    }
    case 'dup-map': { const c = JSON.parse(JSON.stringify(m)); c.id = uid(); c.name += ' copy'; c.entities.forEach((x) => { x.uid = uid(); }); project.maps.push(c); project.current = c.id; refreshMapSelect(); layout(); dirty(); break; }
    case 'del-map':
      if (project.maps.length < 2) { status("Can't delete the only map."); break; }
      if (await modal(`<p>Delete the map <b>${esc(m.name)}</b>? This can't be undone.</p>`, [['Cancel', false], ['Delete', true, 'danger']])) {
        project.maps = project.maps.filter((x) => x !== m); project.current = project.maps[0].id; undoStack = undoStack.filter((s) => s.mapId !== m.id); refreshMapSelect(); layout(); renderProps(); dirty();
      }
      break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'zoom-in': setZoom(ui.zoom + 1); break;
    case 'zoom-out': setZoom(ui.zoom - 1); break;
    case 'export': if (await checkBeforeExport(m)) { download('map.js', mapJs(toGameMap(m)), 'text/javascript'); status('Downloaded map.js. Replace js/world/map.js with it, then commit.'); } break;
    case 'playtest':
      if (!(await checkBeforeExport(m))) break;
      clearTimeout(saveTimer); await dbPut(project); await dbPut(toGameMap(m, true), 'testmap');
      window.open('../index.html?testmap', 'pocket-pals-playtest');
      status('Opened the playtest tab. Press Playtest again after changes to reload it.');
      break;
    case 'pick-key': pickingKey = !pickingKey; renderSheetsTab(); break;
    case 'pal-mode': ui.palettePan = !ui.palettePan; b.classList.toggle('on', ui.palettePan); palWrap.classList.toggle('panning', ui.palettePan); break;
    case 'pal-tall': b.classList.toggle('on', palWrap.classList.toggle('tall')); break;
    case 'clear-key': { const s = sheetById(ui.sheetId); s.key = null; await prepareSheet(s); dirty(); renderSheetsTab(); draw(); break; }
    case 'tag': case 'untag': {
      const s = sheetById(ui.sheetId), cells = selectedPaletteCells();
      if (!cells.length) { status('Select tiles in the palette first.'); break; }
      tagCode = $('#tagCode').value;
      for (const k of cells) { if (act === 'tag') s.tags[k] = tagCode; else delete s.tags[k]; }
      dirty(); drawPalette(); status(`${act === 'tag' ? 'Tagged' : 'Untagged'} ${cells.length} tile(s).`); break;
    }
    case 'del-sheet': {
      const s = sheetById(ui.sheetId);
      const uses = project.maps.reduce((n, mm) => n + ART_LAYERS.reduce((k, l) => k + mm.layers[l.id].filter((v) => v?.startsWith(s.id + ':')).length, 0), 0);
      if (await modal(`<p>Remove <b>${esc(s.name)}</b>?${uses ? ` ${uses} painted tile(s) use it and will be cleared.` : ''}</p>`, [['Cancel', false], ['Remove', true, 'danger']])) {
        for (const mm of project.maps) for (const l of ART_LAYERS) mm.layers[l.id] = mm.layers[l.id].map((v) => (v?.startsWith(s.id + ':') ? null : v));
        project.sheets = project.sheets.filter((x) => x !== s); sheetImg.delete(s.id); ui.stamp = null; ui.paletteSel = null; dirty(); renderSheetsTab(); draw();
      }
      break;
    }
    case 'add-char': { const ch = newCharacter('Character ' + (project.characters.length + 1), randomLook()); ui.charId = ch.id; dirty(); renderCharsTab(); break; }
    case 'del-char': {
      const ch = charById(ui.charId); if (!ch) break;
      const users = project.maps.flatMap((mm) => mm.entities).filter((x) => x.char === ch.id).length;
      if (users) { status(`${users} NPC(s)/trainer(s) still use ${ch.name}. Give them another character first.`); break; }
      project.characters = project.characters.filter((x) => x !== ch); dirty(); renderCharsTab(); break;
    }
    case 'random-look': { const ch = charById(ui.charId); ch.look = randomLook(); dirty(); renderCharsTab(); draw(); break; }
    case 'ref-from-palette': {
      const ch = charById(ui.charId), s = sheetById(ui.sheetId), p = ui.paletteSel;
      if (!s || !p) { status('Select a frame in the Sheets palette first.'); break; }
      const c0 = Math.min(p.c0, p.c1), r0 = Math.min(p.r0, p.r1), cw = Math.abs(p.c1 - p.c0) + 1, rh = Math.abs(p.r1 - p.r0) + 1;
      ch.ref = { sheet: s.id, x: s.ox + c0 * step(s), y: s.oy + r0 * step(s), w: cw * step(s) - s.gap, h: rh * step(s) - s.gap };
      dirty(); renderCharsTab(); break;
    }
    case 'ref-clear': charById(ui.charId).ref = null; dirty(); renderCharsTab(); break;
    case 'resize': {
      const w = clamp(+$('#mapW').value || m.w, 5, 256), h = clamp(+$('#mapH').value || m.h, 5, 256);
      pushUndo(); resizeMap(m, w, h); refreshMapSelect(); layout(); renderProps(); dirty(); break;
    }
    case 'party-add': pushUndo(); e.party.push([Object.keys(CREATURES)[0], 3]); renderProps(); dirty(); break;
    case 'party-del': pushUndo(); e.party.splice(+b.dataset.i, 1); renderProps(); dirty(); break;
    case 'deselect': ui.selected = null; renderProps(); draw(); break;
    case 'del-entity': deleteSelected(); break;
  }
});
function deleteSelected() {
  const m = map(); if (!sel()) return;
  pushUndo(); m.entities = m.entities.filter((x) => x.uid !== ui.selected); ui.selected = null; renderProps(); dirty(); draw();
}
$('#openFile').addEventListener('change', async (ev) => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (!p.maps?.length) throw new Error('not a project');
    await loadProject(p); dirty();
    const missing = p.sheets.filter((s) => !s.src).length;
    status(missing ? `Opened. ${missing} sheet(s) were saved without images: add them again.` : 'Project opened.');
  } catch { modal("<p>That file isn't a Pocket Pals map project.</p>"); }
});
$('#gridToggle').addEventListener('change', (ev) => { ui.grid = ev.target.checked; draw(); });

// ── Keyboard ──
addEventListener('keydown', (ev) => {
  if (ev.target.closest('input, textarea, select')) return;
  const k = ev.key.toLowerCase(), mod = ev.ctrlKey || ev.metaKey;
  if (mod && k === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { ev.preventDefault(); redo(); return; }
  if (mod) return;
  if (k === ' ') { spaceDown = true; vp.style.cursor = 'grab'; ev.preventDefault(); return; }
  const tools = { b: 'brush', r: 'rect', f: 'fill', e: 'erase', i: 'pick', v: 'entity', h: 'hand' };
  if (tools[k]) setTool(tools[k]);
  if (['1', '2', '3', '4'].includes(k)) { if (ui.tool === 'entity') setTool('brush'); setLayer(['ground', 'detail', 'overhead', 'logic'][+k - 1]); }
  if (k === 'g') { ui.grid = !ui.grid; $('#gridToggle').checked = ui.grid; draw(); }
  if (k === '+' || k === '=') setZoom(ui.zoom + 1);
  if (k === '-') setZoom(ui.zoom - 1);
  if ((k === 'delete' || k === 'backspace') && sel()) { ev.preventDefault(); deleteSelected(); }
  if (k === 'escape') { ui.selected = null; pickingKey = false; renderProps(); draw(); }
});
addEventListener('keyup', (ev) => { if (ev.key === ' ') { spaceDown = false; vp.style.cursor = ui.tool === 'hand' ? 'grab' : 'crosshair'; } });

function status(t) { $('#status').textContent = t; $('#coords').dataset.build = BUILD; }

// ── Boot ──
(async () => {
  document.title += ` (build ${BUILD})`; $('.brand').textContent += ` · build ${BUILD}`;
  renderLogicPalette(); setTool('brush'); setLayer('ground');
  $$('#entityTypes [data-et]')[0].classList.add('on');
  const saved = await dbGet().catch(() => null);
  if (saved?.maps?.length) { await loadProject(saved); status('Welcome back. Your project autosaves in this browser.'); }
  else {
    project = { version: 1, sheets: [], characters: [], maps: [], current: null };
    await importGameMap();
    await loadProject(project); dirty();
    setLayer('logic');
    status('Loaded the game\'s current map. Add a sheet (right panel) to start painting art.');
  }
})();
