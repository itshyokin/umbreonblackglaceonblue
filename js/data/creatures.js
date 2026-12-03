// ─────────────────────────────────────────────────────────────
// THE CREATURE ROSTER — this is the file to edit to swap in your own creatures.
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

import { TEST_DB } from '../world/testmap.js'; // the editor's Database, during playtests only

export const CREATURES = TEST_DB?.creatures || {
  sprigling: {
    name: 'Sprigling', types: ['grass'],
    base: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 },
    catchRate: 45, baseExp: 64,
    learnset: [[1, 'tackle'], [1, 'growl'], [5, 'leafage'], [12, 'harden'], [16, 'seedBurst']],
    sprite: { shape: 'round', body: '#7cc96b', belly: '#d9f2c4', ears: 'leaf', tail: 'leaf', accent: '#3f8f3a' },
  },
  emberpup: {
    name: 'Emberpup', types: ['fire'],
    base: { hp: 39, atk: 60, def: 43, spa: 60, spd: 50, spe: 65 },
    catchRate: 45, baseExp: 64,
    learnset: [[1, 'scratch'], [1, 'leer'], [5, 'ember'], [12, 'quickStrike'], [16, 'flameDash']],
    sprite: { shape: 'dog', body: '#f08a3c', belly: '#ffe0b5', ears: 'pointy', tail: 'flame', accent: '#ffd23f' },
  },
  puddlefin: {
    name: 'Puddlefin', types: ['water'],
    base: { hp: 44, atk: 48, def: 65, spa: 50, spd: 64, spe: 43 },
    catchRate: 45, baseExp: 64,
    learnset: [[1, 'tackle'], [1, 'harden'], [5, 'bubble'], [12, 'growl'], [16, 'aquaTail']],
    sprite: { shape: 'round', body: '#5aa7e8', belly: '#d6efff', ears: 'fin', tail: 'fin', accent: '#2d6fb5' },
  },
  buzzlet: {
    name: 'Buzzlet', types: ['bug'],
    base: { hp: 40, atk: 35, def: 40, spa: 30, spd: 30, spe: 50 },
    catchRate: 255, baseExp: 40,
    learnset: [[1, 'tackle'], [1, 'silkShot'], [6, 'bugBite']],
    sprite: { shape: 'bug', body: '#b9cf3a', belly: '#f4f7c6', ears: 'antenna', tail: 'none', accent: '#5b6b12' },
  },
  hootle: {
    name: 'Hootle', types: ['normal', 'flying'],
    base: { hp: 40, atk: 45, def: 40, spa: 35, spd: 35, spe: 56 },
    catchRate: 255, baseExp: 50,
    learnset: [[1, 'tackle'], [1, 'growl'], [5, 'peck'], [9, 'gust'], [13, 'quickStrike']],
    sprite: { shape: 'bird', body: '#b08a63', belly: '#f1dfc5', ears: 'tuft', tail: 'none', accent: '#f2b33d' },
  },
  voltail: {
    name: 'Voltail', types: ['electric'],
    base: { hp: 35, atk: 50, def: 35, spa: 50, spd: 45, spe: 80 },
    catchRate: 120, baseExp: 60,
    learnset: [[1, 'quickStrike'], [1, 'growl'], [5, 'zap'], [10, 'spark']],
    sprite: { shape: 'dog', body: '#f3d23b', belly: '#fff6c9', ears: 'round', tail: 'bolt', accent: '#3a3a3a' },
  },
  pebblit: {
    name: 'Pebblit', types: ['rock'],
    base: { hp: 50, atk: 65, def: 80, spa: 30, spd: 40, spe: 20 },
    catchRate: 190, baseExp: 60,
    learnset: [[1, 'tackle'], [1, 'harden'], [6, 'pebbleToss']],
    sprite: { shape: 'rock', body: '#9b9184', belly: '#cfc6b8', ears: 'none', tail: 'none', accent: '#6b6258' },
  },
};

// Wild encounter tables per area: [creatureId, minLevel, maxLevel, weight]
export const ENCOUNTERS = TEST_DB?.encounters || {
  route1: [
    ['buzzlet', 2, 4, 35],
    ['hootle', 2, 4, 35],
    ['voltail', 3, 5, 15],
    ['pebblit', 3, 5, 15],
  ],
};

export const STARTERS = TEST_DB?.starters || ['sprigling', 'emberpup', 'puddlefin'];
