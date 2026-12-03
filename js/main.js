// ─────────────────────────────────────────────────────────────
// Game glue: title screen, overworld loop, dialogs, menus, save/load.
// ─────────────────────────────────────────────────────────────
import { Overworld } from './world/overworld.js';
import { BattleUI } from './battle/ui.js';
import { input, bindTouchControls } from './input.js';
import { createMonster, startBattle, healMonster, stats, nameOf, expForLevel, MOVES, CREATURES, TYPES } from './battle/engine.js';
import { ENCOUNTERS, STARTERS } from './data/creatures.js';
import { MAP, TEST_MODE } from './world/map.js';
import { TEST_INFO, BUILD } from './world/testmap.js';
import { creatureSprite, PLAYER_LOOKS, trainerSheet, TRAINER_FRAME } from './sprites.js';

// Playtesting an editor map uses its own save slot, so your real save is untouched.
const SAVE_KEY = TEST_MODE ? 'pocket-pals-save-testmap' : 'pocket-pals-save-v1';
const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const game = { state: null, mode: 'title' };
window.game = game; // handy for debugging from the browser console

// ── Save / load (localStorage; survives reloads in the same browser) ──
function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(game.state)); return true; } catch { return false; }
}
function load() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; }
}

// ── Dialog box ──
function say(lines, opts = {}) {
  lines = Array.isArray(lines) ? lines : [lines];
  const box = $('#dialog'), p = box.querySelector('p');
  const prevMode = game.mode; game.mode = 'dialog';
  box.hidden = false; box.querySelector('.choices').innerHTML = '';
  return new Promise(async (resolve) => {
    for (const line of lines) {
      p.textContent = '';
      let skip = false;
      const off = input.on('a', () => { skip = true; });
      const tap = () => { skip = true; };
      box.addEventListener('pointerdown', tap);
      for (let i = 1; i <= line.length && !skip; i++) { p.textContent = line.slice(0, i); await wait(16); }
      p.textContent = line; skip = false;
      box.classList.add('more');
      while (!skip) await wait(30);
      box.classList.remove('more');
      off(); box.removeEventListener('pointerdown', tap);
      await wait(60);
    }
    if (!opts.keepOpen) box.hidden = true;
    game.mode = prevMode === 'dialog' ? 'world' : prevMode;
    resolve();
  });
}

function ask(question, options) {
  const box = $('#dialog'), ch = box.querySelector('.choices');
  const prevMode = game.mode; game.mode = 'dialog';
  box.hidden = false; box.querySelector('p').textContent = question;
  ch.innerHTML = options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('');
  return new Promise((resolve) => {
    ch.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      ch.innerHTML = ''; box.hidden = true; game.mode = prevMode; resolve(+b.dataset.i);
    };
  });
}

function askName(question, placeholder) {
  const box = $('#dialog'), ch = box.querySelector('.choices');
  const prevMode = game.mode; game.mode = 'dialog';
  box.hidden = false; box.querySelector('p').textContent = question;
  ch.innerHTML = `<form class="namef"><input maxlength="12" placeholder="${esc(placeholder)}" autocomplete="off"><button>OK</button></form>`;
  const inp = ch.querySelector('input'); setTimeout(() => inp.focus(), 50);
  return new Promise((resolve) => {
    ch.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const v = inp.value.trim();
      ch.innerHTML = ''; box.hidden = true; game.mode = prevMode; resolve(v || null);
    };
  });
}

// ── Title / new game ──
async function drawSpriteInto(cv, species) {
  const img = await creatureSprite(species);
  cv.width = img.width; cv.height = img.height;
  const c = cv.getContext('2d'); c.imageSmoothingEnabled = false; c.drawImage(img, 0, 0);
}

