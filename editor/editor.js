// ─────────────────────────────────────────────────────────────
// Pocket Pals Maker: a map / event / database editor laid out like RPG Maker MV.
// Plain JS, no build step.
//
// A project holds:
//   sheets      tileset / sprite sheet images (embedded as data URLs)
//   characters  looks for NPCs and trainers (colours, or a 3x4 block on a sheet)
//   db          creatures, moves, types, encounters, starters (the Database)
//   maps        areas: three art layers, a Logic layer, and events
//
// The Logic layer uses the game's tile codes (see js/world/map.js): it decides
// collision, tall grass and where the 3D trees and grass stand.
// ▶ Playtest stores the map + Database in this browser for the game to load.
// ─────────────────────────────────────────────────────────────
import { CREATURES, ENCOUNTERS, STARTERS } from '../js/data/creatures.js';
import { MOVES } from '../js/data/moves.js';
import { TYPES, CHART } from '../js/data/types.js';
import { trainerSheet, TRAINER_FRAME, DIRS, PLAYER_LOOKS } from '../js/sprites.js';
import { $, $$, esc, uid, clamp, clone, modal, SheetView, gestureOf } from './util.js';
import { openDatabase, exportDataFiles } from './database.js';

const BUILD = 6; // keep in step with js/world/testmap.js
const T = 16;    // map tile size in editor pixels (the game's tiles are 16px too)
const ART_LAYERS = [{ id: 'ground', name: 'Ground' }, { id: 'detail', name: 'Detail' }, { id: 'overhead', name: 'Top' }];
export const LOGIC = [
  { code: '.', name: 'Grass (walkable)', color: '#8ad46e' },
  { code: ',', name: 'Path', color: '#e6cf96' },
  { code: 'g', name: 'Tall grass (wild encounters, 3D)', color: '#3f9c3c' },
  { code: 'f', name: 'Flowers', color: '#ff9ac0' },
  { code: 'T', name: 'Tree (solid, 3D)', color: '#2f6b3a' },
  { code: '~', name: 'Water (solid)', color: '#4f9be0' },
  { code: '#', name: 'Wall (solid, invisible)', color: '#8a8aa0' },
];
export const LOGIC_COLOR = Object.fromEntries(LOGIC.map((l) => [l.code, l.color]));
const SOLID = new Set(['T', '~', '#', 's']);
const EVENT_TYPES = [
  { type: 'npc', name: 'Person (talks)' }, { type: 'trainer', name: 'Trainer (battles)' }, { type: 'sign', name: 'Sign' },
  { type: 'building', name: 'Building / door' }, { type: 'start', name: 'Player start' }, { type: 'heal', name: 'Heal spot' },
];
const DB_NAME = 'pocket-pals-editor', DB_STORE = 'kv', DB_KEY = 'project';

// ── State ──
let project = null;
const ui = {
  mode: 'map', tool: 'brush', layer: 'ground', zoom: 2, grid: true, logicCode: '.',
  palTab: 'logic', stamp: null, paletteSel: null, selected: null, cursor: null, hover: null, drag: null, clipboard: null,
};
const sheetImg = new Map();
const lookCache = new Map();
let undoStack = [], redoStack = [];

const map = () => project.maps.find((m) => m.id === project.current) || project.maps[0];
const sheetById = (id) => project.sheets.find((s) => s.id === id);
const charById = (id) => project.characters.find((c) => c.id === id);
const db = () => project.db;

// Everything the Database window needs from here.
export const app = {
  get project() { return project; }, sheetImg, sheetById, charById, LOGIC, LOGIC_COLOR,
  dirty: () => dirty(), status: (t) => status(t), redraw: () => { lookCache.clear(); renderPalTabs(); renderPalette(); draw(); },
  charCanvas: (ch) => charCanvas(ch), newCharacter: (...a) => newCharacter(...a), randomLook: () => randomLook(),
  addSheets: () => $('#sheetFile').click(), prepareSheet: (s) => prepareSheet(s), freshDb: () => freshDb(),
  download: (...a) => download(...a), onSheetsAdded: null,
};

// ── Project ──
function freshDb() {
  return clone({ creatures: CREATURES, moves: MOVES, types: TYPES, chart: CHART, encounters: ENCOUNTERS, starters: STARTERS });
}
function newMap(name = 'New Area', w = 30, h = 20) {
  return {
    id: uid(), name, w, h, encounterTable: Object.keys(project?.db?.encounters || ENCOUNTERS)[0] || '', encounterRate: 0.12, hide3d: false,
    layers: { ground: Array(w * h).fill(null), detail: Array(w * h).fill(null), overhead: Array(w * h).fill(null) },
    logic: Array(w * h).fill('.'), entities: [],
  };
}
function upgrade(p) {
  p.version = 2;
  p.db ||= freshDb();
  p.characters ||= [];
  for (const c of p.characters) { delete c.ref; c.sprite ||= null; }
  for (const m of p.maps) m.hide3d ??= false;
  return p;
}

