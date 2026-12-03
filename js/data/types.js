// Type chart. CHART[attacker][defender] = multiplier (missing = 1).
// Add a new type by adding it to TYPES and filling in its row/column below.

import { TEST_DB } from '../world/testmap.js'; // the editor's Database, during playtests only

export const TYPES = TEST_DB?.types || {
  normal:   { name: 'Normal',   color: '#a8a77a' },
  fire:     { name: 'Fire',     color: '#ee8130' },
  water:    { name: 'Water',    color: '#6390f0' },
  grass:    { name: 'Grass',    color: '#7ac74c' },
  electric: { name: 'Electric', color: '#e8c41c' },
  bug:      { name: 'Bug',      color: '#a6b91a' },
  rock:     { name: 'Rock',     color: '#b6a136' },
  flying:   { name: 'Flying',   color: '#a98ff3' },
};

export const CHART = TEST_DB?.chart || {
  normal:   { rock: 0.5 },
  fire:     { fire: 0.5, water: 0.5, grass: 2, bug: 2, rock: 0.5 },
  water:    { fire: 2, water: 0.5, grass: 0.5, rock: 2 },
  grass:    { fire: 0.5, water: 2, grass: 0.5, bug: 0.5, rock: 2, flying: 0.5 },
  electric: { water: 2, grass: 0.5, electric: 0.5, flying: 2, rock: 1 },
  bug:      { fire: 0.5, grass: 2, flying: 0.5 },
  rock:     { fire: 2, bug: 2, flying: 2 },
  flying:   { grass: 2, electric: 0.5, bug: 2, rock: 0.5 },
};

export function effectiveness(attackType, defenderTypes) {
  let m = 1;
  for (const t of defenderTypes) m *= CHART[attackType]?.[t] ?? 1;
  return m;
}