function titleScreen() {
  const el = $('#title'), saved = load();
  el.hidden = false;
  el.innerHTML = `
    <div class="title-card">
      <div class="logo"><span>Pocket</span><span>Pals</span></div>
      <p class="sub">A little adventure for two (or three)</p>
      <div class="title-mons">${STARTERS.map((s) => `<canvas data-sp="${s}"></canvas>`).join('')}</div>
      <div class="title-btns">
        ${saved ? `<button class="big" data-act="continue">Continue <small>${esc(saved.name)} · ${saved.party.length} pal${saved.party.length > 1 ? 's' : ''}</small></button>` : ''}
        <button class="big ${saved ? 'ghost' : ''}" data-act="new">New game</button>
      </div>
    </div>`;
  el.querySelectorAll('canvas[data-sp]').forEach((cv) => drawSpriteInto(cv, cv.dataset.sp));
  el.onclick = async (e) => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'continue') { game.state = saved; if (TEST_MODE) game.state.pos = { ...MAP.start }; el.hidden = true; enterWorld(); }
    if (act === 'new') {
      if (saved) {
        const ok = await confirmBox('Start over? Your current save will be replaced.');
        if (!ok) return;
      }
      newGameScreen();
    }
  };
}

function confirmBox(text) {
  return new Promise((resolve) => {
    const d = document.createElement('div'); d.className = 'confirm';
    d.innerHTML = `<div><p>${esc(text)}</p><button data-v="0">Cancel</button><button data-v="1" class="danger">Start over</button></div>`;
    document.body.appendChild(d);
    d.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; d.remove(); resolve(b.dataset.v === '1'); };
  });
}

function newGameScreen() {
  const el = $('#title');
  let look = 0, starter = null;
  el.innerHTML = `
    <form class="newgame">
      <h2>Who's adventuring?</h2>
      <label>Your name <input name="name" maxlength="12" required autocomplete="off" placeholder="Name"></label>
      <div class="looks">${PLAYER_LOOKS.map((_, i) => `<button type="button" data-look="${i}" class="${i ? '' : 'on'}"><canvas></canvas></button>`).join('')}</div>
      <h2>Pick your first pal</h2>
      <div class="starters">${STARTERS.map((s) => {
        const sp = CREATURES[s];
        return `<button type="button" data-st="${s}"><canvas data-sp="${s}"></canvas><b>${sp.name}</b>${sp.types.map((t) => `<span class="type" style="--tc:${TYPES[t].color}">${TYPES[t].name}</span>`).join('')}</button>`;
      }).join('')}</div>
      <button class="big" type="submit" disabled>Start adventure</button>
    </form>`;
  el.querySelectorAll('canvas[data-sp]').forEach((cv) => drawSpriteInto(cv, cv.dataset.sp));
  el.querySelectorAll('.looks canvas').forEach((cv, i) => {
    const sheet = trainerSheet(PLAYER_LOOKS[i]);
    cv.width = TRAINER_FRAME.w; cv.height = TRAINER_FRAME.h;
    cv.getContext('2d').drawImage(sheet, 0, 0, TRAINER_FRAME.w, TRAINER_FRAME.h, 0, 0, TRAINER_FRAME.w, TRAINER_FRAME.h);
  });
  const form = el.querySelector('form'), go = form.querySelector('[type=submit]');
  const check = () => { go.disabled = !(starter && form.name.value.trim()); };
  form.name.oninput = check;
  form.onclick = (e) => {
    const lb = e.target.closest('[data-look]'), sb = e.target.closest('[data-st]');
    if (lb) { look = +lb.dataset.look; form.querySelectorAll('[data-look]').forEach((b) => b.classList.toggle('on', b === lb)); }
    if (sb) { starter = sb.dataset.st; form.querySelectorAll('[data-st]').forEach((b) => b.classList.toggle('on', b === sb)); check(); }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    game.state = {
      name: form.name.value.trim(), look,
      party: [createMonster(starter, 5)], storage: [],
      bag: { orb: 5, potion: 3 },
      pos: { ...MAP.start }, flags: {}, created: Date.now(),
    };
    save();
    el.hidden = true;
    enterWorld(true);
  };
}

// ── Overworld ──
let ow, battleUI, last = performance.now();

async function enterWorld(fresh) {
  if (!ow) {
    ow = new Overworld($('#world'));
    battleUI = new BattleUI($('#battle'));
    requestAnimationFrame(loop);
  }
  const s = game.state;
  ow.spawnPlayer(PLAYER_LOOKS[s.look] || PLAYER_LOOKS[0], s.pos.x, s.pos.y, s.pos.dir);
  for (const a of ow.actors) if (a.kind === 'trainer' && s.flags['beat_' + a.id]) a.beaten = true;
  $('#hud').hidden = false;
  game.mode = 'world';
  if (fresh) {
    await say([`Welcome to Willowby, ${s.name}!`, `You and ${nameOf(s.party[0])} are about to start your adventure.`, 'Tall grass to the north is full of wild creatures. Try catching some with Capture Orbs!']);
  }
}