// ── Persistence (IndexedDB autosave) ──
function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open(DB_NAME, 1); r.onupgradeneeded = () => r.result.createObjectStore(DB_STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function dbGet(key = DB_KEY) {
  const d = await idb();
  return new Promise((res) => { const q = d.transaction(DB_STORE).objectStore(DB_STORE).get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
}
async function dbPut(v, key = DB_KEY) {
  const d = await idb();
  return new Promise((res) => { const tx = d.transaction(DB_STORE, 'readwrite'); tx.objectStore(DB_STORE).put(v, key); tx.oncomplete = res; tx.onerror = res; });
}
let saveTimer = 0;
function dirty() { clearTimeout(saveTimer); saveTimer = setTimeout(() => dbPut(project), 600); }

// ── Sheets ──
function loadImage(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
async function prepareSheet(s) {
  if (!s.src) return;
  const img = await loadImage(s.src);
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const c = cv.getContext('2d'); c.drawImage(img, 0, 0);
  if (s.key) {
    const n = parseInt(s.key.slice(1), 16), kr = n >> 16, kg = (n >> 8) & 255, kb = n & 255;
    const d = c.getImageData(0, 0, cv.width, cv.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - kr) < 6 && Math.abs(p[i + 1] - kg) < 6 && Math.abs(p[i + 2] - kb) < 6) p[i + 3] = 0;
    c.putImageData(d, 0, 0);
  }
  sheetImg.set(s.id, cv); lookCache.clear();
}
const step = (s) => s.tile + s.gap;
const sheetCols = (s) => { const cv = sheetImg.get(s.id); return cv ? Math.max(1, Math.floor((cv.width - s.ox + s.gap) / step(s))) : 1; };
const sheetRows = (s) => { const cv = sheetImg.get(s.id); return cv ? Math.max(1, Math.floor((cv.height - s.oy + s.gap) / step(s))) : 1; };
async function addSheetFiles(files) {
  let last;
  for (const f of files) {
    const src = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
    last = { id: uid(), name: f.name.replace(/\.[^.]+$/, ''), src, tile: 16, ox: 0, oy: 0, gap: 0, key: null, tags: {} };
    project.sheets.push(last); await prepareSheet(last);
  }
  if (last) { ui.palTab = last.id; ui.paletteSel = null; }
  dirty(); renderPalTabs(); renderPalette(); app.onSheetsAdded?.(last);
  status(`Added ${files.length} sheet(s). Tile size, transparent colour and tags: Database → Tilesets.`);
}
function drawCell(c, val, dx, dy, size) {
  if (!val) return;
  const [sid, col, row] = val.split(':');
  const s = sheetById(sid), cv = sheetImg.get(sid);
  if (!s || !cv) { c.fillStyle = '#f0f8'; c.fillRect(dx, dy, size, size); return; }
  c.drawImage(cv, s.ox + col * step(s), s.oy + row * step(s), s.tile, s.tile, dx, dy, size, size);
}

// ── Characters ──
function randomLook() {
  const h = () => '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  return { hat: h(), shirt: h(), pants: h(), hair: pick(['#2a2420', '#4a2f22', '#7a4a2a', '#e6c15a', '#b0b0b8', '#c0392b', '#3b5bd8']), skin: pick(['#f2c9a0', '#e8b88f', '#c98f62', '#8d5a3b', '#f6d8bd']) };
}
function newCharacter(name = 'New character', look = randomLook()) {
  const ch = { id: uid(), name, look, sprite: null };
  project.characters.push(ch);
  return ch;
}
// The 3x4 walking sheet (down, left, right, up × 3 frames) as the game will draw it.
function charCanvas(ch) {
  const k = JSON.stringify([ch?.look, ch?.sprite]);
  if (lookCache.has(k)) return lookCache.get(k);
  let out;
  const sp = ch?.sprite, img = sp && sheetImg.get(sp.sheet);
  if (img) {
    const c = document.createElement('canvas'); c.width = sp.fw * 3; c.height = sp.fh * 4;
    const g = c.getContext('2d');
    if (sp.layout === 'single') { for (let r = 0; r < 4; r++) for (let f = 0; f < 3; f++) g.drawImage(img, sp.x, sp.y, sp.fw, sp.fh, f * sp.fw, r * sp.fh, sp.fw, sp.fh); }
    else g.drawImage(img, sp.x, sp.y, sp.fw * 3, sp.fh * 4, 0, 0, sp.fw * 3, sp.fh * 4);
    out = { canvas: c, fw: sp.fw, fh: sp.fh };
  } else out = { canvas: trainerSheet(ch?.look || PLAYER_LOOKS[0]), fw: TRAINER_FRAME.w, fh: TRAINER_FRAME.h };
  lookCache.set(k, out);
  return out;
}
function drawCharFrame(c, ch, dir, x, y, w) {
  const { canvas, fw, fh } = charCanvas(ch), row = Math.max(0, DIRS.indexOf(dir)), h = w * fh / fw;
  c.drawImage(canvas, 0, row * fh, fw, fh, x, y + w - h, w, h);
}

// ── Undo ──
function snapshot() { const m = map(); return { mapId: m.id, data: JSON.stringify({ w: m.w, h: m.h, layers: m.layers, logic: m.logic, entities: m.entities }) }; }
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 150) undoStack.shift(); redoStack = []; }
function restore(snap) {
  const m = project.maps.find((x) => x.id === snap.mapId); if (!m) return;
  Object.assign(m, JSON.parse(snap.data)); project.current = m.id; ui.selected = null;
  renderMapList(); layout(); dirty(); draw();
}
function undo() { const s = undoStack.pop(); if (!s) return; project.current = s.mapId; redoStack.push(snapshot()); restore(s); }
function redo() { const s = redoStack.pop(); if (!s) return; project.current = s.mapId; undoStack.push(snapshot()); restore(s); }

// ── Painting ──
const inBounds = (m, x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h;
function getVal(m, layer, x, y) { return layer === 'logic' ? m.logic[y * m.w + x] : m.layers[layer][y * m.w + x]; }
function setVal(m, layer, x, y, v) {
  if (!inBounds(m, x, y)) return;
  const i = y * m.w + x;
  if (layer === 'logic') { m.logic[i] = v || '.'; return; }
  m.layers[layer][i] = v;
  if (v) { const [sid, col, row] = v.split(':'); const tag = sheetById(sid)?.tags[col + ',' + row]; if (tag) m.logic[i] = tag; }
}
function stampAt(x, y, ox, oy) {
  if (ui.tool === 'erase') return null;
  if (ui.layer === 'logic') return ui.logicCode;
  const st = ui.stamp; if (!st) return undefined;
  const sx = (((x - ox) % st.w) + st.w) % st.w, sy = (((y - oy) % st.h) + st.h) % st.h;
  return st.cells[sy * st.w + sx];
}
function paintBrush(x, y) {
  const m = map();
  if (ui.tool === 'erase' || ui.layer === 'logic') { setVal(m, ui.layer, x, y, ui.tool === 'erase' ? null : ui.logicCode); return; }
  const st = ui.stamp; if (!st) return;
  for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) setVal(m, ui.layer, x + i, y + j, st.cells[j * st.w + i]);
}
function paintRect(x0, y0, x1, y1) {
  const m = map(), ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) { const v = stampAt(x, y, ax, ay); if (v !== undefined) setVal(m, ui.layer, x, y, v); }
}
function floodFill(x0, y0) {
  const m = map(), target = getVal(m, ui.layer, x0, y0);
  if (stampAt(x0, y0, x0, y0) === undefined) return;
  const seen = new Uint8Array(m.w * m.h), q = [[x0, y0]];
  while (q.length) {
    const [x, y] = q.pop();
    if (!inBounds(m, x, y) || seen[y * m.w + x] || getVal(m, ui.layer, x, y) !== target) continue;
    seen[y * m.w + x] = 1; q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (seen[y * m.w + x]) setVal(m, ui.layer, x, y, stampAt(x, y, x0, y0));
}
function pickAt(x, y) {
  const m = map();
  if (ui.layer === 'logic') { ui.logicCode = m.logic[y * m.w + x]; ui.palTab = 'logic'; renderPalTabs(); renderPalette(); return; }
  const v = m.layers[ui.layer][y * m.w + x]; if (!v) return;
  const [sid, col, row] = v.split(':');
  ui.stamp = { w: 1, h: 1, cells: [v] }; ui.palTab = sid; ui.paletteSel = { c0: +col, r0: +row, c1: +col, r1: +row };
  setTool('brush'); renderPalTabs(); renderPalette();
}
function resizeMap(m, w, h) {
  const re = (arr, fill) => { const out = Array(w * h).fill(fill); for (let y = 0; y < Math.min(h, m.h); y++) for (let x = 0; x < Math.min(w, m.w); x++) out[y * w + x] = arr[y * m.w + x]; return out; };
  for (const l of ART_LAYERS) m.layers[l.id] = re(m.layers[l.id], null);
  m.logic = re(m.logic, '.'); m.entities = m.entities.filter((e) => e.x < w && e.y < h); m.w = w; m.h = h;
}

// ── Events ──
function eventAt(m, x, y) {
  for (let i = m.entities.length - 1; i >= 0; i--) {
    const e = m.entities[i];
    if (e.type === 'building' ? (x >= e.x && x < e.x + e.w && y >= e.y && y < e.y + e.d) : (e.x === x && e.y === y)) return e;
  }
  return null;
}
function defaultsFor(t) {
  const anyChar = () => project.characters[0]?.id || newCharacter('Townsperson').id;
  return {
    npc: () => ({ id: 'npc_' + uid().slice(0, 4), dir: 'down', char: anyChar(), text: 'Hello there!' }),
    trainer: () => ({ id: 'trainer_' + uid().slice(0, 4), name: 'Trainer', dir: 'down', sight: 4, char: anyChar(), before: "Let's battle!", after: 'You win this time...', party: [[Object.keys(db().creatures)[0], 3]] }),
    sign: () => ({ text: 'A sign.' }),
    building: () => ({ id: 'house_' + uid().slice(0, 4), w: 5, d: 3, h: 2.0, wall: '#f3ead8', roof: '#d0533f', doorX: 2, label: 'House', care: false }),
    start: () => ({ dir: 'up' }), heal: () => ({ dir: 'down' }),
  }[t]();
}
const sel = () => map().entities.find((e) => e.uid === ui.selected);

// ── Map view ──
const vp = $('#viewport'), cv = $('#mapCanvas'), ctx = cv.getContext('2d');
let raf = 0;
function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (project?.maps.length) render(); }); }
function layout() {
  const m = map(), z = ui.zoom;
  $('#spacer').style.width = m.w * T * z + 'px'; $('#spacer').style.height = m.h * T * z + 'px';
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
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#15141b'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.translate(-vp.scrollLeft, -vp.scrollTop);
  const x0 = Math.max(0, Math.floor(vp.scrollLeft / s)), y0 = Math.max(0, Math.floor(vp.scrollTop / s));
  const x1 = Math.min(m.w, Math.ceil((vp.scrollLeft + vp.clientWidth) / s)), y1 = Math.min(m.h, Math.ceil((vp.scrollTop + vp.clientHeight) / s));
  const onLogic = ui.mode === 'map' && ui.layer === 'logic';
  const hasArt = (i) => m.layers.ground[i] || m.layers.detail[i];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * m.w + x;
    if (!hasArt(i)) { ctx.fillStyle = LOGIC_COLOR[m.logic[i]] || '#f0f'; ctx.globalAlpha = 0.9; ctx.fillRect(x * s, y * s, s, s); ctx.globalAlpha = 1; }
    drawCell(ctx, m.layers.ground[i], x * s, y * s, s); drawCell(ctx, m.layers.detail[i], x * s, y * s, s);
  }
  ctx.font = `bold ${Math.round(s * 0.45)}px monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * m.w + x, c = m.logic[i], art = hasArt(i);
    if (art && (onLogic || !'.,'.includes(c))) { ctx.globalAlpha = onLogic ? 0.55 : 0.3; ctx.fillStyle = LOGIC_COLOR[c] || '#f0f'; ctx.fillRect(x * s, y * s, s, s); ctx.globalAlpha = 1; }
    if (z >= 2 && c !== '.' && (onLogic || !art)) { ctx.fillStyle = '#0008'; ctx.fillText(c, x * s + s / 2, y * s + s / 2); }
  }
  drawEvents(m, s);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) drawCell(ctx, m.layers.overhead[y * m.w + x], x * s, y * s, s);
  if (ui.mode === 'event') { ctx.fillStyle = '#0000001a'; ctx.fillRect(0, 0, m.w * s, m.h * s); }
  if (ui.grid) {
    ctx.strokeStyle = ui.mode === 'event' ? '#ffffff40' : '#ffffff22'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = x0; x <= x1; x++) { ctx.moveTo(x * s + 0.5, y0 * s); ctx.lineTo(x * s + 0.5, y1 * s); }
    for (let y = y0; y <= y1; y++) { ctx.moveTo(x0 * s, y * s + 0.5); ctx.lineTo(x1 * s, y * s + 0.5); }
    ctx.stroke();
  }
  drawCursor(m, s);
}
function drawEvents(m, s) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const ev = ui.mode === 'event';
  for (const e of m.entities) {
    const px = e.x * s, py = e.y * s;
    if (e.type === 'building') {
      ctx.fillStyle = e.wall; ctx.fillRect(px, py, e.w * s, e.d * s);
      ctx.fillStyle = e.roof; ctx.fillRect(px, py, e.w * s, Math.max(s * 0.6, (e.d - 1) * s));
      ctx.fillStyle = e.care ? '#7fd0ff' : '#7a4c2c'; ctx.fillRect((e.x + e.doorX) * s + s * 0.2, (e.y + e.d - 1) * s + s * 0.25, s * 0.6, s * 0.75);
      ctx.strokeStyle = '#1d1a33'; ctx.lineWidth = 2; ctx.strokeRect(px + 1, py + 1, e.w * s - 2, e.d * s - 2);
      ctx.fillStyle = '#1d1a33'; ctx.font = `bold ${Math.max(10, s * 0.4)}px system-ui`; ctx.fillText(e.label || e.id, px + e.w * s / 2, py + s * 0.5);
    } else if (e.type === 'npc' || e.type === 'trainer') {
      if (e.type === 'trainer' && ev) {
        const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[e.dir];
        ctx.fillStyle = '#ee4b4b30'; for (let i = 1; i <= e.sight; i++) ctx.fillRect((e.x + d[0] * i) * s, (e.y + d[1] * i) * s, s, s);
      }
      drawCharFrame(ctx, charById(e.char), e.dir, px, py, s);
    } else {
      const col = { sign: '#c89a5e', start: '#ffcf4a', heal: '#ff6b8a' }[e.type];
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, s * 0.38, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1d1a33'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#1d1a33'; ctx.font = `bold ${Math.max(10, s * 0.45)}px system-ui`; ctx.fillText({ sign: 'S', start: '★', heal: '✚' }[e.type], px + s / 2, py + s / 2 + 1);
    }
    if (ev) { // RPG Maker-style event frame
      const w = e.type === 'building' ? e.w : 1, h = e.type === 'building' ? e.d : 1;
      ctx.strokeStyle = e.uid === ui.selected ? '#ffcf4a' : '#ffffffaa'; ctx.lineWidth = e.uid === ui.selected ? 3 : 1.5;
      ctx.strokeRect(px + 2, py + 2, w * s - 4, h * s - 4);
    }
  }
}
function drawCursor(m, s) {
  ctx.lineWidth = 2;
  if (ui.mode === 'event') {
    const c = ui.cursor; if (c && inBounds(m, c.x, c.y)) { ctx.strokeStyle = '#ffffff'; ctx.setLineDash([5, 3]); ctx.strokeRect(c.x * s + 1, c.y * s + 1, s - 2, s - 2); ctx.setLineDash([]); }
    return;
  }
  const h = ui.hover; if (!h || !inBounds(m, h.x, h.y)) return;
  if (ui.drag?.kind === 'rect') {
    const { x0, y0 } = ui.drag;
    ctx.strokeStyle = '#ffcf4a'; ctx.strokeRect(Math.min(x0, h.x) * s, Math.min(y0, h.y) * s, (Math.abs(h.x - x0) + 1) * s, (Math.abs(h.y - y0) + 1) * s);
    return;
  }
  let w = 1, hh = 1;
  if (ui.tool === 'brush' && ui.layer !== 'logic' && ui.stamp) {
    w = ui.stamp.w; hh = ui.stamp.h; ctx.globalAlpha = 0.6;
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) drawCell(ctx, ui.stamp.cells[j * w + i], (h.x + i) * s, (h.y + j) * s, s);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = ui.tool === 'erase' ? '#ee5b5b' : '#ffffffcc'; ctx.strokeRect(h.x * s, h.y * s, w * s, hh * s);
}

// ── Map pointer input (mouse, pen, touch; two fingers pan / pinch) ──
let spaceDown = false, lastTap = { t: 0, x: -1, y: -1 };
const mapPointers = new Map();
function cellFromEvent(ev) {
  const r = vp.getBoundingClientRect(), s = T * ui.zoom;
  return { x: Math.floor((ev.clientX - r.left + vp.scrollLeft) / s), y: Math.floor((ev.clientY - r.top + vp.scrollTop) / s) };
}
vp.addEventListener('pointerdown', (ev) => {
  if (ev.target !== cv) return;
  vp.setPointerCapture(ev.pointerId);
  mapPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (mapPointers.size >= 2) {
    if (ui.drag && ['paint', 'rect', 'move'].includes(ui.drag.kind)) { const snap = undoStack.pop(); if (snap) restore(snap); }
    const g = gestureOf(mapPointers); ui.drag = { kind: 'gesture', last: g, startDist: g.dist, startZoom: ui.zoom }; draw(); return;
  }
  const { x, y } = cellFromEvent(ev), m = map();
  if (spaceDown || ev.button === 1) { ui.drag = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, l: vp.scrollLeft, t: vp.scrollTop }; return; }
  if (!inBounds(m, x, y)) return;
  if (ui.mode === 'event') {
    const now = performance.now(), dbl = now - lastTap.t < 380 && lastTap.x === x && lastTap.y === y;
    lastTap = { t: now, x, y };
    const e = eventAt(m, x, y);
    ui.cursor = { x, y }; ui.selected = e?.uid || null;
    if (dbl) { ui.drag = null; editEvent(e || null, x, y); return; }
    if (e) { pushUndo(); ui.drag = { kind: 'move', e, dx: x - e.x, dy: y - e.y, moved: false }; }
    updateEventButtons(); draw(); return;
  }
  if (ui.tool === 'pick') { pickAt(x, y); return; }
  if (ui.layer !== 'logic' && ui.tool !== 'erase' && !ui.stamp) { status('Pick a tile from a sheet tab first (left), or choose the Logic layer.'); return; }
  pushUndo();
  if (ui.tool === 'fill') { floodFill(x, y); dirty(); draw(); return; }
  if (ui.tool === 'rect') { ui.drag = { kind: 'rect', x0: x, y0: y }; draw(); return; }
  ui.drag = { kind: 'paint', last: `${x},${y}` }; paintBrush(x, y); draw();
});
vp.addEventListener('pointermove', (ev) => {
  if (mapPointers.has(ev.pointerId)) mapPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  const d = ui.drag;
  if (d?.kind === 'gesture') {
    const g = gestureOf(mapPointers);
    vp.scrollLeft -= g.cx - d.last.cx; vp.scrollTop -= g.cy - d.last.cy;
    if (g.dist && d.startDist) setZoom(Math.round(d.startZoom * g.dist / d.startDist), { clientX: g.cx, clientY: g.cy });
    d.last = g; return;
  }
  const c = cellFromEvent(ev), m = map(); ui.hover = c;
  $('#coords').textContent = inBounds(m, c.x, c.y) ? `${c.x}, ${c.y} · ${LOGIC.find((l) => l.code === m.logic[c.y * m.w + c.x])?.name || m.logic[c.y * m.w + c.x]}` : '';
  if (d?.kind === 'pan') { vp.scrollLeft = d.l - (ev.clientX - d.sx); vp.scrollTop = d.t - (ev.clientY - d.sy); return; }
  if (d?.kind === 'paint' && `${c.x},${c.y}` !== d.last) { d.last = `${c.x},${c.y}`; paintBrush(c.x, c.y); }
  if (d?.kind === 'move') {
    const nx = clamp(c.x - d.dx, 0, m.w - (d.e.w || 1)), ny = clamp(c.y - d.dy, 0, m.h - (d.e.d || 1));
    if (nx !== d.e.x || ny !== d.e.y) { d.e.x = nx; d.e.y = ny; d.moved = true; ui.cursor = { x: c.x, y: c.y }; }
  }
  draw();
});
const endDrag = (ev) => {
  mapPointers.delete(ev.pointerId);
  if (ui.drag?.kind === 'gesture') { if (mapPointers.size) { const g = gestureOf(mapPointers); Object.assign(ui.drag, { last: g, startDist: g.dist, startZoom: ui.zoom }); } else ui.drag = null; return; }
  const d = ui.drag; ui.drag = null; if (!d) return;
  if (d.kind === 'rect' && ui.hover) paintRect(d.x0, d.y0, ui.hover.x, ui.hover.y);
  if (d.kind === 'move' && !d.moved) undoStack.pop();
  if (d.kind !== 'pan') dirty();
  draw();
};
vp.addEventListener('pointerup', endDrag); vp.addEventListener('pointercancel', endDrag);
vp.addEventListener('pointerleave', () => { ui.hover = null; draw(); });
vp.addEventListener('scroll', draw);
vp.addEventListener('wheel', (ev) => { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); setZoom(ui.zoom + (ev.deltaY < 0 ? 1 : -1), ev); } }, { passive: false });
addEventListener('resize', sizeCanvas);
function setZoom(z, ev) {
  z = clamp(z, 1, 6); if (z === ui.zoom) return;
  const r = vp.getBoundingClientRect(), fx = ev ? ev.clientX - r.left : vp.clientWidth / 2, fy = ev ? ev.clientY - r.top : vp.clientHeight / 2;
  const wx = (vp.scrollLeft + fx) / ui.zoom, wy = (vp.scrollTop + fy) / ui.zoom;
  ui.zoom = z; layout(); vp.scrollLeft = wx * z - fx; vp.scrollTop = wy * z - fy;
}

// ── Toolbar ──
function setMode(mode) {
  ui.mode = mode;
  $$('#modeGroup [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $('#drawGroup').hidden = $('#layerGroup').hidden = mode !== 'map';
  $('#eventGroup').hidden = mode !== 'event';
  if (mode === 'event') { status('Event mode: tap a tile, then ＋ New (or double-tap it). Double-tap an event to edit; drag to move.'); updateEventButtons(); }
  draw();
}
function setTool(t) { ui.tool = t; $$('#drawGroup [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t)); draw(); }
function setLayer(l) {
  ui.layer = l; $$('#layerGroup [data-layer]').forEach((b) => b.classList.toggle('on', b.dataset.layer === l));
  if (l === 'logic' && ui.palTab !== 'logic') { ui.palTab = 'logic'; renderPalTabs(); renderPalette(); }
  else if (l !== 'logic' && ui.palTab === 'logic' && project?.sheets.length) { ui.palTab = project.sheets[0].id; renderPalTabs(); renderPalette(); }
  else if (ui.palTab === 'logic') renderPalette();
  draw();
}
function updateEventButtons() {
  const has = !!sel();
  $('[data-act="ev-edit"]').disabled = !has && !ui.cursor; $('[data-act="ev-copy"]').disabled = !has;
  $('[data-act="ev-delete"]').disabled = !has; $('[data-act="ev-paste"]').disabled = !ui.clipboard || !ui.cursor;
  $('[data-act="ev-new"]').disabled = !ui.cursor;
}
$('#modeGroup').addEventListener('click', (ev) => { const b = ev.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
$('#drawGroup').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
$('#layerGroup').addEventListener('click', (ev) => { const b = ev.target.closest('[data-layer]'); if (b) setLayer(b.dataset.layer); });

// ── Left panel: tile palette with sheet tabs ──
const palView = new SheetView($('#palWrap'), {
  overlay: (c, z) => {
    const s = sheetById(ui.palTab); if (!s) return;
    const st = step(s) * z;
    if (s.tile * z >= 8) {
      c.strokeStyle = '#ffffff30'; c.lineWidth = 1; c.beginPath();
      for (let i = 0; i <= sheetCols(s); i++) { const x = s.ox * z + i * st + 0.5; c.moveTo(x, 0); c.lineTo(x, c.canvas.height); }
      for (let r = 0; r <= sheetRows(s); r++) { const y = s.oy * z + r * st + 0.5; c.moveTo(0, y); c.lineTo(c.canvas.width, y); }
      c.stroke();
    }
    const p = ui.paletteSel;
    if (p) {
      const c0 = Math.min(p.c0, p.c1), c1 = Math.max(p.c0, p.c1), r0 = Math.min(p.r0, p.r1), r1 = Math.max(p.r0, p.r1);
      c.strokeStyle = '#ffcf4a'; c.lineWidth = 2; c.strokeRect(s.ox * z + c0 * st, s.oy * z + r0 * st, (c1 - c0) * st + s.tile * z, (r1 - r0) * st + s.tile * z);
    }
  },
});
const palCell = (p) => { const s = sheetById(ui.palTab); return { c: clamp(Math.floor((p.px - s.ox) / step(s)), 0, sheetCols(s) - 1), r: clamp(Math.floor((p.py - s.oy) / step(s)), 0, sheetRows(s) - 1) }; };
let prevPalSel = null;
palView.onDown = (p) => { prevPalSel = ui.paletteSel; const c = palCell(p); ui.paletteSel = { c0: c.c, r0: c.r, c1: c.c, r1: c.r }; palView.draw(); };
palView.onMove = (p) => { const c = palCell(p); ui.paletteSel.c1 = c.c; ui.paletteSel.r1 = c.r; palView.draw(); };
palView.onCancel = () => { ui.paletteSel = prevPalSel; palView.draw(); };
palView.onUp = () => {
  const p = ui.paletteSel, s = sheetById(ui.palTab);
  const c0 = Math.min(p.c0, p.c1), c1 = Math.max(p.c0, p.c1), r0 = Math.min(p.r0, p.r1), r1 = Math.max(p.r0, p.r1), cells = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(`${s.id}:${c}:${r}`);
  ui.stamp = { w: c1 - c0 + 1, h: r1 - r0 + 1, cells };
  if (ui.mode !== 'map') setMode('map');
  if (ui.layer === 'logic') setLayer('ground');
  if (!['brush', 'rect', 'fill'].includes(ui.tool)) setTool('brush');
  status(`Stamp ${ui.stamp.w}×${ui.stamp.h} on ${ui.layer}`);
};
function renderPalTabs() {
  if (ui.palTab !== 'logic' && !sheetById(ui.palTab)) ui.palTab = project.sheets[0]?.id || 'logic';
  $('#palTabs').innerHTML = project.sheets.map((s) => `<button data-tab="${s.id}" class="${ui.palTab === s.id ? 'on' : ''}" title="${esc(s.name)}">${esc(s.name)}</button>`).join('')
    + `<button data-tab="logic" class="${ui.palTab === 'logic' ? 'on' : ''}" title="Logic: what the game reads">Ⓡ Logic</button><button data-tab="add" title="Add a tileset or sprite sheet">＋ Sheet</button>`;
}
function renderPalette() {
  const logic = ui.palTab === 'logic';
  $('#palWrap').hidden = logic; $('#logicList').hidden = !logic; $('.pal-tools').style.visibility = logic ? 'hidden' : '';
  $('#palTitle').textContent = logic ? 'Logic tiles' : sheetById(ui.palTab)?.name || 'Tiles';
  if (logic) {
    $('#logicList').innerHTML = LOGIC.map((l) => `<button data-code="${esc(l.code)}" class="${ui.logicCode === l.code && ui.layer === 'logic' ? 'on' : ''}"><span class="swatch" style="background:${l.color}">${esc(l.code)}</span>${l.name}</button>`).join('')
      + `<p class="hint">Logic decides walking, wild encounters, and where 3D trees and tall grass stand. Tip: tag sheet tiles in Database → Tilesets so painting them sets Logic too.</p>`
      + (project.sheets.length ? '' : `<p class="hint">No sheets yet. Tap <b>＋ Sheet</b> below to add a tileset PNG.</p>`);
    return;
  }
  palView.setImage(sheetImg.get(ui.palTab) || null);
}
$('#palTabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-tab]'); if (!b) return;
  if (b.dataset.tab === 'add') { $('#sheetFile').click(); return; }
  if (b.dataset.tab !== ui.palTab) ui.paletteSel = null;
  ui.palTab = b.dataset.tab;
  renderPalTabs(); renderPalette();
  if (ui.palTab === 'logic') setLayer('logic');
});
$('#logicList').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-code]'); if (!b) return;
  ui.logicCode = b.dataset.code; if (ui.mode !== 'map') setMode('map'); setLayer('logic');
  if (!['brush', 'rect', 'fill'].includes(ui.tool)) setTool('brush');
  renderPalette();
});
$$('[data-pz]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.pz === 'fit') palView.fit(); else palView.setZoom(+b.dataset.pz); }));
$('#sheetFile').addEventListener('change', (ev) => { if (ev.target.files.length) addSheetFiles([...ev.target.files]); ev.target.value = ''; });

// ── Map list ──
function renderMapList() {
  $('#mapList').innerHTML = project.maps.map((m) => `<li data-map="${m.id}" class="${m.id === project.current ? 'on' : ''}"><span>${esc(m.name)}</span><small>${m.w}×${m.h}</small></li>`).join('');
}
let lastMapTap = { t: 0, id: null };
$('#mapList').addEventListener('click', (ev) => {
  const li = ev.target.closest('[data-map]'); if (!li) return;
  const now = performance.now();
  if (now - lastMapTap.t < 380 && lastMapTap.id === li.dataset.map) { mapPropsDialog(); return; }
  lastMapTap = { t: now, id: li.dataset.map };
  project.current = li.dataset.map; ui.selected = null; ui.cursor = null; renderMapList(); layout(); dirty();
});
async function mapPropsDialog(m = map(), isNew = false) {
  const tables = Object.keys(db().encounters);
  let vals = null;
  const ok = await modal(`<h3>${isNew ? 'New map' : 'Map properties'}</h3>
    <div class="form">
      <label>Name</label><input type="text" name="name" value="${esc(m.name)}">
      <label>Width × height</label><div class="row"><input type="number" name="w" min="5" max="256" value="${m.w}"> × <input type="number" name="h" min="5" max="256" value="${m.h}"></div>
      <label>Wild table</label><select name="enc">${tables.map((k) => `<option ${k === m.encounterTable ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
      <label>Encounter %</label><div class="row"><input type="number" name="rate" min="0" max="100" value="${Math.round(m.encounterRate * 100)}"> per step in tall grass</div>
      <label>3D on art</label><label class="row" style="color:inherit"><input type="checkbox" name="show3d" ${m.hide3d ? '' : 'checked'}> Show 3D trees and tall grass on painted tiles</label>
    </div>
    <p class="hint">Resizing keeps the top-left corner. Wild tables are edited in Database → Encounters.</p>`, [['Cancel', false], ['OK', true, 'primary']], {
    build: (el) => {
      const read = () => { const f = (n) => el.querySelector(`[name=${n}]`); vals = { name: f('name').value, w: +f('w').value, h: +f('h').value, enc: f('enc').value, rate: +f('rate').value, show3d: f('show3d').checked }; };
      read(); el.addEventListener('input', read); el.addEventListener('change', read);
    },
  });
  if (!ok || !vals) return false;
  if (!isNew) pushUndo();
  m.name = vals.name.trim() || m.name; m.encounterTable = vals.enc; m.encounterRate = clamp(vals.rate, 0, 100) / 100; m.hide3d = !vals.show3d;
  const w = clamp(vals.w || m.w, 5, 256), h = clamp(vals.h || m.h, 5, 256);
  if (w !== m.w || h !== m.h) resizeMap(m, w, h);
  renderMapList(); layout(); dirty(); return true;
}

