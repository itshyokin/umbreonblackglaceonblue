// ─────────────────────────────────────────────────────────────
// The Database window (like RPG Maker's F9): creatures, moves, types,
// encounters, starters, characters and tilesets. Edits apply right away and
// autosave; ▶ Playtest sends them to the game, Export writes the data files.
// ─────────────────────────────────────────────────────────────
import { drawCreature, DIRS } from '../js/sprites.js';
import { $, esc, clamp, clone, modal, SheetView, snapRect } from './util.js';

const STATS = [['hp', 'HP'], ['atk', 'Attack'], ['def', 'Defense'], ['spa', 'Sp. Atk'], ['spd', 'Sp. Def'], ['spe', 'Speed']];
const SHAPES = ['round', 'dog', 'bug', 'bird', 'rock'];
const EARS = ['none', 'pointy', 'round', 'leaf', 'fin', 'antenna', 'tuft'];
const TAILS = ['none', 'flame', 'leaf', 'fin', 'bolt'];
const CATEGORIES = ['physical', 'special', 'status'];
const MULTS = [[0, '0×'], [0.5, '½×'], [1, '1×'], [2, '2×']];
const TABS = [['creatures', '🐾 Creatures'], ['moves', '💥 Moves'], ['types', '🔥 Types'], ['encounters', '🌿 Encounters'], ['system', '⭐ Starters'], ['characters', '👤 Characters'], ['tilesets', '🧱 Tilesets']];