function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (ow?.player) {
    if (game.mode === 'world' && !ow.player.moving) {
      const d = input.dir();
      if (d) {
        const r = ow.tryMove(d);
        if (r && r.door) enterDoor(r.door);
      }
    }
    const arrived = ow.update(dt);
    if (arrived) onStep(...arrived);
  }
  requestAnimationFrame(loop);
}

function syncPos() { const p = ow.player; game.state.pos = { x: p.x, y: p.y, dir: p.dir }; }

async function onStep(x, y) {
  syncPos();
  if (game.mode !== 'world') return;
  // Trainers spot you
  for (const a of ow.actors) {
    if (a.kind !== 'trainer' || a.beaten) continue;
    const v = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[a.dir];
    for (let i = 1; i <= a.sight; i++) {
      const tx = a.x + v[0] * i, ty = a.y + v[1] * i;
      if (tx === x && ty === y) return trainerBattle(a, true);
      if (!ow.isFree(tx, ty)) break;
    }
  }
  if (ow.tile(x, y) === 'g' && Math.random() < MAP.encounterRate) wildEncounter(x, y);
}

function pickWild() {
  const table = ENCOUNTERS[MAP.encounterTable];
  let r = Math.random() * table.reduce((a, e) => a + e[3], 0);
  for (const [id, lo, hi, w] of table) if ((r -= w) <= 0) return createMonster(id, lo + Math.floor(Math.random() * (hi - lo + 1)));
  return createMonster(table[0][0], table[0][1]);
}

function freeSpotNear(x, y, prefer) {
  const dirs = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const order = [prefer, 'left', 'right', 'up', 'down'].filter(Boolean);
  const p = ow.player;
  for (const d of order) {
    const [dx, dy] = dirs[d], nx = x + dx, ny = y + dy;
    if (ow.isFree(nx, ny) && !(nx === p.x && ny === p.y)) return [nx, ny];
  }
  return [x, y - 1];
}

async function battleTransition() {
  const f = $('#fade'); f.className = 'flash'; await wait(650); f.className = '';
}

function leadIndex() { return game.state.party.findIndex((m) => m.hp > 0); }

// Shows both creatures out in the overworld (so others can watch later in co-op)
function showBattleInWorld(foeSpecies, fx, fy) {
  const p = ow.player, lead = game.state.party[leadIndex()];
  const [mx, my] = freeSpotNear(p.x, p.y, { up: 'down', down: 'up', left: 'right', right: 'left' }[p.dir]);
  const rmFoe = ow.showCreature(foeSpecies, fx, fy);
  const rmMine = lead ? ow.showCreature(lead.species, mx, my, 1.1) : () => {};
  return () => { rmFoe(); rmMine(); };
}

async function wildEncounter(x, y) {
  game.mode = 'cutscene'; input.clear();
  const foe = pickWild();
  const [fx, fy] = freeSpotNear(x, y, ow.player.dir);
  const cleanup = showBattleInWorld(foe.species, fx, fy);
  await ow.exclaim(ow.player, 0.7);
  await runBattle({ kind: 'wild', foeParty: [foe] }, cleanup);
}

async function trainerBattle(a, spotted) {
  game.mode = 'cutscene'; input.clear();
  if (spotted) {
    await ow.exclaim(a.ch, 0.8);
    const p = ow.player, v = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[a.dir];
    await ow.walkTo(a, p.x - v[0], p.y - v[1]);
  }
  ow.player.dir = { up: 'down', down: 'up', left: 'right', right: 'left' }[a.ch.dir];
  ow.setFrame(ow.player, 0);
  await say(a.before);
  game.mode = 'cutscene';
  const foeParty = a.party.map(([id, lvl]) => createMonster(id, lvl));
  const [fx, fy] = freeSpotNear(a.x, a.y, a.ch.dir === 'left' || a.ch.dir === 'right' ? 'up' : 'left');
  const cleanup = showBattleInWorld(foeParty[0].species, fx, fy);
  await wait(500);
  const outcome = await runBattle({ kind: 'trainer', foeParty, trainerName: a.name }, cleanup);
  if (outcome === 'win') { a.beaten = true; game.state.flags['beat_' + a.id] = true; save(); await say(a.after); }
}

