// ─────────────────────────────────────────────────────────────
// 2.5D overworld: low-poly 3D buildings and trees, flat pixel sprites
// for characters and creatures that always face the camera.
// Kept cheap for phones: one ground texture, instanced trees/grass,
// no real-time shadows (blob shadows instead), capped pixel ratio.
// ─────────────────────────────────────────────────────────────
import * as THREE from '../vendor/three.min.js';
import { MAP, BLOCKED } from './map.js';
import { trainerSheet, TRAINER_FRAME, DIRS, creatureSpriteSync, characterSheet } from '../sprites.js';

const TILE_PX = 16;
const STEP_TIME = 0.22; // seconds per tile
const DIR_VEC = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const nearest = (tex) => { tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace; return tex; };

export class Overworld {
  constructor(container) {
    this.map = MAP;
    this.W = MAP.tiles[0].length; this.H = MAP.tiles.length;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#9fd3ff');
    this.scene.fog = new THREE.Fog('#9fd3ff', 30, 55);
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 120);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#6a8a5a', 1.6));
    const sun = new THREE.DirectionalLight('#fff4e0', 1.6); sun.position.set(-6, 12, 8); this.scene.add(sun);

    this.solid = new Set();     // "x,y" keys of blocked tiles
    this.doors = new Map();     // "x,y" -> building
    this.actors = [];           // NPCs + trainers
    this.extras = [];           // temporary sprites (wild creature pop-ups)
    this.buildGround();
    this.buildTrees();
    this.buildGrass();
    this.buildBuildings();
    this.buildActors();
    this.onResize = () => this.resize(container);
    addEventListener('resize', this.onResize);
    this.resize(container);
  }

  tile(x, y) { return this.map.tiles[y]?.[x] ?? 'T'; }
  // Painted tile art from the map editor (playtest only for now). A painted cell
  // replaces the procedural ground, trees, grass blades and flowers on that tile;
  // collision still comes from the tile code.
  hasArt(x, y) { const a = this.map.art; if (!a) return false; const i = y * this.W + x; return !!(a.layers.ground[i] || a.layers.detail[i] || a.layers.overhead[i]); }
  // 3D trees and tall grass stand on top of painted tiles unless the map turns that off.
  hide3d(x, y) { return this.map.art?.hide3d && this.hasArt(x, y); }
  drawArt(c, x, y) {
    const a = this.map.art, i = y * this.W + x;
    for (const l of ['ground', 'detail', 'overhead']) {
      const v = a.layers[l][i]; if (!v) continue;
      const [sid, col, row] = v.split(':'), s = a.sheets[sid];
      if (!s) continue;
      const step = s.tile + s.gap;
      c.drawImage(s.canvas, s.ox + col * step, s.oy + row * step, s.tile, s.tile, x * TILE_PX, y * TILE_PX, TILE_PX, TILE_PX);
    }
  }
  key(x, y) { return x + ',' + y; }

  resize(el) {
    const w = el.clientWidth, h = el.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep at least ~10 tiles visible across, so tall phone screens pull back.
    const fovH = 2 * Math.tan((this.camera.fov / 2) * Math.PI / 180);
    this.camDist = Math.max(21, 10 / (fovH * (w / h)));
    this.scene.fog.near = this.camDist + 8; this.scene.fog.far = this.camDist + 34;
    this.camera.updateProjectionMatrix();
  }

  // ── Ground: whole map painted once into a single texture ──
  buildGround() {
    const cv = document.createElement('canvas');
    cv.width = this.W * TILE_PX; cv.height = this.H * TILE_PX;
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = false;
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const t = this.tile(x, y), px = x * TILE_PX, py = y * TILE_PX;
      const base = t === ',' ? '#e6cf96' : t === '~' ? '#4f9be0' : (x + y) % 2 ? '#86cf6a' : '#8ad46e';
      c.fillStyle = base; c.fillRect(px, py, TILE_PX, TILE_PX);
      if (t === ',') { c.fillStyle = '#d4ba7e'; for (let i = 0; i < 4; i++) c.fillRect(px + rnd() * 14, py + rnd() * 14, 2, 1); }
      else if (t === '~') { c.fillStyle = '#7fbdf0'; c.fillRect(px + 2 + rnd() * 6, py + 4 + rnd() * 8, 5, 1); }
      else { c.fillStyle = '#6fb85a'; for (let i = 0; i < 3; i++) c.fillRect(px + rnd() * 14, py + rnd() * 13, 1, 2); }
      if (this.hasArt(x, y)) { this.drawArt(c, x, y); if (BLOCKED.has(t)) this.solid.add(this.key(x, y)); continue; }
      if (t === 'f') { for (const [fx, fy, col] of [[4, 4, '#ff7aa8'], [11, 6, '#fff3a0'], [6, 11, '#ffffff'], [12, 12, '#ff7aa8']]) { c.fillStyle = col; c.fillRect(px + fx, py + fy, 2, 2); c.fillStyle = '#f5c542'; c.fillRect(px + fx, py + fy, 1, 1); } }
      if (BLOCKED.has(t)) this.solid.add(this.key(x, y));
    }
    // Soft shoreline edges
    c.fillStyle = '#d9e8b0';
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (this.tile(x, y) !== '~' || this.hasArt(x, y)) continue;
      const px = x * TILE_PX, py = y * TILE_PX;
      if (this.tile(x, y - 1) !== '~') c.fillRect(px, py, TILE_PX, 2);
      if (this.tile(x, y + 1) !== '~') c.fillRect(px, py + TILE_PX - 2, TILE_PX, 2);
      if (this.tile(x - 1, y) !== '~') c.fillRect(px, py, 2, TILE_PX);
      if (this.tile(x + 1, y) !== '~') c.fillRect(px + TILE_PX - 2, py, 2, TILE_PX);
    }
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(this.W, this.H), new THREE.MeshLambertMaterial({ map: nearest(new THREE.CanvasTexture(cv)) }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(this.W / 2, 0, this.H / 2);
    this.scene.add(ground);
    // Big outer field so the edges don't look like the end of the world.
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshLambertMaterial({ color: '#5e9e4c' }));
    outer.rotation.x = -Math.PI / 2; outer.position.set(this.W / 2, -0.01, this.H / 2);
    this.scene.add(outer);
  }

  buildTrees() {
    const spots = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) if (this.tile(x, y) === 'T' && !this.hide3d(x, y)) spots.push([x, y]);
    // A ring of trees outside the map too.
    for (let x = -3; x < this.W + 3; x++) for (const y of [-1, -2, this.H, this.H + 1]) spots.push([x, y]);
    for (let y = 0; y < this.H; y++) for (const x of [-1, -2, -3, this.W, this.W + 1, this.W + 2]) spots.push([x, y]);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.16, 0.6, 6), new THREE.MeshLambertMaterial({ color: '#7a5233' }), spots.length);
    const canopyGeo = new THREE.ConeGeometry(0.62, 1.5, 7);
    const canopy = new THREE.InstancedMesh(canopyGeo, new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), spots.length * 2);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    let ci = 0;
    spots.forEach(([x, y], i) => {
      const h = 0.9 + ((x * 7 + y * 13) % 5) * 0.06;
      m.compose(p.set(x + 0.5, 0.3, y + 0.5), q.identity(), s.set(1, 1, 1)); trunk.setMatrixAt(i, m);
      for (const [yo, sc] of [[0.95, 1], [1.45, 0.72]]) {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (x * 0.7 + y * 1.3) % 6.28);
        m.compose(p.set(x + 0.5, yo * h + 0.1, y + 0.5), q, s.set(sc, sc * h * 0.9, sc)); canopy.setMatrixAt(ci, m);
        canopy.setColorAt(ci++, col.set((x + y) % 3 ? '#3f9a4f' : '#358a45').offsetHSL(0, 0, yo > 1 ? 0.06 : 0));
      }
    });
    this.scene.add(trunk, canopy);
  }

  buildGrass() {
    const cv = document.createElement('canvas'); cv.width = 16; cv.height = 16;
    const c = cv.getContext('2d');
    for (let i = 0; i < 9; i++) { const x = 1 + i * 1.7; c.fillStyle = i % 2 ? '#3f9c3c' : '#56b84a'; c.beginPath(); c.moveTo(x - 1.5, 16); c.lineTo(x + 0.5, 2 + (i % 3) * 2); c.lineTo(x + 2, 16); c.fill(); }
    const tex = nearest(new THREE.CanvasTexture(cv));
    const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
    const a = new THREE.PlaneGeometry(1, 0.55); a.translate(0, 0.27, 0);
    const spots = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) if (this.tile(x, y) === 'g' && !this.hide3d(x, y)) spots.push([x, y]);
    const mesh = new THREE.InstancedMesh(a, mat, spots.length * 2);
    const m = new THREE.Matrix4();
    spots.forEach(([x, y], i) => {
      m.makeTranslation(x + 0.5, 0, y + 0.3); mesh.setMatrixAt(i * 2, m);
      m.makeTranslation(x + 0.5, 0, y + 0.8); mesh.setMatrixAt(i * 2 + 1, m);
    });
    this.scene.add(mesh);
  }

  buildBuildings() {
    for (const b of this.map.buildings) {
      const g = new THREE.Group();
      const wallMat = new THREE.MeshLambertMaterial({ color: b.wall });
      const body = new THREE.Mesh(new THREE.BoxGeometry(b.w - 0.1, b.h, b.d - 0.1), wallMat);
      body.position.y = b.h / 2; g.add(body);
      // Gable roof from an extruded triangle.
      const shape = new THREE.Shape([new THREE.Vector2(-b.d / 2 - 0.25, 0), new THREE.Vector2(b.d / 2 + 0.25, 0), new THREE.Vector2(0, 1.2)]);
      const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: b.w + 0.3, bevelEnabled: false });
      roofGeo.translate(0, 0, -(b.w + 0.3) / 2);
      const roof = new THREE.Mesh(roofGeo, new THREE.MeshLambertMaterial({ color: b.roof, flatShading: true }));
      roof.rotation.y = Math.PI / 2; roof.position.y = b.h; g.add(roof);
      const front = b.d / 2 - 0.04;
      const doorX = b.door[0] + 0.5 - (b.x + b.w / 2);
      const door = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 1.05), new THREE.MeshLambertMaterial({ color: b.sign === 'care' ? '#7fd0ff' : '#7a4c2c' }));
      door.position.set(doorX, 0.53, front); g.add(door);
      const winMat = new THREE.MeshLambertMaterial({ color: '#bfe6ff', emissive: '#30506a' });
      for (let wx = -b.w / 2 + 0.9; wx < b.w / 2 - 0.5; wx += 1.3) {
        if (Math.abs(wx - doorX) < 0.9) continue;
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.5), winMat); win.position.set(wx, b.h * 0.58, front); g.add(win);
      }
      if (b.sign === 'care') {
        const cv = document.createElement('canvas'); cv.width = 32; cv.height = 16; const c = cv.getContext('2d');
        c.fillStyle = '#e2474b'; c.fillRect(0, 0, 32, 16); c.fillStyle = '#fff'; c.fillRect(13, 3, 6, 10); c.fillRect(10, 6, 12, 4);
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), new THREE.MeshBasicMaterial({ map: nearest(new THREE.CanvasTexture(cv)) }));
        sign.position.set(doorX, b.h - 0.35, front + 0.01); g.add(sign);
      }
      g.position.set(b.x + b.w / 2, 0, b.y + b.d / 2);
      this.scene.add(g);
      for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) this.solid.add(this.key(x, y));
      this.doors.set(this.key(...b.door), b);
    }
    // Signs as little 3D posts
    for (const k of Object.keys(this.map.signs)) {
      const [x, y] = k.split(',').map(Number);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 0.1), new THREE.MeshLambertMaterial({ color: '#7a5233' }));
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.45, 0.08), new THREE.MeshLambertMaterial({ color: '#c89a5e' }));
      post.position.set(x + 0.5, 0.3, y + 0.5); board.position.set(x + 0.5, 0.65, y + 0.55);
      this.scene.add(post, board);
    }
  }

  // ── Characters ──
  makeCharacter(look, x, y, dir, spriteRef) {
    const { canvas: sheet, fw, fh } = characterSheet(look, spriteRef);
    const tex = nearest(new THREE.CanvasTexture(sheet));
    tex.repeat.set(1 / 3, 1 / 4);
    // Keep width at one tile; taller frames (e.g. 16x32) stand taller.
    const sprite = this.billboard(tex, 1, fh / fw);
    const shadow = this.blobShadow(0.32);
    this.scene.add(sprite, shadow);
    const ch = { sprite, shadow, tex, x, y, dir, fx: x, fy: y, moving: false, t: 0, frame: 0, walkPhase: 0, sheetImg: sheet };
    this.placeCharacter(ch);
    return ch;
  }

  // Upright camera-facing card, tilted back slightly and stretched so it
  // doesn't look squashed from the high camera, and never leans into walls.
  billboard(tex, w, h) {
    const geo = new THREE.PlaneGeometry(w, h * 1.3); geo.translate(0, (h * 1.3) / 2, 0);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: false }));
    mesh.rotation.x = -0.28;
    return mesh;
  }

  blobShadow(r) {
    if (!this._shadowGeo) {
      this._shadowGeo = new THREE.CircleGeometry(1, 16); this._shadowGeo.rotateX(-Math.PI / 2);
      this._shadowMat = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.22, depthWrite: false });
    }
    const m = new THREE.Mesh(this._shadowGeo, this._shadowMat); m.scale.set(r, 1, r * 0.7);
    return m;
  }

  setFrame(ch, frame) {
    const row = DIRS.indexOf(ch.dir);
    ch.tex.offset.set(frame / 3, 1 - (row + 1) / 4);
  }

  placeCharacter(ch) {
    ch.sprite.position.set(ch.fx + 0.5, 0.01, ch.fy + 0.55);
    ch.shadow.position.set(ch.fx + 0.5, 0.02, ch.fy + 0.6);
    this.setFrame(ch, 0);
  }

  buildActors() {
    for (const n of this.map.npcs) this.actors.push({ ...n, kind: 'npc', ch: this.makeCharacter(n.look, n.x, n.y, n.dir, n.sprite) });
    for (const tr of this.map.trainers) this.actors.push({ ...tr, kind: 'trainer', ch: this.makeCharacter(tr.look, tr.x, tr.y, tr.dir, tr.sprite) });
    for (const a of this.actors) this.solid.add(this.key(a.x, a.y));
  }

  spawnPlayer(look, x, y, dir) {
    if (this.player) { this.scene.remove(this.player.sprite, this.player.shadow); }
    this.player = this.makeCharacter(look, x, y, dir);
    this.snapCamera();
  }

  isFree(x, y) { return !this.solid.has(this.key(x, y)) && x >= 0 && y >= 0 && x < this.W && y < this.H; }

  // Try to start a step. Returns 'moved' | 'turned' | 'blocked' | {door}
  tryMove(dir) {
    const p = this.player;
    if (p.moving) return null;
    if (p.dir !== dir) { p.dir = dir; this.setFrame(p, 0); p.turnTimer = 0.09; return 'turned'; }
    if (p.turnTimer > 0) return null;
    const [dx, dy] = DIR_VEC[dir], nx = p.x + dx, ny = p.y + dy;
    const door = this.doors.get(this.key(nx, ny));
    if (door && dir === 'up') return { door };
    if (!this.isFree(nx, ny)) return 'blocked';
    p.moving = true; p.t = 0; p.walkPhase++; p.from = [p.x, p.y]; p.x = nx; p.y = ny;
    return 'moved';
  }

  facingTile() { const [dx, dy] = DIR_VEC[this.player.dir]; return [this.player.x + dx, this.player.y + dy]; }
  actorAt(x, y) { return this.actors.find((a) => a.x === x && a.y === y); }

  // Show a creature sprite in the world (for wild encounters & sent-out creatures).
  showCreature(speciesId, x, y, scale = 1.3) {
    const tex = nearest(new THREE.CanvasTexture(creatureSpriteSync(speciesId)));
    const s = this.billboard(tex, 1, 1); s.scale.set(0.01, 0.01, 1);
    s.position.set(x + 0.5, 0.02, y + 0.6);
    const shadow = this.blobShadow(0.4); shadow.position.set(x + 0.5, 0.02, y + 0.62);
    this.scene.add(s, shadow);
    const e = { s, shadow, scale, t: 0 };
    this.extras.push(e);
    return () => { this.scene.remove(s, shadow); tex.dispose(); s.material.dispose(); s.geometry.dispose(); this.extras.splice(this.extras.indexOf(e), 1); };
  }

  // Exclamation bubble above a character.
  exclaim(ch, seconds = 0.8) {
    const cv = document.createElement('canvas'); cv.width = 12; cv.height = 14; const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(1, 0, 10, 12); c.fillStyle = '#1d1d28'; c.fillRect(5, 2, 2, 6); c.fillRect(5, 9, 2, 2);
    c.strokeStyle = '#1d1d28'; c.strokeRect(1.5, 0.5, 9, 11);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: nearest(new THREE.CanvasTexture(cv)), depthTest: false }));
    s.scale.set(0.5, 0.58, 1); s.center.set(0.5, 0); s.renderOrder = 10;
    s.position.set(ch.fx + 0.5, 1.75, ch.fy + 0.4);
    this.scene.add(s);
    return new Promise((r) => setTimeout(() => { this.scene.remove(s); r(); }, seconds * 1000));
  }

  // Walk a character one tile toward a target (used by trainers approaching you).
  async walkTo(actor, x, y) {
    const ch = actor.ch;
    this.solid.delete(this.key(actor.x, actor.y));
    while (ch.x !== x || ch.y !== y) {
      const dx = Math.sign(x - ch.x), dy = Math.sign(y - ch.y);
      ch.dir = dx > 0 ? 'right' : dx < 0 ? 'left' : dy > 0 ? 'down' : 'up';
      ch.from = [ch.x, ch.y]; ch.x += dx; ch.y += dy; ch.moving = true; ch.t = 0; ch.walkPhase++;
      await new Promise((r) => { ch.onArrive = r; });
    }
    actor.x = x; actor.y = y;
    this.solid.add(this.key(x, y));
  }

  stepCharacter(ch, dt) {
    if (ch.turnTimer > 0) ch.turnTimer -= dt;
    if (!ch.moving) return false;
    ch.t += dt;
    const k = Math.min(1, ch.t / STEP_TIME);
    ch.fx = ch.from[0] + (ch.x - ch.from[0]) * k;
    ch.fy = ch.from[1] + (ch.y - ch.from[1]) * k;
    let arrived = false;
    if (k >= 1) { ch.moving = false; arrived = true; ch.fx = ch.x; ch.fy = ch.y; }
    const frame = ch.moving && k < 0.6 ? (ch.walkPhase % 2 ? 1 : 2) : 0;
    ch.sprite.position.set(ch.fx + 0.5, 0.01, ch.fy + 0.55);
    ch.shadow.position.set(ch.fx + 0.5, 0.02, ch.fy + 0.6);
    this.setFrame(ch, frame);
    if (arrived && ch.onArrive) { const f = ch.onArrive; ch.onArrive = null; f(); }
    return arrived;
  }

  snapCamera() { this.camTarget = new THREE.Vector3(this.player.fx + 0.5, 0, this.player.fy + 0.5); this.updateCamera(1); }

  updateCamera(lerp) {
    const p = this.player, t = new THREE.Vector3(p.fx + 0.5, 0, p.fy + 0.5);
    // Keep the camera inside the map a bit so the edge doesn't dominate.
    t.x = Math.max(7, Math.min(this.W - 7, t.x));
    t.z = Math.max(4, Math.min(this.H - 5, t.z));
    this.camTarget.lerp(t, lerp);
    const d = this.camDist;
    this.camera.position.set(this.camTarget.x, d * 0.78, this.camTarget.z + d * 0.62);
    this.camera.lookAt(this.camTarget.x, 0.4, this.camTarget.z);
  }

  // Called every frame. Returns the player tile if the player just finished a step.
  update(dt) {
    let arrivedAt = null;
    if (this.player && this.stepCharacter(this.player, dt)) arrivedAt = [this.player.x, this.player.y];
    for (const a of this.actors) {
      if (this.stepCharacter(a.ch, dt)) { /* actor moved */ }
    }
    for (const e of this.extras) {
      e.t += dt;
      const k = Math.min(1, e.t / 0.25), bounce = 1 + Math.sin(Math.min(1, e.t / 0.4) * Math.PI) * 0.15;
      e.s.scale.set(e.scale * k * bounce, e.scale * k * bounce, e.scale);
      e.s.position.y = 0.02 + Math.abs(Math.sin(e.t * 4)) * 0.06;
    }
    if (this.player) this.updateCamera(Math.min(1, dt * 8));
    this.renderer.render(this.scene, this.camera);
    return arrivedAt;
  }
}
