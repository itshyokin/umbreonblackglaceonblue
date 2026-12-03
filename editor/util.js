// Small shared helpers for the editor.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => Math.random().toString(36).slice(2, 9);
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const clone = (v) => JSON.parse(JSON.stringify(v));

// A dialog. `actions` = [[label, value, className]]. Resolves with the chosen value.
// Pass build(el) to wire up the dialog's content before it shows.
export function modal(html, actions = [['OK', true]], { wide = false, full = false, build } = {}) {
  return new Promise((res) => {
    const d = document.createElement('div'); d.className = 'modal';
    d.innerHTML = `<div class="dlg ${wide ? 'wide' : ''} ${full ? 'full' : ''}"><div class="dlg-body">${html}</div>
      <div class="actions">${actions.map(([l, , cls], i) => `<button data-i="${i}" class="${cls || ''}">${l}</button>`).join('')}</div></div>`;
    document.body.appendChild(d);
    const close = (v) => { d.remove(); res(v); };
    d.querySelector('.actions').addEventListener('click', (ev) => { const b = ev.target.closest('[data-i]'); if (b) close(actions[+b.dataset.i][1]); });
    build?.(d.querySelector('.dlg-body'), close);
  });
}

export function gestureOf(pointers) {
  const pts = [...pointers.values()], n = pts.length;
  const cx = pts.reduce((a, p) => a + p.x, 0) / n, cy = pts.reduce((a, p) => a + p.y, 0) / n;
  return { cx, cy, dist: n > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0 };
}

// Shows an image in a scroll box with zoom. One finger/mouse = select (callbacks get
// image-pixel coords); two fingers pan and pinch; `panMode`, middle mouse or Space pans.
export class SheetView {
  constructor(wrap, { onDown, onMove, onUp, overlay } = {}) {
    this.wrap = wrap; this.cv = document.createElement('canvas'); this.cv.className = 'sheet-canvas';
    wrap.appendChild(this.cv); this.ctx = this.cv.getContext('2d');
    Object.assign(this, { onDown, onMove, onUp, overlay, img: null, zoom: 1, panMode: false });
    this.pointers = new Map(); this.pan = null; this.selecting = false;
    const pos = (ev) => { const r = this.cv.getBoundingClientRect(); return { px: (ev.clientX - r.left) / this.zoom, py: (ev.clientY - r.top) / this.zoom }; };
    this.cv.addEventListener('pointerdown', (ev) => {
      if (!this.img) return;
      this.cv.setPointerCapture(ev.pointerId);
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pointers.size >= 2 || this.panMode || ev.button === 1 || SheetView.space) {
        if (this.selecting) { this.selecting = false; this.onCancel?.(); }
        const g = gestureOf(this.pointers); this.pan = { last: g, startDist: g.dist, startZoom: this.zoom }; return;
      }
      this.selecting = true; this.onDown?.(pos(ev), ev);
    });
    this.cv.addEventListener('pointermove', (ev) => {
      if (!this.pointers.has(ev.pointerId)) { this.onHover?.(pos(ev)); return; }
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pan) {
        const g = gestureOf(this.pointers);
        wrap.scrollLeft -= g.cx - this.pan.last.cx; wrap.scrollTop -= g.cy - this.pan.last.cy;
        if (g.dist && this.pan.startDist) this.setZoom(this.pan.startZoom * g.dist / this.pan.startDist, g.cx, g.cy);
        else if (g.dist) { this.pan.startDist = g.dist; this.pan.startZoom = this.zoom; }
        this.pan.last = g; return;
      }
      if (this.selecting) this.onMove?.(pos(ev), ev);
    });
    const up = (ev) => {
      this.pointers.delete(ev.pointerId);
      if (this.pan) { if (this.pointers.size) { const g = gestureOf(this.pointers); Object.assign(this.pan, { last: g, startDist: g.dist, startZoom: this.zoom }); } else this.pan = null; return; }
      if (this.selecting) { this.selecting = false; this.onUp?.(pos(ev), ev); }
    };
    this.cv.addEventListener('pointerup', up); this.cv.addEventListener('pointercancel', up);
    wrap.addEventListener('wheel', (ev) => { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); this.setZoom(this.zoom * (ev.deltaY < 0 ? 1.25 : 0.8), ev.clientX, ev.clientY); } }, { passive: false });
  }
  setImage(img, zoom) {
    const changed = img !== this.img; this.img = img;
    if (changed) { this.zoom = zoom ?? (img && img.width * 2 <= this.wrap.clientWidth ? 2 : 1); this.wrap.scrollLeft = this.wrap.scrollTop = 0; }
    this.draw();
  }
  fit() { if (this.img) this.setZoom(Math.min(4, (this.wrap.clientWidth - 4) / this.img.width), undefined, undefined, true); }
  setZoom(z, cx, cy, exact = false) {
    if (!this.img) return;
    z = clamp(exact ? z : Math.round(z * 8) / 8, 0.05, 6);
    if (z === this.zoom) return;
    const r = this.wrap.getBoundingClientRect();
    const fx = (cx ?? r.left + r.width / 2) - r.left, fy = (cy ?? r.top + r.height / 2) - r.top;
    const ix = (this.wrap.scrollLeft + fx) / this.zoom, iy = (this.wrap.scrollTop + fy) / this.zoom;
    this.zoom = z; this.draw();
    this.wrap.scrollLeft = ix * z - fx; this.wrap.scrollTop = iy * z - fy;
  }
  draw() {
    const { cv, ctx, img, zoom: z } = this;
    if (!img) { cv.width = cv.height = 0; return; }
    cv.width = Math.round(img.width * z); cv.height = Math.round(img.height * z);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    this.overlay?.(ctx, z);
  }
}
addEventListener('keydown', (ev) => { if (ev.key === ' ' && !ev.target.closest?.('input,textarea,select')) SheetView.space = true; });
addEventListener('keyup', (ev) => { if (ev.key === ' ') SheetView.space = false; });

// Snap a dragged rectangle (image px) to a grid.
export function snapRect(a, b, gx, gy, ox = 0, oy = 0) {
  const c0 = Math.floor((Math.min(a.px, b.px) - ox) / gx), c1 = Math.floor((Math.max(a.px, b.px) - ox) / gx);
  const r0 = Math.floor((Math.min(a.py, b.py) - oy) / gy), r1 = Math.floor((Math.max(a.py, b.py) - oy) / gy);
  return { x: ox + Math.max(0, c0) * gx, y: oy + Math.max(0, r0) * gy, w: (c1 - Math.max(0, c0) + 1) * gx, h: (r1 - Math.max(0, r0) + 1) * gy };
}