async function runBattle(opts, cleanup) {
  const s = game.state;
  if (leadIndex() < 0) { cleanup(); game.mode = 'world'; return; }
  await battleTransition();
  $('#hud').hidden = true; $('#touch').classList.add('off');
  game.mode = 'battle';
  const b = startBattle({ ...opts, playerParty: s.party });
  const outcome = await battleUI.run(b, game);
  cleanup();
  $('#hud').hidden = false; $('#touch').classList.remove('off');
  game.mode = 'world';
  if (outcome === 'caught') {
    const mon = b.sides.foe.party[0];
    const nick = await askName(`Give ${nameOf(mon)} a nickname?`, CREATURES[mon.species].name);
    if (nick) mon.nickname = nick;
    if (s.party.length < 6) { s.party.push(mon); }
    else { s.storage.push(mon); await say(`${nameOf(mon)} was sent to storage.`); }
  }
  if (outcome === 'lose') {
    s.party.forEach(healMonster);
    const h = MAP.healSpot;
    ow.spawnPlayer(PLAYER_LOOKS[s.look], h.x, h.y, h.dir);
    syncPos();
    await say('Your team was patched up at the Care Center. Be careful out there!');
  }
  save();
  return outcome;
}

async function enterDoor(b) {
  game.mode = 'cutscene'; input.clear();
  const s = game.state;
  if (b.id === 'center') {
    await say(['Welcome to the Care Center!', 'Let me take care of your team...']);
    s.party.forEach(healMonster);
    const gave = s.bag.orb < 10 || s.bag.potion < 5;
    s.bag.orb = Math.max(s.bag.orb, 10); s.bag.potion = Math.max(s.bag.potion, 5);
    await say(['Your team is fully healed!', ...(gave ? ['I topped up your Capture Orbs and Potions, too.'] : []), 'Come back any time!']);
    save();
  } else if (b.id === 'home') {
    await say(['Home sweet home.', 'You take a quick rest with your team...']);
    s.party.forEach(healMonster); save();
    await say('Everyone feels refreshed!');
  } else if (b.id === 'lab') {
    await say(['The Lab is closed today.', 'A note says: "Creature care and minigames coming soon!"']);
  } else {
    await say("Nobody's home.");
  }
  game.mode = 'world';
}

async function interact() {
  if (game.mode !== 'world' || ow.player.moving) return;
  const [x, y] = ow.facingTile();
  const sign = MAP.signs[x + ',' + y];
  if (sign) return say(sign);
  const a = ow.actorAt(x, y);
  if (a) {
    a.ch.dir = { up: 'down', down: 'up', left: 'right', right: 'left' }[ow.player.dir];
    ow.setFrame(a.ch, 0);
    if (a.kind === 'trainer') return a.beaten ? say(a.after) : trainerBattle(a, false);
    return say(a.text);
  }
}

// ── Pause menu ──
function openMenu() {
  if (game.mode !== 'world') return;
  game.mode = 'menu';
  const m = $('#menu'); m.hidden = false;
  renderMenu('team');
}
function closeMenu() { $('#menu').hidden = true; game.mode = 'world'; }

