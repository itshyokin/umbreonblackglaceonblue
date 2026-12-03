// ─────────────────────────────────────────────────────────────
// Battle screen (2D for now). Plays back engine events with simple
// CSS animations. The 3D battle view can replace the .arena later
// without touching the engine or the menus.
// ─────────────────────────────────────────────────────────────
import { resolveTurn, forcedSwitch, active, stats, nameOf, expForLevel, learnMove, CREATURES, MOVES, TYPES } from './engine.js';
import { effectiveness } from '../data/types.js';
import { creatureSprite } from '../sprites.js';
import { input } from '../input.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class BattleUI {
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      <div class="arena">
        <div class="plat foe"></div><div class="plat me"></div>
        <canvas class="mon foe"></canvas><canvas class="mon me"></canvas>
        <div class="fx"></div>
      </div>
      <div class="info foe"><div class="nm"><b></b><span class="lv"></span></div><div class="bar"><i></i></div></div>
      <div class="info me"><div class="nm"><b></b><span class="lv"></span></div><div class="bar"><i></i></div><div class="hpnum"></div><div class="exp"><i></i></div></div>
      <div class="msg"><p></p></div>
      <div class="cmds" hidden></div>
      <div class="panel" hidden></div>`;
    this.$ = (s) => root.querySelector(s);
    this.msgEl = this.$('.msg p');
    root.querySelector('.msg').addEventListener('pointerdown', () => this.skip?.());
    input.on('a', () => { if (!this.root.hidden) this.skip?.(); });
    input.on('b', () => { if (!this.root.hidden) this.back?.(); });
  }

  // ── Public: run a whole battle, resolves with the outcome ──
  async run(b, game) {
    this.b = b; this.game = game;
    this.root.hidden = false; this.root.classList.remove('out'); this.root.classList.add('in');
    this.$('.mon.foe').className = 'mon foe'; this.$('.mon.me').className = 'mon me hidden';
    this.$('.info.me').classList.add('hidden');
    await this.drawSide('foe'); this.setInfo('foe');
    await wait(450);
    const foe = active(b, 'foe');
    await this.say(b.kind === 'wild' ? `A wild ${nameOf(foe)} appeared!` : `${b.trainerName} sent out ${nameOf(foe)}!`);
    await this.drawSide('me'); this.setInfo('me');
    this.$('.mon.me').classList.remove('hidden'); this.$('.mon.me').classList.add('sendout');
    this.$('.info.me').classList.remove('hidden');
    await this.say(`Go, ${nameOf(active(b, 'player'))}!`);

    while (!b.over) {
      const action = await this.chooseAction();
      if (!action) continue;
      await this.play(resolveTurn(b, action));
    }
    await wait(300);
    this.root.classList.add('out');
    await wait(350);
    this.root.hidden = true;
    return b.outcome;
  }

  // ── Drawing ──
  async drawSide(side) {
    const mon = active(this.b, side === 'me' ? 'player' : 'foe');
    const img = await creatureSprite(mon.species, side === 'me');
    const cv = this.$(`.mon.${side}`);
    cv.width = img.width; cv.height = img.height;
    const c = cv.getContext('2d'); c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, cv.width, cv.height);
    const flip = side === 'me' && !CREATURES[mon.species].sprite.backPng;
    if (flip) { c.save(); c.translate(cv.width, 0); c.scale(-1, 1); }
    c.drawImage(img, 0, 0);
    if (flip) c.restore();
  }

  setInfo(side, hpOverride) {
    const mon = active(this.b, side === 'me' ? 'player' : 'foe');
    const box = this.$(`.info.${side}`);
    const max = stats(mon).hp, hp = hpOverride ?? mon.hp;
    box.querySelector('b').textContent = nameOf(mon);
    box.querySelector('.lv').textContent = 'Lv. ' + mon.level;
    this.setBar(box.querySelector('.bar i'), hp / max);
    if (side === 'me') {
      box.querySelector('.hpnum').textContent = `${hp} / ${max}`;
      const lo = expForLevel(mon.level), hi = expForLevel(mon.level + 1);
      box.querySelector('.exp i').style.width = Math.min(100, ((mon.exp - lo) / (hi - lo)) * 100) + '%';
    }
  }

  setBar(el, frac) {
    el.style.width = Math.max(0, frac * 100) + '%';
    el.dataset.lvl = frac > 0.5 ? 'hi' : frac > 0.2 ? 'mid' : 'lo';
  }

  async animateHp(side, to, max) {
    const box = this.$(`.info.${side}`), bar = box.querySelector('.bar i');
    const from = parseFloat(bar.style.width) / 100 * max;
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      const v = Math.round(from + (to - from) * (i / steps));
      this.setBar(bar, v / max);
      if (side === 'me') box.querySelector('.hpnum').textContent = `${v} / ${max}`;
      await wait(22);
    }
  }

  // Typewriter text; tap / A skips ahead.
  async say(text) {
    const el = this.msgEl;
    el.textContent = '';
    let done = false;
    this.skip = () => { done = true; };
    for (let i = 1; i <= text.length && !done; i++) { el.textContent = text.slice(0, i); await wait(14); }
    el.textContent = text;
    done = false;
    const end = performance.now() + Math.max(650, text.length * 22);
    while (!done && performance.now() < end) await wait(30);
    this.skip = null;
  }

  // ── Event playback ──
  async play(events) {
    for (const e of events) {
      const side = e.side === 'player' ? 'me' : 'foe';
      switch (e.t) {
        case 'text':
          if (e.anim) this.lunge(e.anim.side === 'player' ? 'me' : 'foe');
          await this.say(e.text); break;
        case 'hit': await this.flash(side, e.eff); break;
        case 'hp':
          await this.animateHp(side, e.hp, e.max);
          if (e.level) this.setInfo(side);
          break;
        case 'expbar': this.setInfo('me'); break;
        case 'stat': await this.statFx(side, e.up); break;
        case 'faint': this.anim(side, 'faint'); await wait(450); break;
        case 'send': {
          this.$(`.mon.${side}`).className = `mon ${side} hidden`;
          await this.drawSide(side); this.setInfo(side);
          this.anim(side, 'sendout');
          break;
        }
        case 'catch': await this.catchFx(e.shakes, e.success); break;
        case 'learn': await this.learnPrompt(e); break;
        case 'needSwitch': {
          const idx = await this.teamPanel('forced');
          await this.play(forcedSwitch(this.b, idx));
          break;
        }
        case 'end': return;
      }
    }
  }

  // Restart a one-shot CSS animation on a creature sprite.
  anim(side, cls) {
    const el = this.$(`.mon.${side}`);
    el.className = `mon ${side}`; void el.offsetWidth; el.classList.add(cls);
    return el;
  }

  lunge(side) { this.anim(side, 'lunge'); }

  async flash(side, eff) {
    this.anim(side, 'hit');
    if (eff > 1) this.root.classList.add('shake');
    await wait(420);
    this.root.classList.remove('shake');
  }

  async statFx(side, up) {
    const fx = document.createElement('div');
    fx.className = `statfx ${side} ${up ? 'up' : 'down'}`;
    this.$('.arena').appendChild(fx);
    await wait(650); fx.remove();
  }

  async catchFx(shakes, success) {
    const orb = document.createElement('div'); orb.className = 'orb throw';
    this.$('.arena').appendChild(orb);
    await wait(500);
    const mon = this.anim('foe', 'absorb');
    orb.classList.replace('throw', 'sit');
    await wait(500);
    for (let i = 0; i < shakes; i++) { orb.classList.remove('wobble'); void orb.offsetWidth; orb.classList.add('wobble'); await wait(650); }
    if (success) { orb.classList.add('caught'); await wait(500); }
    else { orb.remove(); mon.classList.remove('absorb'); await wait(250); }
    if (success) setTimeout(() => orb.remove(), 1200);
  }

  // ── Menus ──
  chooseAction() {
    return new Promise((resolve) => {
      const cmds = this.$('.cmds');
      const me = active(this.b, 'player');
      this.msgEl.textContent = `What will ${nameOf(me)} do?`;
      cmds.className = 'cmds main';
      cmds.innerHTML = [
        ['fight', 'Fight'], ['team', 'Team'], ['bag', 'Bag'], ['run', 'Run'],
      ].map(([k, l]) => `<button data-k="${k}" class="cmd c-${k}"><span class="ic"></span>${l}</button>`).join('');
      cmds.hidden = false;
      const close = (v) => { cmds.hidden = true; this.back = null; resolve(v); };
      this.back = null;
      cmds.onclick = async (ev) => {
        const k = ev.target.closest('button')?.dataset.k;
        if (!k) return;
        if (k === 'fight') this.movesMenu(close, () => this.chooseAction().then(resolve));
        if (k === 'run') close({ type: 'run' });
        if (k === 'team') { cmds.hidden = true; const i = await this.teamPanel('switch'); close(i == null ? null : { type: 'switch', index: i }); }
        if (k === 'bag') { cmds.hidden = true; close(await this.bagPanel()); }
      };
    });
  }

  movesMenu(close, reopen) {
    const cmds = this.$('.cmds');
    const me = active(this.b, 'player'), foe = active(this.b, 'foe');
    const foeTypes = CREATURES[foe.species].types;
    cmds.className = 'cmds moves';
    const usable = me.moves.some((m) => m.pp > 0);
    cmds.innerHTML = me.moves.map((m, i) => {
      const mv = MOVES[m.id];
      const eff = mv.category === 'status' ? null : effectiveness(mv.type, foeTypes);
      const hint = eff == null ? '' : eff > 1 ? 'Super effective' : eff === 0 ? 'No effect' : eff < 1 ? 'Not very effective' : 'Effective';
      return `<button data-i="${i}" class="mv" style="--tc:${TYPES[mv.type].color}" ${m.pp ? '' : 'disabled'}>
        <span class="ty">${TYPES[mv.type].name}</span><span class="mn">${esc(mv.name)}</span>
        <span class="pp">${m.pp}/${mv.pp}</span><span class="hint">${hint}</span></button>`;
    }).join('') + `<button class="backbtn" data-back>Back</button>`;
    this.back = () => { this.back = null; cmds.hidden = true; reopen(); };
    cmds.onclick = (ev) => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-back')) return this.back();
      close({ type: 'move', index: +btn.dataset.i });
    };
    if (!usable) { cmds.hidden = true; this.say(`${nameOf(me)} has no moves left!`).then(() => close({ type: 'move', index: 0 })); }
  }

  // mode: 'switch' | 'forced' | 'potion'
  teamPanel(mode) {
    return new Promise((resolve) => {
      const panel = this.$('.panel');
      const party = this.b.sides.player.party;
      const cur = this.b.sides.player.active;
      const title = mode === 'potion' ? 'Use Potion on which creature?' : mode === 'forced' ? 'Choose your next creature' : 'Switch to which creature?';
      panel.innerHTML = `<h3>${title}</h3><div class="team">` + party.map((m, i) => {
        const max = stats(m).hp;
        const ok = mode === 'potion' ? m.hp > 0 && m.hp < max : m.hp > 0 && i !== cur;
        return `<button data-i="${i}" ${ok ? '' : 'disabled'} class="tm">
          <canvas data-sp="${m.species}"></canvas>
          <span class="tn">${esc(nameOf(m))}<small>Lv. ${m.level}</small></span>
          <span class="bar"><i style="width:${(m.hp / max) * 100}%" data-lvl="${m.hp / max > 0.5 ? 'hi' : m.hp / max > 0.2 ? 'mid' : 'lo'}"></i></span>
          <span class="hpn">${m.hp}/${max}</span></button>`;
      }).join('') + `</div>` + (mode === 'forced' ? '' : '<button class="backbtn" data-back>Back</button>');
      panel.querySelectorAll('canvas[data-sp]').forEach(async (cv) => {
        const img = await creatureSprite(cv.dataset.sp);
        cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
      });
      panel.hidden = false;
      const done = (v) => { panel.hidden = true; this.back = null; resolve(v); };
      this.back = mode === 'forced' ? null : () => done(null);
      panel.onclick = (ev) => {
        const btn = ev.target.closest('button');
        if (!btn) return;
        if (btn.hasAttribute('data-back')) return done(null);
        done(+btn.dataset.i);
      };
    });
  }

  bagPanel() {
    return new Promise((resolve) => {
      const panel = this.$('.panel'), bag = this.game.state.bag;
      const items = [['orb', 'Capture Orb', 'Throw at a weakened wild creature to catch it.'], ['potion', 'Potion', 'Restores 20 HP.']];
      panel.innerHTML = `<h3>Bag</h3><div class="bag">` + items.map(([k, n, d]) =>
        `<button data-k="${k}" ${bag[k] > 0 ? '' : 'disabled'}><span class="item-ic ${k}"></span><span><b>${n}</b><small>${d}</small></span><span class="qty">×${bag[k]}</span></button>`
      ).join('') + `</div><button class="backbtn" data-back>Back</button>`;
      panel.hidden = false;
      const done = (v) => { panel.hidden = true; this.back = null; resolve(v); };
      this.back = () => done(null);
      panel.onclick = async (ev) => {
        const btn = ev.target.closest('button');
        if (!btn) return;
        if (btn.hasAttribute('data-back')) return done(null);
        const k = btn.dataset.k;
        if (k === 'orb') {
          if (this.b.kind !== 'wild') { panel.hidden = true; await this.say("You can't catch another trainer's creature!"); return done(null); }
          bag.orb--; return done({ type: 'item', item: 'orb' });
        }
        if (k === 'potion') {
          panel.hidden = true;
          const t = await this.teamPanel('potion');
          if (t == null) return done(null);
          bag.potion--; return done({ type: 'item', item: 'potion', target: t });
        }
      };
    });
  }

  learnPrompt(e) {
    const mon = this.b.sides.player.party.find((m) => m.uid === e.uid);
    const mv = MOVES[e.moveId];
    return new Promise(async (resolve) => {
      await this.say(`${nameOf(mon)} wants to learn ${mv.name}, but it already knows 4 moves.`);
      const panel = this.$('.panel');
      panel.innerHTML = `<h3>Forget a move to learn ${esc(mv.name)}?</h3><div class="bag">` + mon.moves.map((m, i) => {
        const o = MOVES[m.id];
        return `<button data-i="${i}" class="mv" style="--tc:${TYPES[o.type].color}"><span class="ty">${TYPES[o.type].name}</span><span class="mn">${esc(o.name)}</span><span class="pp">${o.power ? 'Pow ' + o.power : 'Status'}</span></button>`;
      }).join('') + `</div><button class="backbtn" data-back>Don't learn ${esc(mv.name)}</button>`;
      panel.hidden = false;
      const done = async (i) => {
        panel.hidden = true; this.back = null;
        await this.say(i == null ? `${nameOf(mon)} did not learn ${mv.name}.` : learnMove(mon, e.moveId, i));
        resolve();
      };
      this.back = () => done(null);
      panel.onclick = (ev) => {
        const btn = ev.target.closest('button');
        if (!btn) return;
        done(btn.hasAttribute('data-back') ? null : +btn.dataset.i);
      };
    });
  }
}
