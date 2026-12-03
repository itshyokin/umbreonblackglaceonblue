// ─────────────────────────────────────────────────────────────
// Placeholder pixel-art generator. Creatures and trainers are drawn with
// simple shapes on a tiny canvas, then snapped to hard pixels + outlined.
// When a creature has `sprite.png`, that image is used instead.
// ─────────────────────────────────────────────────────────────
import { CREATURES } from './data/creatures.js';
import { sheetCrop } from './world/testmap.js';

const cache = new Map();

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f))));
  return `rgb(${c.join(',')})`;
}

// Snap anti-aliased edges to hard pixels and add a dark outline.
function pixelate(cv, outline) {
  const ctx = cv.getContext('2d');
  const { width: w, height: h } = cv;
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { if (d[i * 4 + 3] >= 110) { solid[i] = 1; d[i * 4 + 3] = 255; } else d[i * 4 + 3] = 0; }
  const n = parseInt(outline.slice(1), 16), oc = [n >> 16, (n >> 8) & 255, n & 255];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (solid[i]) continue;
    if ((x > 0 && solid[i - 1]) || (x < w - 1 && solid[i + 1]) || (y > 0 && solid[i - w]) || (y < h - 1 && solid[i + w])) {
      d[i * 4] = oc[0]; d[i * 4 + 1] = oc[1]; d[i * 4 + 2] = oc[2]; d[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

const ell = (c, x, y, rx, ry, col, rot = 0) => { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); c.fill(); };
const poly = (c, pts, col) => { c.fillStyle = col; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); };

// Body layouts: where the head sits and where the tail attaches.
const SHAPES = {
  round: { head: [24, 26, 13], tail: [38, 34], draw(c, s) { ell(c, 34, 44, 4, 3, s.dark); ell(c, 16, 44, 4, 3, s.dark); ell(c, 25, 31, 16, 14, s.body); ell(c, 23, 36, 9, 7, s.belly); } },
  dog: { head: [17, 22, 10], tail: [38, 30], draw(c, s) { for (const x of [16, 22, 30, 36]) ell(c, x, 42, 3, 5, s.dark); ell(c, 27, 33, 14, 9, s.body); ell(c, 24, 36, 8, 5, s.belly); ell(c, 17, 22, 10, 10, s.body); ell(c, 11, 26, 5, 4, s.belly); } },
  bug: { head: [14, 26, 9], tail: [40, 30], draw(c, s) { ell(c, 36, 32, 9, 8, s.body); ell(c, 25, 32, 8, 8, s.body); for (const x of [22, 28, 34]) ell(c, x, 41, 2, 3, s.dark); ell(c, 25, 33, 5, 4, s.belly); ell(c, 14, 28, 9, 9, s.body); } },
  bird: { head: [23, 20, 10], tail: [36, 38], draw(c, s) { ell(c, 19, 45, 3, 2, s.accent); ell(c, 29, 45, 3, 2, s.accent); ell(c, 24, 30, 13, 15, s.body); ell(c, 22, 34, 8, 9, s.belly); ell(c, 36, 31, 5, 10, s.dark, -0.3); ell(c, 12, 31, 5, 9, s.dark, 0.3); poly(c, [[13, 23], [7, 25], [13, 27]], s.accent); } },
  rock: { head: [24, 28, 12], tail: [40, 36], draw(c, s) { poly(c, [[8, 42], [6, 30], [14, 16], [28, 12], [40, 20], [43, 34], [38, 44]], s.body); poly(c, [[14, 40], [16, 32], [26, 30], [32, 38], [26, 43]], s.belly); ell(c, 34, 18, 3, 2, s.dark); ell(c, 39, 30, 2, 3, s.dark); } },
};

function drawEars(c, s, [hx, hy, hr]) {
  const top = hy - hr;
  switch (s.ears) {
    case 'pointy': poly(c, [[hx - 8, top + 4], [hx - 6, top - 7], [hx - 1, top + 2]], s.body); poly(c, [[hx + 2, top + 2], [hx + 7, top - 7], [hx + 9, top + 4]], s.body); poly(c, [[hx + 4, top + 1], [hx + 7, top - 4], [hx + 8, top + 2]], s.accent); break;
    case 'round': ell(c, hx - 8, top + 1, 4, 5, s.body); ell(c, hx + 8, top + 1, 4, 5, s.body); ell(c, hx + 8, top - 1, 2, 2, s.accent); break;
    case 'leaf': c.save(); c.translate(hx + 2, top); ell(c, 3, -5, 4, 8, s.accent, 0.5); ell(c, -4, -3, 3, 6, shade(s.accent, 0.25), -0.6); c.restore(); break;
    case 'fin': poly(c, [[hx - 4, top + 3], [hx + 3, top - 8], [hx + 7, top + 3]], s.accent); break;
    case 'antenna': c.strokeStyle = s.accent; c.lineWidth = 2; for (const dx of [-4, 4]) { c.beginPath(); c.moveTo(hx + dx, top + 2); c.lineTo(hx + dx * 2, top - 7); c.stroke(); ell(c, hx + dx * 2, top - 7, 2.5, 2.5, s.accent); } break;
    case 'tuft': poly(c, [[hx - 7, top + 3], [hx - 9, top - 5], [hx - 2, top + 1]], s.dark); poly(c, [[hx + 2, top + 1], [hx + 9, top - 5], [hx + 7, top + 3]], s.dark); break;
  }
}

function drawTail(c, s, [tx, ty]) {
  switch (s.tail) {
    case 'flame': ell(c, tx + 4, ty - 6, 5, 8, '#ff6a2a', 0.4); ell(c, tx + 4, ty - 6, 3, 5, s.accent, 0.4); break;
    case 'leaf': ell(c, tx + 3, ty - 4, 4, 8, s.accent, 0.8); break;
    case 'fin': poly(c, [[tx - 2, ty], [tx + 9, ty - 9], [tx + 8, ty + 6]], s.accent); break;
    case 'bolt': poly(c, [[tx - 2, ty], [tx + 4, ty - 6], [tx + 2, ty - 8], [tx + 9, ty - 16], [tx + 7, ty - 9], [tx + 9, ty - 8], [tx + 2, ty + 2]], s.body); break;
  }
}

function drawFace(c, s, [hx, hy, hr]) {
  const ey = hy - hr * 0.1, dx = hr * 0.42;
  for (const ex of [hx - dx - 1, hx + dx - 1]) { ell(c, ex, ey, 2.2, 3, '#1b1b24'); c.fillStyle = '#fff'; c.fillRect(Math.round(ex - 1), Math.round(ey - 2), 1, 1); }
  c.fillStyle = s.dark; c.fillRect(Math.round(hx - 2), Math.round(ey + 4), 3, 1);
  ell(c, hx - dx - 4, ey + 3, 2, 1.2, 'rgba(255,120,140,0.9)'); ell(c, hx + dx + 2, ey + 3, 2, 1.2, 'rgba(255,120,140,0.9)');
}

export function drawCreature(sp) {
  const S = 48;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const s = { ...sp, dark: shade(sp.body, -0.3) };
  const shape = SHAPES[sp.shape] || SHAPES.round;
  drawTail(c, s, shape.tail);
  shape.draw(c, s);
  drawEars(c, s, shape.head);
  // Pixelate body first, then draw the face on top so eyes stay crisp.
  pixelate(cv, '#1d1d28');
  drawFace(c, s, shape.head);
  return cv;
}

function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

// Returns a canvas/image for a species. `back` = your side in battle.
export async function creatureSprite(speciesId, back = false) {
  const key = speciesId + (back ? ':b' : '');
  if (cache.has(key)) return cache.get(key);
  const sp = CREATURES[speciesId].sprite;
  // A frame cut from an editor sheet (playtests only), then a PNG, then the placeholder shape.
  let out = sheetCrop(back && sp.backRef ? sp.backRef : sp.ref);
  if (!out) try {
    if (back && sp.backPng) out = await loadImage(sp.backPng);
    else if (sp.png) out = await loadImage(sp.png);
  } catch { console.warn('Could not load sprite for', speciesId); }
  if (!out) out = drawCreature(sp.shape ? sp : { shape: 'round', body: '#cccccc', belly: '#eeeeee', ears: 'none', tail: 'none', accent: '#999999' });
  cache.set(key, out);
  return out;
}

export function creatureSpriteSync(speciesId) {
  const sp = CREATURES[speciesId].sprite;
  return cache.get(speciesId) || sheetCrop(sp.ref) || drawCreature(sp.shape ? sp : { shape: 'round', body: '#cccccc', belly: '#eeeeee', ears: 'none', tail: 'none', accent: '#999999' });
}

// A character's walking sheet: 3 frames x 4 rows (down, left, right, up), the same
// layout RPG Maker uses. From an editor sheet when `sprite` is set (playtests), else drawn from `look`.
export function characterSheet(look, sprite) {
  if (sprite) {
    const fw = sprite.fw, fh = sprite.fh;
    const cv = sprite.layout === 'single'
      ? (() => { const one = sheetCrop({ sheet: sprite.sheet, x: sprite.x, y: sprite.y, w: fw, h: fh }); if (!one) return null; const c = document.createElement('canvas'); c.width = fw * 3; c.height = fh * 4; const g = c.getContext('2d'); for (let r = 0; r < 4; r++) for (let f = 0; f < 3; f++) g.drawImage(one, f * fw, r * fh); return c; })()
      : sheetCrop({ sheet: sprite.sheet, x: sprite.x, y: sprite.y, w: fw * 3, h: fh * 4 });
    if (cv) return { canvas: cv, fw, fh };
  }
  return { canvas: trainerSheet(look || PLAYER_LOOKS[0]), fw: TRAINER_FRAME.w, fh: TRAINER_FRAME.h };
}

// ── Trainers: 4 directions × 3 frames (stand, step A, step B), 16×20 each ──
export const TRAINER_FRAME = { w: 16, h: 20 };
export const DIRS = ['down', 'left', 'right', 'up'];

export function trainerSheet(p) {
  const { w, h } = TRAINER_FRAME;
  const cv = document.createElement('canvas'); cv.width = w * 3; cv.height = h * 4;
  const c = cv.getContext('2d');
  const r = (x, y, ww, hh, col) => { c.fillStyle = col; c.fillRect(x, y, ww, hh); };
  DIRS.forEach((dir, row) => {
    for (let f = 0; f < 3; f++) {
      c.save(); c.translate(f * w, row * h + 1);
      const bob = f === 0 ? 0 : 1;
      // legs
      const l = f === 1 ? -1 : f === 2 ? 1 : 0;
      if (dir === 'left' || dir === 'right') { r(6 + l, 15, 2, 3, p.pants); r(8 - l, 15, 2, 3, p.pants); r(6 + l, 17, 2, 1, '#2a2a2a'); r(8 - l, 17, 2, 1, '#2a2a2a'); }
      else { r(5, 15, 2, 3 + Math.max(0, -l), p.pants); r(9, 15, 2, 3 + Math.max(0, l), p.pants); r(5, 17 + Math.max(0, -l), 2, 1, '#2a2a2a'); r(9, 17 + Math.max(0, l), 2, 1, '#2a2a2a'); }
      c.translate(0, -bob);
      // torso + arms
      r(4, 10, 8, 6, p.shirt);
      if (dir === 'down' || dir === 'up') { r(3, 10 + (f === 1 ? 1 : 0), 1, 5, p.shirt); r(12, 10 + (f === 2 ? 1 : 0), 1, 5, p.shirt); r(3, 14 + (f === 1 ? 1 : 0), 1, 1, p.skin); r(12, 14 + (f === 2 ? 1 : 0), 1, 1, p.skin); }
      else { r(7 + (f === 1 ? -1 : f === 2 ? 1 : 0), 11, 2, 4, shade(p.shirt, -0.2)); }
      // head
      r(4, 3, 8, 7, p.skin);
      if (dir === 'up') r(4, 3, 8, 7, p.hair);
      else if (dir === 'down') { r(4, 3, 8, 2, p.hair); r(4, 5, 1, 2, p.hair); r(11, 5, 1, 2, p.hair); r(6, 6, 1, 2, '#1b1b24'); r(9, 6, 1, 2, '#1b1b24'); }
      else { const e = dir === 'left' ? 5 : 10, back = dir === 'left' ? 9 : 4; r(4, 3, 8, 2, p.hair); r(back, 3, 3, 5, p.hair); r(e, 6, 1, 2, '#1b1b24'); }
      // cap
      r(3, 1, 10, 3, p.hat);
      if (dir === 'down') r(3, 4, 10, 1, shade(p.hat, -0.25));
      if (dir === 'left') r(1, 3, 4, 1, shade(p.hat, -0.25));
      if (dir === 'right') r(11, 3, 4, 1, shade(p.hat, -0.25));
      r(6, 1, 4, 1, '#ffffff');
      c.restore();
    }
  });
  return pixelate(cv, '#1d1d28');
}

export const PLAYER_LOOKS = [
  { hat: '#e0413a', shirt: '#3b6fd8', pants: '#2c3550', hair: '#4a2f22', skin: '#f2c9a0' },
  { hat: '#2fa36b', shirt: '#f2a03d', pants: '#3a3046', hair: '#1f1b1a', skin: '#c98f62' },
  { hat: '#7d5ad8', shirt: '#e8e2d0', pants: '#5a3a2a', hair: '#e6c15a', skin: '#f6d8bd' },
];