function renderMenu(tab) {
  const m = $('#menu'), s = game.state;
  const tabs = [['team', 'Team'], ['bag', 'Bag'], ['save', 'Save']];
  let body = '';
  if (tab === 'team') {
    body = `<div class="cards">${s.party.map((mon, i) => {
      const st = stats(mon), sp = CREATURES[mon.species];
      const lo = expForLevel(mon.level), hi = expForLevel(mon.level + 1);
      const f = mon.hp / st.hp;
      return `<article class="card">
        <canvas data-sp="${mon.species}"></canvas>
        <div class="ci">
          <h4>${esc(nameOf(mon))} <small>Lv. ${mon.level}</small></h4>
          <div>${sp.types.map((t) => `<span class="type" style="--tc:${TYPES[t].color}">${TYPES[t].name}</span>`).join('')}${mon.nickname ? `<small class="spn">${sp.name}</small>` : ''}</div>
          <div class="bar"><i style="width:${f * 100}%" data-lvl="${f > 0.5 ? 'hi' : f > 0.2 ? 'mid' : 'lo'}"></i></div>
          <small>HP ${mon.hp}/${st.hp} · Exp to next level: ${hi - mon.exp}</small>
          <div class="exp"><i style="width:${((mon.exp - lo) / (hi - lo)) * 100}%"></i></div>
          <ul class="mvs">${mon.moves.map((mv) => { const d = MOVES[mv.id]; return `<li style="--tc:${TYPES[d.type].color}">${esc(d.name)}<span>${mv.pp}/${d.pp}</span></li>`; }).join('')}</ul>
          <small class="stats">Atk ${st.atk} · Def ${st.def} · SpA ${st.spa} · SpD ${st.spd} · Spe ${st.spe}</small>
          ${i ? `<button data-lead="${i}">Make lead</button>` : '<span class="lead-tag">Lead</span>'}
        </div></article>`;
    }).join('')}</div>${s.storage.length ? `<p class="note">${s.storage.length} more in storage.</p>` : ''}`;
  } else if (tab === 'bag') {
    body = `<ul class="baglist"><li><span class="item-ic orb"></span>Capture Orb<b>×${s.bag.orb}</b></li><li><span class="item-ic potion"></span>Potion<b>×${s.bag.potion}</b></li></ul>
      <p class="note">Visit the Care Center (red roof) to heal and top up supplies.</p>`;
  } else {
    body = `<p>${esc(s.name)} · ${s.party.length} pal${s.party.length > 1 ? 's' : ''} on the team</p>
      <button class="big" data-save>Save now</button><p class="note" id="saved-msg">The game also saves after every battle and heal.</p>
      <button class="ghost" data-title>Back to title</button>`;
  }
  m.innerHTML = `<div class="menu-box"><nav>${tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}<button data-close class="x" aria-label="Close">✕</button></nav><div class="menu-body">${body}</div></div>`;
  m.querySelectorAll('canvas[data-sp]').forEach((cv) => drawSpriteInto(cv, cv.dataset.sp));
  m.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) { if (e.target === m) closeMenu(); return; }
    if (b.dataset.tab) renderMenu(b.dataset.tab);
    if (b.hasAttribute('data-close')) closeMenu();
    if (b.dataset.lead) { const [mon] = s.party.splice(+b.dataset.lead, 1); s.party.unshift(mon); save(); renderMenu('team'); }
    if (b.hasAttribute('data-save')) { $('#saved-msg').textContent = save() ? 'Saved!' : "Couldn't save in this browser."; }
    if (b.hasAttribute('data-title')) { save(); location.reload(); }
  };
}

// ── Wire up ──
input.on('a', () => { if (game.mode === 'world') interact(); });
input.on('menu', () => { if (game.mode === 'world') openMenu(); else if (game.mode === 'menu') closeMenu(); });
input.on('b', () => { if (game.mode === 'menu') closeMenu(); });
bindTouchControls($('#touch'));
$('#hud .menu-btn').addEventListener('click', () => openMenu());
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch-ui');
titleScreen();
game.debug = { wildEncounter: () => wildEncounter(ow.player.x, ow.player.y), heal: () => game.state.party.forEach(healMonster) };

// ── Playtest banner: shows what the game got from the map editor ──
if (TEST_MODE) {
  const i = TEST_INFO, b = document.createElement('div');
  b.style.cssText = 'position:fixed;left:8px;top:8px;z-index:50;max-width:min(420px,70vw);padding:6px 10px;border-radius:8px;font:600 12px/1.35 system-ui,sans-serif;color:#fff;background:#2b2350e6;pointer-events:auto';
  b.innerHTML = !i.found
    ? `⚠ Playtest (build ${BUILD}): no editor map found in this browser. Press ▶ Playtest in the editor, and refresh both tabs if you just updated.`
    : `▶ Playtest (build ${BUILD}): <b>${esc(i.name || '')}</b> · ${i.painted} painted tile(s) from ${i.sheets} sheet(s)${i.db ? ' · Database from editor' : ''}`
      + (i.missingSheets.length ? `<br>⚠ Missing sheet images: ${esc(i.missingSheets.join(', '))}` : '')
      + (i.found && !i.painted ? '<br>No art painted on Ground/Detail/Overhead (Logic only).' : '');
  b.title = 'Tap to hide'; b.onclick = () => b.remove();
  document.body.appendChild(b);
}
