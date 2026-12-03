// Keyboard + on-screen touch controls, merged into one simple state.
// Directions: arrows / WASD. A: Z, Space, Enter. B: X, Esc, Backspace.
const held = new Set();       // directions currently held
const order = [];             // most recent direction last
const listeners = { a: [], b: [], menu: [] };

const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
};
const BTNMAP = { KeyZ: 'a', Space: 'a', Enter: 'a', KeyX: 'b', Escape: 'b', Backspace: 'b', KeyM: 'menu', Tab: 'menu' };

function press(dir) { if (!held.has(dir)) { held.add(dir); order.push(dir); } }
function release(dir) { held.delete(dir); const i = order.lastIndexOf(dir); if (i >= 0) order.splice(i, 1); }
function fire(btn) { for (const fn of [...listeners[btn]]) fn(); }

export const input = {
  dir() { return order[order.length - 1] || null; },
  on(btn, fn) { listeners[btn].push(fn); return () => listeners[btn].splice(listeners[btn].indexOf(fn), 1); },
  clear() { held.clear(); order.length = 0; },
};

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code]) { press(KEYMAP[e.code]); e.preventDefault(); }
  else if (BTNMAP[e.code] && !e.repeat) { fire(BTNMAP[e.code]); e.preventDefault(); }
});
addEventListener('keyup', (e) => { if (KEYMAP[e.code]) release(KEYMAP[e.code]); });
addEventListener('blur', () => input.clear());

// Touch d-pad: one finger slides between arrows; buttons fire on touch start.
export function bindTouchControls(root) {
  const pad = root.querySelector('.dpad');
  const dirAt = (x, y) => {
    const r = pad.getBoundingClientRect();
    const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.12) return null;
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
  };
  let padDir = null;
  const setPad = (d) => {
    if (d === padDir) return;
    if (padDir) release(padDir);
    padDir = d; if (d) press(d);
    pad.dataset.dir = d || '';
  };
  pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); setPad(dirAt(e.clientX, e.clientY)); e.preventDefault(); });
  pad.addEventListener('pointermove', (e) => { if (pad.hasPointerCapture(e.pointerId)) setPad(dirAt(e.clientX, e.clientY)); });
  const up = () => setPad(null);
  pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
  for (const b of root.querySelectorAll('[data-btn]')) {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); fire(b.dataset.btn); });
  }
}