const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
const chip = (t, types) => `<span class="chip" style="background:${esc(types[t]?.color || '#888')}">${esc(types[t]?.name || t)}</span>`;
function renameKey(obj, from, to) { const out = {}; for (const [k, v] of Object.entries(obj)) out[k === from ? to : k] = v; return out; }
const validId = (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
function uniqueId(obj, base) { let i = 1, id = base; while (obj[id]) id = base + ++i; return id; }

export function openDatabase(app) {
  const P = app.project, D = P.db;
  const st = { tab: 'creatures', sel: {}, spTarget: 'ref', tagBrush: 'T', pickingKey: false };
  let root, sheetView = null;

  // ── Per-tab definitions ──
  const tabs = {
    creatures: {
      items: () => Object.entries(D.creatures).map(([k, c]) => [k, c.name, c.types.map((t) => D.types[t]?.name || t).join('/')]),
      add: () => { const id = uniqueId(D.creatures, 'creature'); D.creatures[id] = { name: 'New Creature', types: [Object.keys(D.types)[0]], base: { hp: 45, atk: 45, def: 45, spa: 45, spd: 45, spe: 45 }, catchRate: 120, baseExp: 60, learnset: [[1, Object.keys(D.moves)[0]]], sprite: { shape: 'round', body: '#9ad0f5', belly: '#e8f6ff', ears: 'round', tail: 'none', accent: '#3a7ab8' } }; return id; },
      copy: (k) => { const id = uniqueId(D.creatures, k + '_copy'); D.creatures[id] = clone(D.creatures[k]); D.creatures[id].name += ' copy'; return id; },
      remove: async (k) => {
        const uses = trainerUses(k);
        if (!(await modal(`<p>Delete <b>${esc(D.creatures[k].name)}</b>? It's also removed from encounter tables, starters${uses ? ` and ${uses} trainer part${uses > 1 ? 'ies' : 'y'}` : ''}.</p>`, [['Cancel', false], ['Delete', true, 'danger']]))) return false;
        delete D.creatures[k];
        for (const t of Object.values(D.encounters)) for (let i = t.length - 1; i >= 0; i--) if (t[i][0] === k) t.splice(i, 1);
        D.starters = D.starters.filter((s) => s !== k);
        for (const m of P.maps) for (const e of m.entities) if (e.party) e.party = e.party.filter(([s]) => s !== k);
        return true;
      },
      rename: (from, to) => {
        D.creatures = renameKey(D.creatures, from, to);
        for (const t of Object.values(D.encounters)) for (const r of t) if (r[0] === from) r[0] = to;
        D.starters = D.starters.map((s) => (s === from ? to : s));
        for (const m of P.maps) for (const e of m.entities) if (e.party) for (const r of e.party) if (r[0] === from) r[0] = to;
      },
      form: creatureForm,
    },
    moves: {
      items: () => Object.entries(D.moves).map(([k, m]) => [k, m.name, D.types[m.type]?.name || m.type]),
      add: () => { const id = uniqueId(D.moves, 'move'); D.moves[id] = { name: 'New Move', type: Object.keys(D.types)[0], category: 'physical', power: 40, accuracy: 100, pp: 30 }; return id; },
      copy: (k) => { const id = uniqueId(D.moves, k + '_copy'); D.moves[id] = clone(D.moves[k]); D.moves[id].name += ' copy'; return id; },
      remove: async (k) => {
        const users = Object.values(D.creatures).filter((c) => c.learnset.some(([, m]) => m === k));
        if (!(await modal(`<p>Delete <b>${esc(D.moves[k].name)}</b>?${users.length ? ` It's removed from ${users.length} creature learnset(s).` : ''}</p>`, [['Cancel', false], ['Delete', true, 'danger']]))) return false;
        delete D.moves[k];
        for (const c of Object.values(D.creatures)) c.learnset = c.learnset.filter(([, m]) => m !== k);
        return true;
      },
      rename: (from, to) => { D.moves = renameKey(D.moves, from, to); for (const c of Object.values(D.creatures)) for (const r of c.learnset) if (r[1] === from) r[1] = to; },
      form: moveForm,
    },
    types: {
      items: () => Object.entries(D.types).map(([k, t]) => [k, t.name, '']),
      add: () => { const id = uniqueId(D.types, 'type'); D.types[id] = { name: 'New Type', color: '#888888' }; D.chart[id] = {}; return id; },
      copy: null,
      remove: async (k) => {
        const used = Object.values(D.creatures).some((c) => c.types.includes(k)) || Object.values(D.moves).some((m) => m.type === k);
        if (used) { await modal('<p>Some creatures or moves still use this type. Change them first.</p>'); return false; }
        if (Object.keys(D.types).length < 2) return false;
        delete D.types[k]; delete D.chart[k]; for (const r of Object.values(D.chart)) delete r[k];
        return true;
      },
      rename: (from, to) => {
        D.types = renameKey(D.types, from, to); D.chart = renameKey(D.chart, from, to);
        for (const r of Object.values(D.chart)) if (from in r) { r[to] = r[from]; delete r[from]; }
        for (const c of Object.values(D.creatures)) c.types = c.types.map((t) => (t === from ? to : t));
        for (const m of Object.values(D.moves)) if (m.type === from) m.type = to;
      },
      form: typeForm,
    },
    encounters: {
      items: () => Object.entries(D.encounters).map(([k, t]) => [k, k, `${t.length} kinds`]),
      add: () => { const id = uniqueId(D.encounters, 'route'); D.encounters[id] = [[Object.keys(D.creatures)[0], 2, 4, 100]]; return id; },
      copy: (k) => { const id = uniqueId(D.encounters, k + '_copy'); D.encounters[id] = clone(D.encounters[k]); return id; },
      remove: async (k) => { if (!(await modal(`<p>Delete the table <b>${esc(k)}</b>? Maps using it will need another.</p>`, [['Cancel', false], ['Delete', true, 'danger']]))) return false; delete D.encounters[k]; return true; },
      rename: (from, to) => { D.encounters = renameKey(D.encounters, from, to); for (const m of P.maps) if (m.encounterTable === from) m.encounterTable = to; },
      form: encounterForm,
    },
    system: { items: () => [['starters', 'Starters', `${D.starters.length}`]], form: systemForm },
    characters: {
      items: () => P.characters.map((c) => [c.id, c.name, c.sprite ? 'sheet' : 'colours']),
      add: () => app.newCharacter('Character ' + (P.characters.length + 1)).id,
      copy: (k) => { const c = clone(app.charById(k)); c.id = Math.random().toString(36).slice(2, 9); c.name += ' copy'; P.characters.push(c); return c.id; },
      remove: async (k) => {
        const users = P.maps.flatMap((m) => m.entities).filter((e) => e.char === k).length;
        if (users) { await modal(`<p>${users} event(s) still use this character. Give them another one first.</p>`); return false; }
        P.characters = P.characters.filter((c) => c.id !== k); return true;
      },
      form: characterForm,
    },
    tilesets: {
      items: () => P.sheets.map((s) => [s.id, s.name, `${s.tile}px`]),
      add: () => { app.addSheets(); return null; },
      copy: null,
      remove: async (k) => {
        const s = app.sheetById(k);
        if (!(await modal(`<p>Remove <b>${esc(s.name)}</b>? Tiles painted with it are cleared.</p>`, [['Cancel', false], ['Remove', true, 'danger']]))) return false;
        for (const m of P.maps) for (const l of ['ground', 'detail', 'overhead']) m.layers[l] = m.layers[l].map((v) => (v?.startsWith(k + ':') ? null : v));
        P.sheets = P.sheets.filter((x) => x.id !== k); app.sheetImg.delete(k); return true;
      },
      form: tilesetForm,
    },
  };
  const trainerUses = (k) => P.maps.flatMap((m) => m.entities).filter((e) => e.party?.some(([s]) => s === k)).length;
  const cur = () => { const items = tabs[st.tab].items(); if (!items.some(([k]) => k === st.sel[st.tab])) st.sel[st.tab] = items[0]?.[0]; return st.sel[st.tab]; };

  // ── Rendering ──
  function render() {
    const t = tabs[st.tab], key = cur();
    root.innerHTML = `<div class="db">
      <nav class="db-tabs">${TABS.map(([k, l]) => `<button data-dbtab="${k}" class="${k === st.tab ? 'on' : ''}">${l}</button>`).join('')}</nav>
      <div class="db-list"><ul>${t.items().map(([k, label, sub]) => `<li data-key="${esc(k)}" class="${k === key ? 'on' : ''}">${esc(label)}<small>${esc(sub)}</small></li>`).join('')}</ul>
        <div class="list-actions">${t.add ? '<button data-dbact="add">＋ New</button>' : ''}${t.copy ? '<button data-dbact="copy">⧉</button>' : ''}${t.remove ? '<button data-dbact="remove">🗑</button>' : ''}</div></div>
      <div class="db-form" id="dbForm"></div></div>`;
    renderForm();
  }
  function renderForm() {
    const f = $('#dbForm', root), key = cur();
    sheetView = null;
    if (key === undefined) { f.innerHTML = `<p class="hint">Nothing here yet. Tap ＋ New.</p>`; return; }
    f.innerHTML = tabs[st.tab].form(key);
    tabs[st.tab].after?.(f, key);
    afterForm(f, key);
  }
  const refreshList = () => { const ul = root.querySelector('.db-list ul'); const key = cur(); ul.innerHTML = tabs[st.tab].items().map(([k, label, sub]) => `<li data-key="${esc(k)}" class="${k === key ? 'on' : ''}">${esc(label)}<small>${esc(sub)}</small></li>`).join(''); };
  const changed = () => { app.dirty(); };

  // ── Creatures ──
  function creatureForm(k) {
    const c = D.creatures[k], sp = c.sprite, total = STATS.reduce((a, [s]) => a + (+c.base[s] || 0), 0);
    const mode = sp.ref ? 'sheet' : sp.png ? 'png' : 'shape';
    const moves = Object.entries(D.moves);
    return `<div class="form">
      <label>ID</label><div class="row"><input type="text" data-id value="${esc(k)}"><small class="hint">used in code; letters, numbers, _</small></div>
      <label>Name</label><input type="text" data-f="name" value="${esc(c.name)}">
      <label>Types</label><div class="row"><select data-type="0">${Object.entries(D.types).map(([t, v]) => opt(t, v.name, c.types[0])).join('')}</select>
        <select data-type="1">${opt('', '—', c.types[1] || '')}${Object.entries(D.types).map(([t, v]) => opt(t, v.name, c.types[1])).join('')}</select></div>
      <label>Catch rate</label><div class="row"><input type="number" min="1" max="255" data-num="catchRate" value="${c.catchRate}"><small class="hint">1–255, higher = easier</small></div>
      <label>Base Exp</label><div class="row"><input type="number" min="1" max="999" data-num="baseExp" value="${c.baseExp}"><small class="hint">given when defeated</small></div>
    </div>
    <h4>Base stats · total ${total}</h4>
    <div class="stats">${STATS.map(([s, l]) => `<label>${l}</label><input type="number" min="1" max="255" data-stat="${s}" value="${c.base[s]}"><div class="bar" style="width:${clamp(c.base[s] / 1.6, 2, 100)}%"></div>`).join('')}</div>
    <h4>Moves learned</h4>
    ${c.learnset.map(([lv, m], i) => `<div class="list-row"><span>Lv</span><input type="number" min="1" max="100" data-learn="${i}" data-lf="0" value="${lv}">
      <select data-learn="${i}" data-lf="1">${moves.map(([id, mv]) => opt(id, `${mv.name} (${D.types[mv.type]?.name || mv.type}${mv.power ? ' ' + mv.power : ''})`, m)).join('')}</select>
      <button data-dbact="learn-del" data-i="${i}">✕</button></div>`).join('')}
    <button data-dbact="learn-add">＋ Add move</button>
    <h4>Sprite</h4>
    <div class="row">${[['shape', 'Placeholder shape'], ['sheet', 'From a sheet'], ['png', 'PNG file in repo']].map(([m, l]) => `<button data-spmode="${m}" class="${m === mode ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="row" style="margin:10px 0;gap:14px;align-items:flex-end"><div><small class="hint">Front</small><canvas class="preview" id="spFront"></canvas></div><div><small class="hint">Back (your side)</small><canvas class="preview" id="spBack"></canvas></div></div>
    ${mode === 'shape' ? `<div class="form">
      <label>Shape</label><select data-sp="shape">${SHAPES.map((s) => opt(s, s, sp.shape)).join('')}</select>
      <label>Colours</label><div class="colors">${['body', 'belly', 'accent'].map((x) => `<label>${x}<input type="color" data-sp="${x}" value="${sp[x] || '#888888'}"></label>`).join('')}</div>
      <label>Ears</label><select data-sp="ears">${EARS.map((s) => opt(s, s, sp.ears)).join('')}</select>
      <label>Tail</label><select data-sp="tail">${TAILS.map((s) => opt(s, s, sp.tail)).join('')}</select></div>` : ''}
    ${mode === 'sheet' ? sheetPicker(sp[st.spTarget] || sp.ref, `<div class="row"><b>Setting:</b>${[['ref', 'Front'], ['backRef', 'Back']].map(([t, l]) => `<button data-sptarget="${t}" class="${st.spTarget === t ? 'on' : ''}">${l}</button>`).join('')}
        ${sp.backRef ? '<button data-dbact="clear-back">Clear back</button>' : ''}</div>`) +
      '<p class="hint">Drag over the creature on the sheet. Playtests show it; the exported game uses the placeholder shape until the art is in the repo.</p>' : ''}
    ${mode === 'png' ? `<div class="form"><label>Front PNG</label><input type="text" data-sp="png" value="${esc(sp.png || '')}" placeholder="assets/creatures/name.png">
      <label>Back PNG</label><input type="text" data-sp="backPng" value="${esc(sp.backPng || '')}" placeholder="optional"></div>
      <p class="hint">The file has to be in the repo at that path (square, transparent PNG).</p>` : ''}`;
  }
  // Shared region picker for creature and character sprites.
  function sheetPicker(ref, extra = '') {
    const sid = ref?.sheet || P.sheets[0]?.id;
    if (!P.sheets.length) return `<p class="hint">Add a sheet first (Tilesets tab → ＋ New).</p>`;
    const s = app.sheetById(sid);
    return `${extra}<div class="form"><label>Sheet</label><select data-ref="sheet">${P.sheets.map((x) => opt(x.id, x.name, sid)).join('')}</select>
      <label>Snap</label><div class="row"><input type="number" min="1" max="256" data-snap value="${st.snap || s?.tile || 16}"> px grid</div>
      <label>Area</label><div class="row">x <input type="number" data-ref="x" value="${ref?.x ?? 0}"> y <input type="number" data-ref="y" value="${ref?.y ?? 0}"> w <input type="number" data-ref="w" value="${ref?.w ?? 0}"> h <input type="number" data-ref="h" value="${ref?.h ?? 0}"></div></div>
      <div class="row" style="margin:6px 0"><button data-sz="fit">Fit</button><button data-sz="1">1×</button><button data-sz="2">2×</button><span class="hint">Two fingers to pan / pinch.</span></div>
      <div class="sheet-box" id="sheetBox" data-sheet="${esc(sid)}"></div>`;
  }
  function paintCreaturePreviews(f, c) {
    const sp = c.sprite;
    const one = (id, ref, png) => {
      const cv = f.querySelector(id); if (!cv) return;
      const g = cv.getContext('2d'); cv.width = cv.height = 96; g.imageSmoothingEnabled = false; g.clearRect(0, 0, 96, 96);
      const img = ref && app.sheetImg.get(ref.sheet);
      const put = (src, w, h) => { const k = Math.min(96 / w, 96 / h); g.drawImage(src, 0, 0, w, h, (96 - w * k) / 2, (96 - h * k) / 2, w * k, h * k); };
      if (img && ref.w && ref.h) { const t = document.createElement('canvas'); t.width = ref.w; t.height = ref.h; t.getContext('2d').drawImage(img, ref.x, ref.y, ref.w, ref.h, 0, 0, ref.w, ref.h); put(t, ref.w, ref.h); return; }
      if (png) { const i = new Image(); i.onload = () => put(i, i.width, i.height); i.src = '../' + png; return; }
      const d = drawCreature(sp.shape ? sp : { shape: 'round', body: '#cccccc', belly: '#eeeeee', ears: 'none', tail: 'none', accent: '#999999' }); put(d, d.width, d.height);
    };
    one('#spFront', sp.ref, sp.png); one('#spBack', sp.backRef || sp.ref, sp.backPng || sp.png);
  }

  // ── Moves ──
  function moveForm(k) {
    const m = D.moves[k], users = Object.values(D.creatures).filter((c) => c.learnset.some(([, x]) => x === k)).map((c) => c.name);
    const eff = m.effect || { target: 'foe', stat: 'atk', stages: -1 };
    return `<div class="form">
      <label>ID</label><input type="text" data-id value="${esc(k)}">
      <label>Name</label><input type="text" data-f="name" value="${esc(m.name)}">
      <label>Type</label><select data-f="type">${Object.entries(D.types).map(([t, v]) => opt(t, v.name, m.type)).join('')}</select>
      <label>Category</label><select data-f="category">${CATEGORIES.map((c) => opt(c, c, m.category)).join('')}</select>
      ${m.category !== 'status' ? `<label>Power</label><input type="number" min="0" max="250" data-num="power" value="${m.power || 0}">` : ''}
      <label>Accuracy</label><div class="row"><input type="number" min="0" max="100" data-num="accuracy" value="${m.accuracy}"> %</div>
      <label>PP</label><input type="number" min="1" max="64" data-num="pp" value="${m.pp}">
      <label>Priority</label><div class="row"><input type="number" min="-5" max="5" data-num="priority" value="${m.priority || 0}"><small class="hint">above 0 goes first</small></div>
      ${m.category === 'status' ? `<label>Effect</label><div class="row">
        <select data-eff="target">${opt('foe', 'Foe', eff.target)}${opt('self', 'Self', eff.target)}</select>
        <select data-eff="stat">${STATS.filter(([s]) => s !== 'hp').map(([s, l]) => opt(s, l, eff.stat)).join('')}</select>
        <input type="number" min="-6" max="6" data-eff="stages" value="${eff.stages}"> stages</div>` : ''}
    </div><p class="hint">Learned by: ${users.length ? esc(users.join(', ')) : 'nobody yet'}.</p>`;
  }

  // ── Types ──
  function typeForm(k) {
    const t = D.types[k], row = D.chart[k] || (D.chart[k] = {});
    return `<div class="form"><label>ID</label><input type="text" data-id value="${esc(k)}">
      <label>Name</label><input type="text" data-f="name" value="${esc(t.name)}">
      <label>Colour</label><input type="color" data-f="color" value="${t.color}"></div>
      <h4>${chip(k, D.types)} attacking ▸ defending</h4>
      <table class="grid">${Object.keys(D.types).map((d) => `<tr><td>${chip(d, D.types)}</td><td>${MULTS.map(([v, l]) => `<button data-mult="${esc(d)}" data-v="${v}" class="${(row[d] ?? 1) === v ? 'on' : ''}">${l}</button>`).join(' ')}</td></tr>`).join('')}</table>`;
  }

  // ── Encounters ──
  function encounterForm(k) {
    const t = D.encounters[k], total = t.reduce((a, r) => a + (+r[3] || 0), 0) || 1;
    const used = P.maps.filter((m) => m.encounterTable === k).map((m) => m.name);
    return `<div class="form"><label>ID</label><input type="text" data-id value="${esc(k)}"></div>
      <h4>Creatures (weight = how common)</h4>
      ${t.map(([sp, lo, hi, w], i) => `<div class="list-row"><select data-enc="${i}" data-ef="0">${Object.entries(D.creatures).map(([id, c]) => opt(id, c.name, sp)).join('')}</select>
        <span>Lv</span><input type="number" min="1" max="100" data-enc="${i}" data-ef="1" value="${lo}"><span>–</span><input type="number" min="1" max="100" data-enc="${i}" data-ef="2" value="${hi}">
        <span>w</span><input type="number" min="0" max="999" data-enc="${i}" data-ef="3" value="${w}"><small style="width:44px">${Math.round((w / total) * 100)}%</small>
        <button data-dbact="enc-del" data-i="${i}">✕</button></div>`).join('')}
      <button data-dbact="enc-add">＋ Add creature</button>
      <p class="hint">Used by: ${used.length ? esc(used.join(', ')) : 'no maps'} (set in map properties ⚙).</p>`;
  }

  // ── Starters / system ──
  function systemForm() {
    return `<h4>Starter choices</h4>
      ${D.starters.map((s, i) => `<div class="list-row"><select data-starter="${i}">${Object.entries(D.creatures).map(([id, c]) => opt(id, c.name, s)).join('')}</select><button data-dbact="starter-del" data-i="${i}">✕</button></div>`).join('')}
      ${D.starters.length < 6 ? '<button data-dbact="starter-add">＋ Add starter</button>' : ''}
      <h4>Reset</h4><p class="hint">Throw away Database edits and reload creatures, moves, types, encounters and starters from the game's files.</p>
      <button data-dbact="reset-db" class="danger">Reset Database from game files</button>`;
  }

  // ── Characters ──
  function characterForm(k) {
    const ch = app.charById(k), sp = ch.sprite;
    return `<div class="form"><label>Name</label><input type="text" data-cf="name" value="${esc(ch.name)}"></div>
      <div class="row" style="margin:10px 0"><canvas class="preview" id="charDirs"></canvas></div>
      <div class="row">${[['colours', 'Colour look'], ['sheet', 'From a sheet']].map(([m, l]) => `<button data-chmode="${m}" class="${(sp ? 'sheet' : 'colours') === m ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${!sp ? `<div class="form" style="margin-top:10px"><label>Colours</label><div class="colors">${['hat', 'shirt', 'pants', 'hair', 'skin'].map((x) => `<label>${x}<input type="color" data-look="${x}" value="${ch.look[x]}"></label>`).join('')}</div>
        <span></span><button data-dbact="random-look">🎲 Random</button></div>`
      : `<div class="form" style="margin-top:10px"><label>Layout</label><select data-chlayout>${opt('3x4', '3 frames × 4 directions (RPG Maker)', sp.layout || '3x4')}${opt('single', 'Single frame', sp.layout)}</select>
        <label>Frame</label><div class="row">${sp.fw || 0} × ${sp.fh || 0} px</div></div>
        ${sheetPicker({ sheet: sp.sheet, x: sp.x, y: sp.y, w: (sp.fw || 0) * (sp.layout === 'single' ? 1 : 3), h: (sp.fh || 0) * (sp.layout === 'single' ? 1 : 4) })}
        <p class="hint">Drag over the whole block: 3 frames across, rows down / left / right / up. Shows in playtests; the exported game uses the colour look until the art is in the repo.</p>`}`;
  }
  function paintCharDirs(f, ch) {
    const c = f.querySelector('#charDirs'); if (!c) return;
    const { canvas, fw, fh } = app.charCanvas(ch), k = Math.max(1, Math.floor(72 / Math.max(fw, fh)));
    c.width = (fw * k + 8) * 4; c.height = fh * k + 8;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    DIRS.forEach((_, i) => g.drawImage(canvas, 0, i * fh, fw, fh, 4 + i * (fw * k + 8), 4, fw * k, fh * k));
  }

  // ── Tilesets ──
  function tilesetForm(k) {
    const s = app.sheetById(k);
    return `<div class="form">
      <label>Name</label><input type="text" data-sk="name" value="${esc(s.name)}">
      <label>Tile size</label><div class="row"><input type="number" min="4" max="256" data-sk="tile" value="${s.tile}"> px</div>
      <label>Offset</label><div class="row">x <input type="number" min="0" data-sk="ox" value="${s.ox}"> y <input type="number" min="0" data-sk="oy" value="${s.oy}"></div>
      <label>Gap</label><div class="row"><input type="number" min="0" data-sk="gap" value="${s.gap}"> px between tiles</div>
      <label>Transparent</label><div class="row"><span class="swatch" style="background:${s.key || 'transparent'}">${s.key ? '' : '–'}</span>
        <button data-dbact="pick-key" class="${st.pickingKey ? 'on' : ''}">${st.pickingKey ? 'Tap a colour on the sheet…' : 'Pick colour'}</button>${s.key ? '<button data-dbact="clear-key">Clear</button>' : ''}</div>
    </div>
    <h4>Tile tags (Logic)</h4>
    <p class="hint">Choose a tag, then tap or drag over tiles. Painting a tagged tile sets that Logic too, e.g. tag trees as T so they're solid and get a 3D tree.</p>
    <div class="row">${app.LOGIC.map((l) => `<button data-tag="${esc(l.code)}" class="${st.tagBrush === l.code ? 'on' : ''}" title="${esc(l.name)}"><span class="swatch" style="background:${l.color}">${esc(l.code)}</span></button>`).join('')}
      <button data-tag="" class="${st.tagBrush === '' ? 'on' : ''}">Erase tag</button></div>
    <div class="row" style="margin:6px 0"><button data-sz="fit">Fit</button><button data-sz="1">1×</button><button data-sz="2">2×</button></div>
    <div class="sheet-box" id="sheetBox" data-sheet="${esc(k)}" data-tagger="1"></div>`;
  }

  // Wire up canvases / sheet viewers after a form renders.
  function afterForm(f, key) {
    if (st.tab === 'creatures') paintCreaturePreviews(f, D.creatures[key]);
    if (st.tab === 'characters') paintCharDirs(f, app.charById(key));
    const box = f.querySelector('#sheetBox'); if (!box) return;
    const s = app.sheetById(box.dataset.sheet), img = s && app.sheetImg.get(s.id); if (!img) return;
    const tagger = !!box.dataset.tagger;
    let a = null, rect = null;
    const getRef = () => (st.tab === 'creatures' ? D.creatures[key].sprite[st.spTarget] : (() => { const sp = app.charById(key).sprite; return sp && { x: sp.x, y: sp.y, w: sp.fw * (sp.layout === 'single' ? 1 : 3), h: sp.fh * (sp.layout === 'single' ? 1 : 4) }; })());
    sheetView = new SheetView(box, {
      overlay: (c, z) => {
        if (tagger) {
          const step = s.tile + s.gap;
          c.strokeStyle = '#ffffff30'; c.beginPath();
          for (let x = s.ox; x <= img.width; x += step) { c.moveTo(x * z + 0.5, 0); c.lineTo(x * z + 0.5, c.canvas.height); }
          for (let y = s.oy; y <= img.height; y += step) { c.moveTo(0, y * z + 0.5); c.lineTo(c.canvas.width, y * z + 0.5); }
          c.stroke();
          c.font = `bold ${Math.max(9, s.tile * z * 0.5)}px monospace`; c.textAlign = 'center'; c.textBaseline = 'middle';
          for (const [k2, code] of Object.entries(s.tags)) {
            const [cc, rr] = k2.split(',').map(Number), x = (s.ox + cc * step) * z, y = (s.oy + rr * step) * z, w = s.tile * z;
            c.fillStyle = (app.LOGIC_COLOR[code] || '#f0f') + '99'; c.fillRect(x, y, w, w); c.fillStyle = '#000'; c.fillText(code, x + w / 2, y + w / 2);
          }
          return;
        }
        const r = rect || getRef();
        if (r?.w) { c.strokeStyle = '#ffcf4a'; c.lineWidth = 2; c.strokeRect(r.x * z, r.y * z, r.w * z, r.h * z); }
      },
    });
    sheetView.setImage(img);
    f.querySelectorAll('[data-sz]').forEach((b) => b.addEventListener('click', () => (b.dataset.sz === 'fit' ? sheetView.fit() : sheetView.setZoom(+b.dataset.sz))));
    const tagAt = (p) => {
      const step = s.tile + s.gap, c = Math.floor((p.px - s.ox) / step), r = Math.floor((p.py - s.oy) / step);
      if (c < 0 || r < 0) return; const k2 = c + ',' + r;
      if (st.tagBrush) s.tags[k2] = st.tagBrush; else delete s.tags[k2];
      sheetView.draw();
    };
    sheetView.onDown = (p) => {
      if (tagger && st.pickingKey) {
        const t = document.createElement('canvas'); t.width = t.height = 1;
        const im = new Image(); im.onload = async () => {
          t.getContext('2d').drawImage(im, -Math.floor(p.px), -Math.floor(p.py));
          const [r, g, b] = t.getContext('2d').getImageData(0, 0, 1, 1).data;
          s.key = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''); st.pickingKey = false;
          await app.prepareSheet(s); changed(); app.redraw(); renderForm();
        }; im.src = s.src; return;
      }
      if (tagger) { tagAt(p); return; }
      a = p; rect = null;
    };
    sheetView.onMove = (p) => { if (tagger) { tagAt(p); return; } const g = +f.querySelector('[data-snap]')?.value || s.tile; rect = snapRect(a, p, g, g); sheetView.draw(); };
    sheetView.onCancel = () => { rect = null; sheetView.draw(); };
    sheetView.onUp = (p) => {
      if (tagger) { changed(); app.redraw(); return; }
      const g = +f.querySelector('[data-snap]')?.value || s.tile; rect = snapRect(a, p, g, g);
      setRef(key, { sheet: s.id, ...rect }); rect = null; renderForm();
    };
  }
  function setRef(key, ref) {
    if (st.tab === 'creatures') { const sp = D.creatures[key].sprite; sp[st.spTarget] = ref; if (st.spTarget === 'ref') delete sp.png; }
    if (st.tab === 'characters') {
      const ch = app.charById(key), single = ch.sprite?.layout === 'single';
      ch.sprite = { sheet: ref.sheet, x: ref.x, y: ref.y, fw: Math.max(1, Math.round(ref.w / (single ? 1 : 3))), fh: Math.max(1, Math.round(ref.h / (single ? 1 : 4))), layout: single ? 'single' : '3x4' };
      app.redraw();
    }
    changed();
  }

  // ── Events ──
  function onInput(ev) {
    const t = ev.target, key = cur(); if (key === undefined) return;
    const v = t.value, num = +v;
    if (st.tab === 'creatures') {
      const c = D.creatures[key];
      if (t.dataset.f) { c[t.dataset.f] = v; refreshList(); }
      else if (t.dataset.num) c[t.dataset.num] = clamp(num || 1, 1, 999);
      else if (t.dataset.stat) { c.base[t.dataset.stat] = clamp(num || 1, 1, 255); const bar = t.nextElementSibling; if (bar) bar.style.width = clamp(c.base[t.dataset.stat] / 1.6, 2, 100) + '%'; root.querySelector('h4').textContent = `Base stats · total ${STATS.reduce((a, [s]) => a + (+c.base[s] || 0), 0)}`; }
      else if (t.dataset.learn !== undefined && t.dataset.lf === '0') c.learnset[+t.dataset.learn][0] = clamp(num || 1, 1, 100);
      else if (t.dataset.sp && t.type === 'color') { c.sprite[t.dataset.sp] = v; paintCreaturePreviews($('#dbForm', root), c); }
      else if (t.dataset.sp && t.type === 'text') { c.sprite[t.dataset.sp] = v.trim() || undefined; if (!c.sprite[t.dataset.sp]) delete c.sprite[t.dataset.sp]; }
    }
    if (st.tab === 'moves') { const m = D.moves[key]; if (t.dataset.f === 'name') { m.name = v; refreshList(); } if (t.dataset.num) { if (t.dataset.num === 'priority' && !num) delete m.priority; else m[t.dataset.num] = num; } if (t.dataset.eff === 'stages') { m.effect ||= { target: 'foe', stat: 'atk', stages: -1 }; m.effect.stages = clamp(num, -6, 6); } }
    if (st.tab === 'types') { const ty = D.types[key]; if (t.dataset.f) { ty[t.dataset.f] = v; refreshList(); } }
    if (st.tab === 'encounters' && t.dataset.enc !== undefined && t.dataset.ef !== '0') D.encounters[key][+t.dataset.enc][+t.dataset.ef] = clamp(num || 0, 0, 999);
    if (st.tab === 'characters') { const ch = app.charById(key); if (t.dataset.cf === 'name') { ch.name = v; refreshList(); } if (t.dataset.look) { ch.look[t.dataset.look] = v; paintCharDirs($('#dbForm', root), ch); app.redraw(); } }
    if (st.tab === 'tilesets' && t.dataset.sk === 'name') { app.sheetById(key).name = v; refreshList(); app.redraw(); }
    changed();
  }
  async function onChange(ev) {
    const t = ev.target, key = cur(); if (key === undefined) return;
    if (t.dataset.id !== undefined) {
      const to = t.value.trim(), obj = { creatures: D.creatures, moves: D.moves, types: D.types, encounters: D.encounters }[st.tab];
      if (to === key) return;
      if (!validId(to) || obj[to]) { await modal(`<p>"${esc(to)}" can't be used: IDs need letters, numbers or _, can't start with a number, and must be unique.</p>`); t.value = key; return; }
      tabs[st.tab].rename(key, to); st.sel[st.tab] = to; changed(); render(); return;
    }
    if (st.tab === 'creatures') {
      const c = D.creatures[key];
      if (t.dataset.type !== undefined) { const ty = [root.querySelector('[data-type="0"]').value, root.querySelector('[data-type="1"]').value].filter(Boolean); c.types = [...new Set(ty)]; refreshList(); }
      if (t.dataset.learn !== undefined && t.dataset.lf === '1') c.learnset[+t.dataset.learn][1] = t.value;
      if (t.dataset.lf === '0') { c.learnset.sort((x, y) => x[0] - y[0]); renderForm(); }
      if (t.dataset.sp && t.tagName === 'SELECT') { c.sprite[t.dataset.sp] = t.value; paintCreaturePreviews($('#dbForm', root), c); }
      if (t.dataset.sp && t.type === 'text') paintCreaturePreviews($('#dbForm', root), c);
      if (t.dataset.ref !== undefined || t.dataset.snap !== undefined) refFieldsChanged(key);
    }
    if (st.tab === 'moves') {
      const m = D.moves[key];
      if (t.dataset.f === 'type') { m.type = t.value; refreshList(); }
      if (t.dataset.f === 'category') { m.category = t.value; if (t.value === 'status') { delete m.power; m.effect ||= { target: 'foe', stat: 'atk', stages: -1 }; } else { delete m.effect; m.power ||= 40; } renderForm(); }
      if (t.dataset.eff && t.tagName === 'SELECT') { m.effect ||= { target: 'foe', stat: 'atk', stages: -1 }; m.effect[t.dataset.eff] = t.value; }
    }
    if (st.tab === 'encounters' && t.dataset.ef === '0') D.encounters[key][+t.dataset.enc][0] = t.value;
    if (st.tab === 'encounters' && t.dataset.ef === '3') renderForm();
    if (st.tab === 'system' && t.dataset.starter !== undefined) D.starters[+t.dataset.starter] = t.value;
    if (st.tab === 'characters') {
      const ch = app.charById(key);
      if (t.dataset.chlayout !== undefined) { const sp = ch.sprite, single = t.value === 'single', wasSingle = sp.layout === 'single'; if (single !== wasSingle) { if (single) { /* keep frame size */ } } sp.layout = single ? 'single' : '3x4'; app.redraw(); renderForm(); }
      if (t.dataset.ref !== undefined || t.dataset.snap !== undefined) refFieldsChanged(key);
    }
    if (st.tab === 'tilesets' && t.dataset.sk && t.dataset.sk !== 'name') { const s = app.sheetById(key); s[t.dataset.sk] = Math.max(t.dataset.sk === 'tile' ? 4 : 0, +t.value || 0); app.redraw(); refreshList(); renderForm(); }
    changed();
  }
  function refFieldsChanged(key) {
    const g = (n) => root.querySelector(`[data-ref="${n}"]`);
    if (root.querySelector('[data-snap]')) st.snap = +root.querySelector('[data-snap]').value || undefined;
    const ref = { sheet: g('sheet').value, x: +g('x').value || 0, y: +g('y').value || 0, w: +g('w').value || 0, h: +g('h').value || 0 };
    if (!ref.w || !ref.h) { const s = app.sheetById(ref.sheet); ref.w ||= s?.tile || 16; ref.h ||= s?.tile || 16; }
    setRef(key, ref); renderForm();
  }
  async function onClick(ev) {
    const tabB = ev.target.closest('[data-dbtab]'); if (tabB) { st.tab = tabB.dataset.dbtab; st.pickingKey = false; render(); return; }
    const li = ev.target.closest('[data-key]'); if (li) { st.sel[st.tab] = li.dataset.key; st.pickingKey = false; refreshList(); renderForm(); return; }
    const key = cur();
    const spm = ev.target.closest('[data-spmode]');
    if (spm) {
      const sp = D.creatures[key].sprite, m = spm.dataset.spmode;
      if (m === 'shape') { delete sp.ref; delete sp.backRef; delete sp.png; delete sp.backPng; sp.shape ||= 'round'; sp.body ||= '#cccccc'; sp.belly ||= '#eeeeee'; sp.accent ||= '#999999'; sp.ears ||= 'none'; sp.tail ||= 'none'; }
      if (m === 'sheet') { delete sp.png; delete sp.backPng; if (!sp.ref) { const s = P.sheets[0]; if (!s) { await modal('<p>Add a sheet first: Tilesets tab → ＋ New.</p>'); return; } sp.ref = { sheet: s.id, x: 0, y: 0, w: s.tile * 4, h: s.tile * 4 }; } st.spTarget = 'ref'; }
      if (m === 'png') { delete sp.ref; delete sp.backRef; sp.png ||= `assets/creatures/${key}.png`; }
      changed(); renderForm(); return;
    }
    const spt = ev.target.closest('[data-sptarget]'); if (spt) { st.spTarget = spt.dataset.sptarget; renderForm(); return; }
    const chm = ev.target.closest('[data-chmode]');
    if (chm) {
      const ch = app.charById(key);
      if (chm.dataset.chmode === 'colours') ch.sprite = null;
      else if (!ch.sprite) { const s = P.sheets[0]; if (!s) { await modal('<p>Add a sheet first: Tilesets tab → ＋ New.</p>'); return; } ch.sprite = { sheet: s.id, x: 0, y: 0, fw: 16, fh: 32, layout: '3x4' }; }
      changed(); app.redraw(); refreshList(); renderForm(); return;
    }
    const mult = ev.target.closest('[data-mult]');
    if (mult) { const row = D.chart[key] ||= {}, v = +mult.dataset.v; if (v === 1) delete row[mult.dataset.mult]; else row[mult.dataset.mult] = v; changed(); renderForm(); return; }
    const tag = ev.target.closest('[data-tag]'); if (tag) { st.tagBrush = tag.dataset.tag; root.querySelectorAll('[data-tag]').forEach((b) => b.classList.toggle('on', b === tag)); return; }
    const b = ev.target.closest('[data-dbact]'); if (!b) return;
    const t = tabs[st.tab], a = b.dataset.dbact;
    if (a === 'add') { const id = t.add(); if (id != null) { st.sel[st.tab] = id; changed(); render(); } return; }
    if (a === 'copy' && key !== undefined) { st.sel[st.tab] = t.copy(key); changed(); render(); return; }
    if (a === 'remove' && key !== undefined) { if (await t.remove(key)) { changed(); app.redraw(); render(); } return; }
    if (a === 'learn-add') { const c = D.creatures[key]; c.learnset.push([Math.min(100, (c.learnset.at(-1)?.[0] || 1) + 4), Object.keys(D.moves)[0]]); }
    if (a === 'learn-del') D.creatures[key].learnset.splice(+b.dataset.i, 1);
    if (a === 'clear-back') delete D.creatures[key].sprite.backRef;
    if (a === 'enc-add') D.encounters[key].push([Object.keys(D.creatures)[0], 2, 4, 10]);
    if (a === 'enc-del') D.encounters[key].splice(+b.dataset.i, 1);
    if (a === 'starter-add') D.starters.push(Object.keys(D.creatures)[0]);
    if (a === 'starter-del') D.starters.splice(+b.dataset.i, 1);
    if (a === 'random-look') { app.charById(key).look = app.randomLook(); app.redraw(); }
    if (a === 'pick-key') st.pickingKey = !st.pickingKey;
    if (a === 'clear-key') { const s = app.sheetById(key); s.key = null; await app.prepareSheet(s); app.redraw(); }
    if (a === 'reset-db') {
      if (!(await modal('<p>Reset the whole Database to the game files? Your Database edits are lost.</p>', [['Cancel', false], ['Reset', true, 'danger']]))) return;
      Object.assign(D, app.freshDb());
    }
    changed(); refreshList(); renderForm();
  }

  app.onSheetsAdded = (s) => { if (s && st.tab === 'tilesets') { st.sel.tilesets = s.id; render(); } };
  modal('', [['Close', true, 'primary']], {
    full: true,
    build: (el) => {
      root = el; render();
      el.addEventListener('input', onInput); el.addEventListener('change', onChange); el.addEventListener('click', onClick);
    },
  }).then(() => { app.onSheetsAdded = null; app.dirty(); app.redraw(); });
}

// ── Export the Database as the game's data files ──
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
function lit(v) {
  if (Array.isArray(v)) return '[' + v.map(lit).join(', ') + ']';
  if (v && typeof v === 'object') return '{ ' + Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${key(k)}: ${lit(x)}`).join(', ') + ' }';
  return typeof v === 'string' ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : JSON.stringify(v);
}
const IMPORT = "import { TEST_DB } from '../world/testmap.js'; // the editor's Database, during playtests only\n";
export function exportDataFiles(app) {
  const D = app.project.db;
  // Sheet refs only work in playtests (the sheets aren't in the repo), so leave them out.
  const creatures = Object.entries(D.creatures).map(([k, c]) => {
    const sp = { ...c.sprite }; delete sp.ref; delete sp.backRef;
    return `  ${key(k)}: {\n    name: ${lit(c.name)}, types: ${lit(c.types)},\n    base: ${lit(c.base)},\n    catchRate: ${c.catchRate}, baseExp: ${c.baseExp},\n    learnset: ${lit(c.learnset)},\n    sprite: ${lit(sp)},\n  },`;
  }).join('\n');
  const enc = Object.entries(D.encounters).map(([k, t]) => `  ${key(k)}: [\n${t.map((r) => '    ' + lit(r) + ',').join('\n')}\n  ],`).join('\n');
  app.download('creatures.js', `// ─────────────────────────────────────────────────────────────
// THE CREATURE ROSTER. Edit it in the map editor's Database (editor/), or here.
//
// Each creature:
//   name, types (1-2), base stats, catchRate (1-255, higher = easier),
//   baseExp (exp given when defeated), learnset ([level, moveId]),
//   sprite: how it's drawn. Two options:
//     • { png: 'assets/creatures/myguy.png' }  ← drop in your own art
//       (square PNG, transparent background, facing left/forward; any size,
//        pixel art looks best at 32–96px)
//     • { shape: ..., ... } ← procedural placeholder drawn by js/sprites.js
//   backPng (optional): sprite shown for YOUR creature in battle.
// ─────────────────────────────────────────────────────────────
${IMPORT}
export const CREATURES = TEST_DB?.creatures || {
${creatures}
};

// Wild encounter tables per area: [creatureId, minLevel, maxLevel, weight]
export const ENCOUNTERS = TEST_DB?.encounters || {
${enc}
};

export const STARTERS = TEST_DB?.starters || ${lit(D.starters)};
`);
  app.download('moves.js', `// Moves. category: 'physical' | 'special' | 'status'.
// Status moves use \`effect\`: { target: 'self'|'foe', stat, stages }.
// priority > 0 goes first regardless of speed.
${IMPORT}
export const MOVES = TEST_DB?.moves || {
${Object.entries(D.moves).map(([k, m]) => `  ${key(k)}: ${lit(m)},`).join('\n')}
};
`);
  app.download('types.js', `// Type chart. CHART[attacker][defender] = multiplier (missing = 1).
// Add a new type by adding it to TYPES and filling in its row/column below.
${IMPORT}
export const TYPES = TEST_DB?.types || {
${Object.entries(D.types).map(([k, t]) => `  ${key(k)}: ${lit(t)},`).join('\n')}
};

export const CHART = TEST_DB?.chart || {
${Object.entries(D.chart).map(([k, r]) => `  ${key(k)}: ${lit(r)},`).join('\n')}
};

export function effectiveness(attackType, defenderTypes) {
  let m = 1;
  for (const t of defenderTypes) m *= CHART[attackType]?.[t] ?? 1;
  return m;
}
`);
}