// ── Event editor dialog ──
function dirButtons(cur) {
  const b = (d, l) => `<button type="button" data-dir="${d}" class="${cur === d ? 'on' : ''}">${l}</button>`;
  return `<div class="dirs"><span></span>${b('up', '▲')}<span></span>${b('left', '◀')}<span></span>${b('right', '▶')}<span></span>${b('down', '▼')}<span></span></div>`;
}
const charPreviewHtml = (id) => `<canvas class="preview" data-charprev="${esc(id || '')}"></canvas>`;
function paintCharPreviews(root) {
  root.querySelectorAll('[data-charprev]').forEach((c) => {
    const { canvas, fw, fh } = charCanvas(charById(c.dataset.charprev)), k = Math.max(1, Math.floor(96 / Math.max(fw, fh)));
    c.width = fw * k; c.height = fh * k; const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    g.drawImage(canvas, 0, 0, fw, fh, 0, 0, fw * k, fh * k);
  });
}
async function pickCharacter(current) {
  let chosen = current;
  const html = `<h3>Choose a character</h3><div class="row" style="gap:10px">${project.characters.map((c) => `<button type="button" data-ch="${c.id}" class="${c.id === current ? 'on' : ''}" style="flex-direction:column;padding:6px">${charPreviewHtml(c.id)}<small>${esc(c.name)}</small></button>`).join('')}
    <button type="button" data-ch="__new" style="flex-direction:column;min-width:90px;min-height:110px">＋<small>New</small></button></div>
    <p class="hint">Edit looks and sheet sprites in Database → Characters.</p>`;
  const r = await modal(html, [['Cancel', null], ['OK', 'ok', 'primary']], {
    build: (el, close) => {
      paintCharPreviews(el);
      el.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-ch]'); if (!b) return;
        if (b.dataset.ch === '__new') { chosen = newCharacter('Character ' + (project.characters.length + 1)).id; dirty(); close('ok'); return; }
        chosen = b.dataset.ch; el.querySelectorAll('[data-ch]').forEach((x) => x.classList.toggle('on', x === b));
      });
    },
  });
  return r === 'ok' ? chosen : null;
}
async function editEvent(e, x, y) {
  const m = map(), isNew = !e;
  let w = isNew ? { uid: uid(), type: 'npc', x, y, ...defaultsFor('npc') } : clone(e);
  const species = Object.entries(db().creatures);
  const body = () => {
    const t = w.type;
    const image = (t === 'npc' || t === 'trainer')
      ? `<div class="imgbox" data-act-local="pick-char" title="Tap to change">${charPreviewHtml(w.char)}</div><small>${esc(charById(w.char)?.name || '')} · tap to change</small>${dirButtons(w.dir)}`
      : (t === 'start' || t === 'heal') ? `<div class="imgbox" style="font-size:48px">${t === 'start' ? '★' : '✚'}</div>${dirButtons(w.dir)}`
      : t === 'sign' ? '<div class="imgbox" style="font-size:48px">🪧</div>'
      : `<div class="imgbox" style="background:${esc(w.wall)}"><div style="width:110px;height:50px;background:${esc(w.roof)};border:2px solid #1d1a33"></div></div>`;
    let f = '';
    if (t === 'npc') f = `<label>ID</label><input type="text" data-k="id" value="${esc(w.id)}">
      <label class="full">Dialogue (one line per text box)</label><textarea class="full" data-k="text" rows="5">${esc(w.text)}</textarea>`;
    if (t === 'trainer') f = `<label>ID</label><input type="text" data-k="id" value="${esc(w.id)}">
      <label>Name</label><input type="text" data-k="name" value="${esc(w.name)}">
      <label>Sight</label><div class="row"><input type="number" min="0" max="12" data-k="sight" value="${w.sight}"> tiles</div>
      <label class="full">Before battle</label><textarea class="full" data-k="before">${esc(w.before)}</textarea>
      <label class="full">After losing</label><textarea class="full" data-k="after">${esc(w.after)}</textarea>
      <div class="full"><h4>Party</h4>${w.party.map(([sp, lv], i) => `<div class="party-row"><select data-party="${i}" data-pf="0">${species.map(([k, c]) => `<option value="${esc(k)}" ${k === sp ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <span>Lv</span><input type="number" min="1" max="100" data-party="${i}" data-pf="1" value="${lv}"><button type="button" data-act-local="party-del" data-i="${i}">✕</button></div>`).join('')}
        ${w.party.length < 6 ? '<button type="button" data-act-local="party-add">＋ Add creature</button>' : ''}</div>`;
    if (t === 'sign') f = `<label class="full">Sign text</label><textarea class="full" data-k="text" rows="4">${esc(w.text)}</textarea>`;
    if (t === 'building') f = `<label>ID</label><input type="text" data-k="id" value="${esc(w.id)}">
      <label>Label</label><input type="text" data-k="label" value="${esc(w.label)}">
      <label>Size</label><div class="row"><input type="number" min="1" max="20" data-k="w" value="${w.w}"> wide × <input type="number" min="1" max="20" data-k="d" value="${w.d}"> deep</div>
      <label>Height</label><input type="number" min="0.5" max="8" step="0.1" data-k="h" value="${w.h}">
      <label>Door</label><div class="row"><input type="number" min="0" max="${w.w - 1}" data-k="doorX" value="${w.doorX}"> tiles from left (front row)</div>
      <label>Colours</label><div class="colors"><label>wall<input type="color" data-k="wall" value="${w.wall}"></label><label>roof<input type="color" data-k="roof" value="${w.roof}"></label></div>
      <label>Care sign</label><input type="checkbox" data-k="care" ${w.care ? 'checked' : ''}>
      <p class="full hint">Special IDs: <b>center</b> heals, <b>home</b> rests, <b>lab</b> shows a note.</p>`;
    if (t === 'start') f = '<p class="full hint">Where a new game and every playtest begins.</p>';
    if (t === 'heal') f = '<p class="full hint">Where you wake up after losing a battle.</p>';
    return `<h3>${isNew ? 'New event' : 'Edit event'} · ${w.x}, ${w.y}</h3>
      <div class="ev-grid"><div class="ev-image">${image}</div>
      <div class="form"><label>Type</label><select data-k="type">${EVENT_TYPES.map((o) => `<option value="${o.type}" ${o.type === t ? 'selected' : ''}>${o.name}</option>`).join('')}</select>${f}</div></div>`;
  };
  const result = await modal(body(), isNew ? [['Cancel', null], ['OK', 'ok', 'primary']] : [['Delete', 'delete', 'danger'], ['Cancel', null], ['OK', 'ok', 'primary']], {
    wide: true,
    build: (el) => {
      const rerender = () => { el.innerHTML = body(); paintCharPreviews(el); };
      paintCharPreviews(el);
      el.addEventListener('input', (ev) => {
        const t = ev.target;
        if (t.dataset.party !== undefined) { w.party[+t.dataset.party][+t.dataset.pf] = t.dataset.pf === '1' ? clamp(+t.value || 1, 1, 100) : t.value; return; }
        const k = t.dataset.k; if (!k || k === 'type') return;
        w[k] = t.type === 'checkbox' ? t.checked : ['sight', 'w', 'd', 'h', 'doorX'].includes(k) ? +t.value : t.value;
        if (w.type === 'building') { w.w = clamp(w.w || 1, 1, m.w - w.x); w.d = clamp(w.d || 1, 1, m.h - w.y); w.doorX = clamp(w.doorX, 0, w.w - 1); }
      });
      el.addEventListener('change', (ev) => {
        const t = ev.target;
        if (t.dataset.k === 'type') { w = { uid: w.uid, x: w.x, y: w.y, type: t.value, ...defaultsFor(t.value) }; rerender(); }
        else if (['w', 'wall', 'roof'].includes(t.dataset.k)) rerender();
      });
      el.addEventListener('click', async (ev) => {
        const d = ev.target.closest('[data-dir]'); if (d) { w.dir = d.dataset.dir; rerender(); return; }
        const a = ev.target.closest('[data-act-local]'); if (!a) return;
        const act = a.dataset.actLocal;
        if (act === 'pick-char') { const c = await pickCharacter(w.char); if (c) { w.char = c; rerender(); } }
        if (act === 'party-add') { w.party.push([species[0][0], 3]); rerender(); }
        if (act === 'party-del') { w.party.splice(+a.dataset.i, 1); rerender(); }
      });
    },
  });
  if (!result) return;
  pushUndo();
  if (result === 'delete') { m.entities = m.entities.filter((o) => o.uid !== w.uid); ui.selected = null; }
  else {
    if (w.type === 'start' || w.type === 'heal') m.entities = m.entities.filter((o) => o.type !== w.type || o.uid === w.uid);
    const i = m.entities.findIndex((o) => o.uid === w.uid);
    if (i >= 0) m.entities[i] = w; else m.entities.push(w);
    ui.selected = w.uid;
  }
  dirty(); updateEventButtons(); draw();
}

// ── Validation + export ──
function validate(m) {
  const out = [], ids = new Set(), C = db().creatures;
  if (!m.entities.find((e) => e.type === 'start')) out.push('Place a Player start event (★).');
  if (!m.entities.find((e) => e.type === 'heal')) out.push('No Heal spot: losing a battle sends you to the start.');
  const solidAt = (x, y) => SOLID.has(m.logic[y * m.w + x]) || m.entities.some((b) => b.type === 'building' && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.d);
  for (const e of m.entities) {
    if (e.id) { if (ids.has(e.id)) out.push(`Two events share the ID "${e.id}".`); ids.add(e.id); }
    if (['start', 'heal', 'npc', 'trainer'].includes(e.type) && solidAt(e.x, e.y)) out.push(`${e.id || e.type} is on a solid tile (${e.x}, ${e.y}).`);
    if (e.type === 'trainer') { if (!e.party.length) out.push(`Trainer ${e.name} has no creatures.`); for (const [sp] of e.party) if (!C[sp]) out.push(`Trainer ${e.name} has an unknown creature "${sp}".`); }
    if (e.type === 'building' && e.y + e.d >= m.h) out.push(`Building ${e.id}'s door is on the bottom edge.`);
  }
  if (!db().encounters[m.encounterTable]) out.push('Pick a wild encounter table (map properties ⚙).');
  for (const [id, c] of Object.entries(C)) if (!c.learnset.some(([lv]) => lv <= 1)) out.push(`${c.name} (${id}) has no level-1 move.`);
  for (const id of db().starters) if (!C[id]) out.push(`Starter "${id}" doesn't exist.`);
  return out;
}
function toGameMap(m, playtest = false) {
  const logic = [...m.logic], signs = {}, buildings = [], npcs = [], trainers = [];
  const look = (id) => ({ ...(charById(id)?.look || PLAYER_LOOKS[0]) });
  const sprite = (id) => { const sp = charById(id)?.sprite; return playtest && sp ? { sprite: { ...sp } } : {}; };
  const lines = (t) => String(t || '').split('\n').map((s) => s.trim()).filter(Boolean);
  for (const e of m.entities) {
    if (e.type === 'sign') { signs[`${e.x},${e.y}`] = lines(e.text).join(' '); logic[e.y * m.w + e.x] = 's'; }
    if (e.type === 'building') buildings.push({ id: e.id, x: e.x, y: e.y, w: e.w, d: e.d, h: e.h, wall: e.wall, roof: e.roof, door: [e.x + e.doorX, e.y + e.d - 1], label: e.label, ...(e.care ? { sign: 'care' } : {}) });
    if (e.type === 'npc') npcs.push({ id: e.id, x: e.x, y: e.y, dir: e.dir, look: look(e.char), ...sprite(e.char), text: lines(e.text) });
    if (e.type === 'trainer') trainers.push({ id: e.id, x: e.x, y: e.y, dir: e.dir, sight: e.sight, name: e.name, look: look(e.char), ...sprite(e.char), before: lines(e.before).join(' '), after: lines(e.after).join(' '), party: e.party.filter(([sp]) => db().creatures[sp]) });
  }
  const st = m.entities.find((e) => e.type === 'start'), hl = m.entities.find((e) => e.type === 'heal');
  const start = st ? { x: st.x, y: st.y, dir: st.dir } : { x: Math.floor(m.w / 2), y: Math.floor(m.h / 2), dir: 'down' };
  const tiles = []; for (let y = 0; y < m.h; y++) tiles.push(logic.slice(y * m.w, (y + 1) * m.w).join(''));
  const out = { name: m.name, encounterTable: m.encounterTable, encounterRate: m.encounterRate, tiles, buildings, signs, npcs, trainers, start, healSpot: hl ? { x: hl.x, y: hl.y, dir: hl.dir } : { ...start } };
  if (playtest && ART_LAYERS.some((l) => m.layers[l.id].some(Boolean))) out.art = { hide3d: !!m.hide3d, layers: clone(m.layers) };
  return out;
}
function mapJs(gm) {
  const J = (v) => JSON.stringify(v), objs = (arr) => (arr.length ? '\n' + arr.map((o) => '    ' + J(o) + ',').join('\n') + '\n  ' : '');
  return `// ─────────────────────────────────────────────────────────────
// Map data. One character per tile:
//   T tree   . grass   , path   g tall grass (wild encounters)
//   ~ water  f flowers  s sign
//   # invisible wall (solid, drawn as grass)
// Buildings, NPCs and trainers are listed separately below.
//
// Made in the map editor (editor/index.html)? Its Export button writes a
// whole replacement for this file. Its Playtest button opens the game with
// ?testmap, which loads the editor's map instead of this one.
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
function download(name, text, type = 'text/javascript') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function warnIssues(m) {
  const issues = validate(m); if (!issues.length) return true;
  return modal(`<h3>Heads up</h3><ul class="warn">${issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`, [['Fix first', false], ['Continue anyway', true, 'primary']]);
}

// ── Import the game's current map ──
async function importGameMap() {
  const g = (await import('../js/world/map.js?' + Date.now())).MAP, h = g.tiles.length, w = g.tiles[0].length;
  const m = newMap(g.name, w, h);
  m.encounterTable = g.encounterTable; m.encounterRate = g.encounterRate;
  m.logic = g.tiles.join('').split('').map((c) => (c === 's' ? '.' : c));
  const charFor = (look, name) => { const k = JSON.stringify(look); return (project.characters.find((c) => !c.sprite && JSON.stringify(c.look) === k) || newCharacter(name, { ...look })).id; };
  for (const b of g.buildings) m.entities.push({ uid: uid(), type: 'building', id: b.id, x: b.x, y: b.y, w: b.w, d: b.d, h: b.h, wall: b.wall, roof: b.roof, doorX: b.door[0] - b.x, label: b.label || '', care: b.sign === 'care' });
  for (const [k, text] of Object.entries(g.signs || {})) { const [x, y] = k.split(',').map(Number); m.entities.push({ uid: uid(), type: 'sign', x, y, text }); }
  for (const n of g.npcs || []) m.entities.push({ uid: uid(), type: 'npc', id: n.id, x: n.x, y: n.y, dir: n.dir, char: charFor(n.look, n.id), text: [].concat(n.text).join('\n') });
  for (const t of g.trainers || []) m.entities.push({ uid: uid(), type: 'trainer', id: t.id, name: t.name, x: t.x, y: t.y, dir: t.dir, sight: t.sight, char: charFor(t.look, t.name), before: t.before, after: t.after, party: t.party.map((p) => [...p]) });
  m.entities.push({ uid: uid(), type: 'start', ...g.start });
  if (g.healSpot) m.entities.push({ uid: uid(), type: 'heal', ...g.healSpot });
  project.maps.push(m); project.current = m.id;
  return m;
}

// ── Actions ──
async function loadProject(p) {
  project = upgrade(p); sheetImg.clear(); lookCache.clear(); undoStack = []; redoStack = [];
  ui.selected = null; ui.stamp = null; ui.paletteSel = null; ui.cursor = null;
  await Promise.all(p.sheets.map((s) => prepareSheet(s).catch(() => status(`Couldn't load sheet ${s.name}`))));
  renderPalTabs(); renderPalette(); renderMapList(); layout(); draw();
}
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
  const m = map(), e = sel();
  switch (b.dataset.act) {
    case 'new-project':
      if (await modal('<p>Start a new, empty project? Save the current one first if you want to keep it.</p>', [['Cancel', false], ['New project', true, 'danger']])) {
        const p = { version: 2, sheets: [], characters: [], maps: [], db: freshDb() }; project = p;
        const nm = newMap('Map 1'); p.maps.push(nm); p.current = nm.id;
        await loadProject(p); dirty();
      }
      break;
    case 'open': $('#openFile').click(); break;
    case 'save': {
      const withImages = await modal(`<h3>Save project</h3><p>Include the sheet images in the file? Without them the file is small, but you'll need to add the same sheets again after opening it.</p>
        <p class="hint">If these are placeholder rips of someone else's art, keep this file out of your public repo.</p>`, [['Cancel', null], ['Without images', false], ['With images', true, 'primary']]);
      if (withImages === null) break;
      const out = withImages ? project : { ...project, sheets: project.sheets.map((s) => ({ ...s, src: '' })) };
      download(`${(project.maps[0]?.name || 'project').replace(/\W+/g, '-').toLowerCase()}.pals.json`, JSON.stringify(out), 'application/json');
      break;
    }
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'zoom-in': setZoom(ui.zoom + 1); break;
    case 'zoom-out': setZoom(ui.zoom - 1); break;
    case 'grid': ui.grid = !ui.grid; b.classList.toggle('on', ui.grid); draw(); break;
    case 'pal-pan': palView.panMode = !palView.panMode; b.classList.toggle('on', palView.panMode); $('#palWrap').classList.toggle('panning', palView.panMode); break;
    case 'database': openDatabase(app); break;
    case 'export': {
      const what = await modal(`<h3>Export game files</h3>
        <p>Each button downloads files. Replace the files with the same names in the repo, then commit (or send them to me).</p>
        <div class="row" style="flex-direction:column;align-items:stretch">
          <button data-x="map">🗺 map.js: this map (Logic + events) → js/world/</button>
          <button data-x="data">📚 creatures.js, moves.js, types.js: the Database → js/data/</button>
        </div>
        <p class="hint">Painted art and sheet sprites only show in playtests for now, because the sheets aren't in the repo.</p>`, [['Close', null]], {
        build: (el, close) => el.addEventListener('click', (ev2) => { const x = ev2.target.closest('[data-x]'); if (x) close(x.dataset.x); }),
      });
      if (what === 'map' && await warnIssues(m)) { download('map.js', mapJs(toGameMap(m))); status('Downloaded map.js → replace js/world/map.js'); }
      if (what === 'data') { exportDataFiles(app); status('Downloaded creatures.js, moves.js, types.js → replace the files in js/data/'); }
      break;
    }
    case 'playtest':
      if (!(await warnIssues(m))) break;
      clearTimeout(saveTimer);
      await dbPut(project); await dbPut(toGameMap(m, true), 'testmap'); await dbPut(clone(project.db), 'testdb');
      window.open('../index.html?testmap', 'pocket-pals-playtest');
      status('Playtest opened. Press ▶ again after changes to reload it.');
      break;
    case 'add-map': { const nm = newMap('New Area', m.w, m.h); if (await mapPropsDialog(nm, true)) { project.maps.push(nm); project.current = nm.id; renderMapList(); layout(); dirty(); } break; }
    case 'map-props': mapPropsDialog(); break;
    case 'dup-map': { const c = clone(m); c.id = uid(); c.name += ' copy'; c.entities.forEach((x) => { x.uid = uid(); }); project.maps.push(c); project.current = c.id; renderMapList(); layout(); dirty(); break; }
    case 'del-map':
      if (project.maps.length < 2) { status("Can't delete the only map."); break; }
      if (await modal(`<p>Delete the map <b>${esc(m.name)}</b>? This can't be undone.</p>`, [['Cancel', false], ['Delete', true, 'danger']])) {
        project.maps = project.maps.filter((x) => x !== m); project.current = project.maps[0].id; undoStack = undoStack.filter((s) => s.mapId !== m.id); renderMapList(); layout(); dirty();
      }
      break;
    case 'import-game': await importGameMap(); renderMapList(); layout(); dirty(); status("Imported the game's map as a new map."); break;
    case 'ev-new': if (ui.cursor) editEvent(eventAt(m, ui.cursor.x, ui.cursor.y), ui.cursor.x, ui.cursor.y); break;
    case 'ev-edit': if (e) editEvent(e); else if (ui.cursor) editEvent(null, ui.cursor.x, ui.cursor.y); break;
    case 'ev-copy': if (e) { ui.clipboard = clone(e); updateEventButtons(); status('Event copied. Tap a tile, then Paste.'); } break;
    case 'ev-paste': if (ui.clipboard && ui.cursor) {
      pushUndo(); const n = { ...clone(ui.clipboard), uid: uid(), x: ui.cursor.x, y: ui.cursor.y };
      if (n.id) n.id = n.id.replace(/_copy\d*$/, '') + '_copy' + Math.floor(Math.random() * 100);
      if (n.type === 'start' || n.type === 'heal') m.entities = m.entities.filter((o) => o.type !== n.type);
      m.entities.push(n); ui.selected = n.uid; dirty(); updateEventButtons(); draw();
    } break;
    case 'ev-delete': if (e) { pushUndo(); m.entities = m.entities.filter((x) => x !== e); ui.selected = null; dirty(); updateEventButtons(); draw(); } break;
  }
});
$('#openFile').addEventListener('change', async (ev) => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  try {
    const p = JSON.parse(await f.text()); if (!p.maps?.length) throw new Error('not a project');
    await loadProject(p); dirty();
    const missing = p.sheets.filter((s) => !s.src).length;
    status(missing ? `Opened. ${missing} sheet(s) were saved without images: add them again.` : 'Project opened.');
  } catch { modal("<p>That file isn't a Pocket Pals project.</p>"); }
});

