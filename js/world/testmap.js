// ─────────────────────────────────────────────────────────────
// Playtest support for the map editor (editor/index.html).
//
// Opening the game with ?testmap loads what the editor's ▶ Playtest button
// stored in this browser: the map, and the editor's Database (creatures,
// moves, types, encounters, starters). The tile and sprite sheets you added
// in the editor are read from here too, so they never need to be in the repo.
// ─────────────────────────────────────────────────────────────
export const TEST_MODE = new URLSearchParams(location.search).has('testmap');
export const BUILD = 6; // bump with editor/editor.js BUILD so stale caches are easy to spot
// What the playtest received, shown in a banner in the game.
export const TEST_INFO = { found: false, painted: 0, sheets: 0, missingSheets: [], db: false };

function readEditorDb(keys) {
  return new Promise((resolve) => {
    const req = indexedDB.open('pocket-pals-editor', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onerror = () => resolve({});
    req.onsuccess = () => {
      const db = req.result, out = {};
      const tx = db.transaction('kv');
      for (const k of keys) { const q = tx.objectStore('kv').get(k); q.onsuccess = () => { out[k] = q.result; }; }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(out);
    };
  });
}

function loadSheet(s) {
  return new Promise((resolve) => {
    if (!s.src) return resolve(null);
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
      const c = cv.getContext('2d'); c.drawImage(img, 0, 0);
      if (s.key) { // the sheet's "transparent colour" from the editor
        const n = parseInt(s.key.slice(1), 16), kr = n >> 16, kg = (n >> 8) & 255, kb = n & 255;
        const d = c.getImageData(0, 0, cv.width, cv.height), p = d.data;
        for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - kr) < 6 && Math.abs(p[i + 1] - kg) < 6 && Math.abs(p[i + 2] - kb) < 6) p[i + 3] = 0;
        c.putImageData(d, 0, 0);
      }
      resolve({ canvas: cv, tile: s.tile, ox: s.ox, oy: s.oy, gap: s.gap, name: s.name });
    };
    img.onerror = () => resolve(null);
    img.src = s.src;
  });
}

// Sheet id -> { canvas, tile, ox, oy, gap }, for every sheet the playtest uses.
export const TEST_SHEETS = {};

// Cut a rectangle out of a loaded sheet (used for creature and character sprites).
export function sheetCrop(ref) {
  const s = ref && TEST_SHEETS[ref.sheet];
  if (!s) return null;
  const cv = document.createElement('canvas'); cv.width = ref.w; cv.height = ref.h;
  cv.getContext('2d').drawImage(s.canvas, ref.x, ref.y, ref.w, ref.h, 0, 0, ref.w, ref.h);
  return cv;
}

let TEST_DB_VALUE = null;
async function loadTest() {
  const { testmap, testdb, project } = await readEditorDb(['testmap', 'testdb', 'project']);
  TEST_DB_VALUE = testdb || null;
  TEST_INFO.db = !!testdb;
  if (!testmap) return null;
  TEST_INFO.found = true; TEST_INFO.name = testmap.name;
  const used = new Set(), artSheets = new Set();
  if (testmap.art) for (const layer of Object.values(testmap.art.layers)) for (const v of layer) if (v) { artSheets.add(v.split(':')[0]); TEST_INFO.painted++; }
  for (const id of artSheets) used.add(id);
  for (const a of [...(testmap.npcs || []), ...(testmap.trainers || [])]) if (a.sprite?.sheet) used.add(a.sprite.sheet);
  for (const c of Object.values(testdb?.creatures || {})) { if (c.sprite?.ref?.sheet) used.add(c.sprite.ref.sheet); if (c.sprite?.backRef?.sheet) used.add(c.sprite.backRef.sheet); }
  for (const s of project?.sheets || []) if (used.has(s.id)) { const l = await loadSheet(s); if (l) TEST_SHEETS[s.id] = l; }
  for (const id of artSheets) { if (TEST_SHEETS[id]) TEST_INFO.sheets++; else TEST_INFO.missingSheets.push(project?.sheets?.find((s) => s.id === id)?.name || id); }
  if (testmap.art) testmap.art.sheets = TEST_SHEETS;
  return testmap;
}

export const TEST_MAP = TEST_MODE ? await loadTest() : null;
// The editor's Database, when playtesting. Data files fall back to their own values without it.
export const TEST_DB = TEST_DB_VALUE;
