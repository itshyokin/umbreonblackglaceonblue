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
| `editor/` | The map / character editor |

## Map editor
Open **`editor/`** (on the live site: `/umbreonblackglaceonblue/editor/`, locally: http://localhost:8000/editor/).
On first launch it loads the game's current map so you have something to start from.

- **Sheets** (right panel): add any tileset or sprite sheet PNG, set its tile size, and optionally pick a background colour to make transparent. Drag in the palette to grab one tile or a block of tiles.
- **Layers:** Ground, Detail and Overhead are for art. **Logic** is what the game reads today: grass, path, tall grass, water, trees, walls. You can *tag* sheet tiles (e.g. tag a water tile as `~`) so painting with them sets Logic automatically.
- **Tools:** Brush (B), Rect (R), Fill (F), Erase (E), Eyedropper (I), Things (V), Pan (H or hold Space). Keys 1–4 switch layers, Ctrl+Z / Ctrl+Y undo and redo, Ctrl+scroll zooms.
- **Things:** NPCs, trainers (with party and sight range), signs, buildings (door + special IDs `center` / `home` / `lab`), player start, heal spot.
- **Characters:** looks for NPCs and trainers, with live 4-direction previews, plus an optional reference frame from any sheet for your artist.
- **▶ Playtest** opens the game with your map (`?testmap`), using a separate save slot so your real save isn't touched.
- **Export map.js** downloads a drop-in replacement for `js/world/map.js`. Commit that file to make the map the real one.
- Projects autosave in your browser. **Save… / Open…** move them between devices as `.pals.json` files.

In a playtest, painted art replaces the built-in ground, trees, grass blades and flowers on the tiles you painted (collision still comes from Logic; buildings and characters stay 3D). The game reads the sheet images from your browser, so this works on any device where you've added the sheets. **Export map.js** doesn't include art yet: once your artist's tiles are in the repo, the real game can load them the same way.

**Placeholder art:** sheets you load stay in your browser and in your project file; nothing is uploaded.
Since this repo is public, keep ripped placeholder sheets and project files that embed them out of it.
`.gitignore` already skips `*.pals.json` and a `placeholder-art/` folder.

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