// ── Keyboard (RPG Maker-ish shortcuts) ──
addEventListener('keydown', (ev) => {
  if (ev.target.closest?.('input, textarea, select') || document.querySelector('.modal')) return;
  const k = ev.key.toLowerCase(), mod = ev.ctrlKey || ev.metaKey;
  if (mod && k === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { ev.preventDefault(); redo(); return; }
  if (mod && k === 'r') { ev.preventDefault(); $('[data-act="playtest"]').click(); return; }
  if (mod && k === 'c' && ui.mode === 'event') { $('[data-act="ev-copy"]').click(); return; }
  if (mod && k === 'v' && ui.mode === 'event') { $('[data-act="ev-paste"]').click(); return; }
  if (ev.key === 'F5') { ev.preventDefault(); setMode('map'); return; }
  if (ev.key === 'F6') { ev.preventDefault(); setMode('event'); return; }
  if (ev.key === 'F9') { ev.preventDefault(); openDatabase(app); return; }
  if (mod) return;
  if (k === ' ') { spaceDown = true; ev.preventDefault(); return; }
  const tools = { b: 'brush', r: 'rect', f: 'fill', e: 'erase', i: 'pick' };
  if (tools[k]) { setMode('map'); setTool(tools[k]); }
  if (['1', '2', '3', '4'].includes(k)) { setMode('map'); setLayer(['ground', 'detail', 'overhead', 'logic'][+k - 1]); }
  if (k === 'g') $('[data-act="grid"]').click();
  if (k === '+' || k === '=') setZoom(ui.zoom + 1);
  if (k === '-') setZoom(ui.zoom - 1);
  if ((k === 'delete' || k === 'backspace') && sel()) { ev.preventDefault(); $('[data-act="ev-delete"]').click(); }
  if (k === 'enter' && ui.mode === 'event') $('[data-act="ev-edit"]').click();
  if (k === 'escape') { ui.selected = null; updateEventButtons(); draw(); }
});
addEventListener('keyup', (ev) => { if (ev.key === ' ') spaceDown = false; });

function status(t) { $('#status').textContent = t; }

// ── Boot ──
(async () => {
  document.title += ` (build ${BUILD})`;
  setMode('map'); setTool('brush');
  const saved = await dbGet().catch(() => null);
  if (saved?.maps?.length) { await loadProject(saved); status(`Welcome back (build ${BUILD}). Your project autosaves in this browser.`); }
  else {
    project = upgrade({ version: 2, sheets: [], characters: [], maps: [], current: null });
    await importGameMap(); await loadProject(project); dirty();
    status("Loaded the game's current map. Tap ＋ Sheet (left) to add a tileset.");
  }
  setLayer(project.sheets.length ? 'ground' : 'logic');
})();
