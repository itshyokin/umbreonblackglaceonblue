// ─────────────────────────────────────────────────────────────
// Playtest support for the map editor (editor/index.html).
//
// Opening the game with ?testmap loads the map the editor's ▶ Playtest button
// stored, instead of js/world/map.js. The editor keeps its project (including
// the tile sheets you added) in this browser's IndexedDB, so the painted art
// layers can be drawn here without the sheet images ever being in the repo.
// ─────────────────────────────────────────────────────────────
export const TEST_MODE = new URLSearchParams(location.search).has('testmap');
export const BUILD = 5; // bump with editor/editor.js BUILD so stale caches are easy to spot
// What the playtest received, shown in a banner in the game.
export const TEST_INFO = { found: false, painted: 0, sheets: 0, missingSheets: [] };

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
      resolve({ canvas: cv, tile: s.tile, ox: s.ox, oy: s.oy, gap: s.gap });
    };
    img.onerror = () => resolve(null);
    img.src = s.src;
  });
}

async function loadTestMap() {
  const { testmap, project } = await readEditorDb(['testmap', 'project']);
  if (!testmap) return null;
  TEST_INFO.found = true; TEST_INFO.name = testmap.name;
  if (testmap.art) {
    const used = new Set();
    for (const layer of Object.values(testmap.art.layers)) for (const v of layer) if (v) { used.add(v.split(':')[0]); TEST_INFO.painted++; }
    const sheets = {};
    for (const s of project?.sheets || []) if (used.has(s.id)) sheets[s.id] = await loadSheet(s);
    for (const id of used) { if (sheets[id]) TEST_INFO.sheets++; else TEST_INFO.missingSheets.push(project?.sheets?.find((s) => s.id === id)?.name || id); }
    testmap.art.sheets = sheets;
  }
  return testmap;
}

export const TEST_MAP = TEST_MODE ? await loadTestMap() : null;
