// Moves. category: 'physical' | 'special' | 'status'.
// Status moves use `effect`: { target: 'self'|'foe', stat, stages }.
// priority > 0 goes first regardless of speed.

import { TEST_DB } from '../world/testmap.js'; // the editor's Database, during playtests only

export const MOVES = TEST_DB?.moves || {
  tackle:      { name: 'Tackle',       type: 'normal',   category: 'physical', power: 40, accuracy: 100, pp: 35 },
  scratch:     { name: 'Scratch',      type: 'normal',   category: 'physical', power: 40, accuracy: 100, pp: 35 },
  quickStrike: { name: 'Quick Strike', type: 'normal',   category: 'physical', power: 40, accuracy: 100, pp: 30, priority: 1 },
  growl:       { name: 'Growl',        type: 'normal',   category: 'status',   accuracy: 100, pp: 40, effect: { target: 'foe', stat: 'atk', stages: -1 } },
  harden:      { name: 'Harden',       type: 'normal',   category: 'status',   accuracy: 100, pp: 30, effect: { target: 'self', stat: 'def', stages: 1 } },
  leer:        { name: 'Leer',         type: 'normal',   category: 'status',   accuracy: 100, pp: 30, effect: { target: 'foe', stat: 'def', stages: -1 } },

  ember:       { name: 'Ember',        type: 'fire',     category: 'special',  power: 40, accuracy: 100, pp: 25 },
  flameDash:   { name: 'Flame Dash',   type: 'fire',     category: 'physical', power: 65, accuracy: 95,  pp: 15 },

  bubble:      { name: 'Bubble',       type: 'water',    category: 'special',  power: 40, accuracy: 100, pp: 30 },
  aquaTail:    { name: 'Splash Tail',  type: 'water',    category: 'physical', power: 65, accuracy: 95,  pp: 15 },

  leafage:     { name: 'Leafage',      type: 'grass',    category: 'physical', power: 40, accuracy: 100, pp: 25 },
  seedBurst:   { name: 'Seed Burst',   type: 'grass',    category: 'special',  power: 65, accuracy: 95,  pp: 15 },

  spark:       { name: 'Spark',        type: 'electric', category: 'physical', power: 45, accuracy: 100, pp: 25 },
  zap:         { name: 'Zap',          type: 'electric', category: 'special',  power: 40, accuracy: 100, pp: 30 },

  bugBite:     { name: 'Nibble',       type: 'bug',      category: 'physical', power: 40, accuracy: 100, pp: 25 },
  silkShot:    { name: 'Silk Shot',    type: 'bug',      category: 'status',   accuracy: 95,  pp: 30, effect: { target: 'foe', stat: 'spe', stages: -1 } },

  pebbleToss:  { name: 'Pebble Toss',  type: 'rock',     category: 'physical', power: 50, accuracy: 90,  pp: 15 },

  gust:        { name: 'Gust',         type: 'flying',   category: 'special',  power: 40, accuracy: 100, pp: 35 },
  peck:        { name: 'Peck',         type: 'flying',   category: 'physical', power: 35, accuracy: 100, pp: 35 },
};
