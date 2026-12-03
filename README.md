# Pocket Pals

A 2.5D creature-collecting adventure that runs in any modern browser: PC, Android tablet, iPhone.
Plain JavaScript + three.js, **no build step**: edit a file, reload the page.

## Run it locally
Any static file server works, e.g. `python3 -m http.server` in this folder, then open http://localhost:8000.
(Opening `index.html` straight from disk won't work, because browsers block JS modules loaded from `file://`.)

## Controls
- **Keyboard:** arrows/WASD to move, Z/Space/Enter = A (talk/confirm), X/Esc = B (back), M = menu
- **Touch:** on-screen D-pad + A/B buttons appear automatically on phones and tablets

## Where things live
| File | What it is |
|---|---|
| `js/data/creatures.js` | **The creature roster.** Stats, types, moves learned, sprites, wild encounter tables, starters |
| `js/data/moves.js` | All moves |
| `js/data/types.js` | Types and the type-effectiveness chart |
| `js/world/map.js` | The town/route layout, buildings, NPCs, trainers, signs |
| `js/battle/engine.js` | Battle rules (pure logic, no graphics), so it can run on a server later for co-op |
| `js/battle/ui.js` | The battle screen and its menus |
| `js/world/overworld.js` | The 3D overworld renderer |
| `js/sprites.js` | Procedural placeholder pixel art for creatures and trainers |
| `js/main.js` | Title screen, dialogs, menus, save/load, game flow |

## Swapping in your own creature art
In `js/data/creatures.js`, replace a creature's `sprite: { shape: ... }` with
`sprite: { png: 'assets/creatures/name.png' }` and put a square, transparent PNG there
(pixel art at 32–96px looks best; it's scaled up crisply). Optional `backPng` for the battle back view.

## Roadmap
- [x] Overworld, tall-grass encounters, trainer that spots you, Care Center healing
- [x] Turn-based battles: types, STAB, crits, stat moves, priority, catching, switching, exp & level-ups, learning moves
- [x] Creatures appear in the overworld when a battle starts (groundwork for spectating)
- [ ] Care: feeding, water, grooming, play (with Exp rewards)
- [ ] Minigames
- [ ] Co-op for 2–3 players (shared world, watching battles, joining as a double battle)
- [ ] Trading at the Care Center
- [ ] 3D battle models
