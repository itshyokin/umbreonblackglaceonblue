// ─────────────────────────────────────────────────────────────
// Map data. One character per tile:
//   T tree   . grass   , path   g tall grass (wild encounters)
//   ~ water  f flowers  s sign
//   # invisible wall (solid, drawn as grass)
// Buildings, NPCs and trainers are listed separately below.
//
// Made in the map editor (editor/index.html)? Its "Export map.js" button
// writes a whole replacement for this file. Its "Playtest" button opens the
// game with ?testmap, which loads the editor's map instead of this one.
// ─────────────────────────────────────────────────────────────
export const TEST_MODE = new URLSearchParams(location.search).has('testmap');
const TEST_MAP = TEST_MODE ? (() => { try { return JSON.parse(localStorage.getItem('pocket-pals-testmap')); } catch { return null; } })() : null;

export const MAP = TEST_MAP || {
  name: 'Willowby Town & Route 1',
  encounterTable: 'route1',
  encounterRate: 0.12,
  tiles: [
    'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
    'TT..gggggg....,,....gggggg..TT',
    'T...gggggg....,,....gggggg...T',
    'T...gggg......,,......gggg...T',
    'T.............,,.............T',
    'T..~~~~.......,,.....gggggg..T',
    'T..~~~~~......,,.....gggggg..T',
    'T...~~~.......,,.....gggggg..T',
    'T.gggg........,,.............T',
    'T.gggg........,,........TT...T',
    'T.gggg....TT..,,..TT.........T',
    'TTTTTTTTTTTT..,,..TTTTTTTTTTTT',
    'T...........s.,,.............T',
    'T..f..........,,.........f...T',
    'T.............,,.............T',
    'T....,........,,....,........T',
    'T..,,,,,,,,,,,,,,,,,,,,,,,,..T',
    'T..f.........,,,.........f...T',
    'T.............,,.............T',
    'T.............,,.............T',
    'T....,........,,.....,.......T',
    'T..f.,,,,,,,,,,,,,,,,,,,..f..T',
    'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  ],
  // x, y = top-left tile; w, d = footprint in tiles; door = tile on front edge.
  buildings: [
    { id: 'home', x: 3, y: 12, w: 5, d: 3, h: 2.0, wall: '#f3ead8', roof: '#d0533f', door: [5, 14], label: 'Home' },
    { id: 'center', x: 18, y: 12, w: 5, d: 3, h: 2.3, wall: '#ffffff', roof: '#e2474b', door: [20, 14], label: 'Care Center', sign: 'care' },
    { id: 'house2', x: 3, y: 17, w: 5, d: 3, h: 2.0, wall: '#e8efe0', roof: '#4a86c5', door: [5, 19], label: 'House' },
    { id: 'lab', x: 18, y: 17, w: 6, d: 3, h: 2.6, wall: '#eef1f4', roof: '#6b7a8f', door: [21, 19], label: 'Lab' },
  ],
  signs: {
    '12,12': 'North: Route 1. South: Willowby Town. Wild creatures live in the tall grass!',
  },
  npcs: [
    { id: 'kid', x: 10, y: 14, dir: 'down', look: { hat: '#f2c23d', shirt: '#e05a8a', pants: '#3a3a5a', hair: '#7a4a2a', skin: '#f2c9a0' },
      text: ["Did you know? You can earn Exp just by caring for your creatures!", 'That part is coming soon, though.'] },
  ],
  trainers: [
    { id: 'lin', x: 17, y: 8, dir: 'left', sight: 4, name: 'Bug Fan Lin',
      look: { hat: '#5aa14a', shirt: '#f0e6a0', pants: '#4a5a3a', hair: '#2a2420', skin: '#e8b88f' },
      before: "Hey! My bugs are the best! Let's battle!", after: "My bugs need a nap...",
      party: [['buzzlet', 3], ['buzzlet', 4]] },
  ],
  start: { x: 15, y: 18, dir: 'up' },
  healSpot: { x: 20, y: 15, dir: 'down' },
};

export const BLOCKED = new Set(['T', '~', 's', '#']);
