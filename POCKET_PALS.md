# Pocket Pals: handoff to the Saturn Engine (hd2dengine)

This file is for a Claude session working in `itshyokin/hd2dengine`. Pocket Pals began as a small three.js prototype
in this repo (`itshyokin/umbreonblackglaceonblue`). It is moving into the Saturn Engine as its own project.
The code here is the reference for the rules and the starting data. Do not copy it over as it is.

## Working with the owner
- **Keep replies short.** Say what you did and what the owner needs to do, and nothing more.
- They work mostly on an **Android tablet** and know **RPG Maker MV** well, so match MV's layout and names.
- Ask before big or hard-to-undo changes. Check each feature in the browser before calling it done.
- Placeholder art comes from RPG Maker-style sheets (tilesets, 3×4 character sheets, battlers, Capture Orbs,
  effects). It is reference only, and an artist will replace it. **Never commit those sheets** to a public repo.

## The plan, in order
1. **Projects (load / save / switch)** in the engine. See the section below. The current game becomes the first
   project, and Pocket Pals becomes a new one.
2. **Monster collecting as an engine add-on**, behind an on/off switch (Database → System, for example
   "Monster collecting"). Other projects keep working as they do now with it off.
3. **Fill the Pocket Pals project** with the data below, then set up its maps, trainers and Care Center.

## 1. Projects
Today one repo holds one game (its data is in `public/data`, its art in `public/assets`). The owner wants to
switch between games and add new ones later.
- Keep each project's data and assets in its own folder, for example `projects/<id>/data` and `projects/<id>/assets`.
- Move the current game into its own project folder without changing how it plays. Keep save and settings
  formats working.
- Editor toolbar → **Project**: New, Open (switch), Save as / Duplicate, Rename, Delete (to `.trash`).
  Remember the last project opened.
- Playtest and the built game load the chosen project (for example `?project=pocketpals`).
- GitHub Push / Pull, and zip open and save, work on the current project's folder.
- Saves are kept apart for each project, so one game's save never loads in another.

## 2. Monster collecting (what Pocket Pals needs)
Reference code: `js/battle/engine.js` (rules, no drawing), `js/battle/ui.js`, `js/main.js`.

**Creatures you own**
- Each one has: species, optional nickname, level (1–100), exp, IVs (0–31 per stat), current HP, up to 4 moves
  with PP, and care stats (hunger 80, thirst 80, happiness 70, groomed 50 at the start. These are planned for
  later care activities and minigames).
- **Party of 6.** Extra catches go to **storage** (a PC box). Party order matters: the first creature that can
  still fight leads.
- A new creature knows the last 4 moves on its learnset up to its level.

**Stats** (Pokémon-style): `stat = floor((2*base + iv) * L / 100) + 5`. HP is `floor((2*base + iv) * L / 100) + L + 10`.
Six stats: hp, atk, def, spa, spd, spe.

**Exp and levels**: exp for a level is `level³`. On defeat a foe gives `floor(baseExp * level / 7)`, ×1.5 from a trainer.
That is split between party members that fought it and are still standing. Gaining a level adds the HP gained.
A move learned at a new level is added if there's room, otherwise the player picks a move to forget, or skips it.

**Battles** (1 vs 1, turn-based, separate from the engine's party battles or a mode of them):
- Commands: Fight, Team (switch), Bag, Run.
- Order: priority first, then speed.
- Damage: `((2L/5 + 2) * power * A/D) / 50 + 2`, then × 1.5 for same type, × type chart, × 1.5 on a critical hit
  (1 in 24), × a random 0.85–1.0. At least 1. Physical moves use atk/def, special moves use spa/spd.
- Status moves raise or lower a stat by stages (−6 to +6). The multiplier is `(2+s)/2` going up, `2/(2−s)` going down.
- With no PP left a creature uses Struggle and loses 1/4 of its max HP.
- Run (wild only): odds `spe_mine*128/spe_foe + 30*tries` out of 256.
- Foe AI: prefers moves that hit hard and are super effective, with some randomness.
- Losing every creature: heal at the last Care Center and go back there.

**Catching** (wild battles only. "You can't catch another trainer's creature!"):
- Item: **Capture Orb**. `a = (3*maxHP − 2*hp) * catchRate / (3*maxHP)`. `chance = min(1, a/255)`.
- Shake check `chance^(1/4)`, made 4 times. Four passes is a catch. The orb shows up to 3 shakes.
- On a catch: "Gotcha! X was caught!", an offer to give a nickname, then the party, or storage if the party is full.

**Overworld**
- **Tall grass** starts wild encounters (12% a step). Each map has an encounter table:
  `[creature, minLevel, maxLevel, weight]`.
- **Trainers** spot you in their line of sight, walk up and battle. Beaten trainers stay beaten (a saved flag).
- **Care Center**: heals the party and tops up Orbs to 10 and Potions to 5.
- **Items**: Capture Orb, Potion (heals 20 HP). A new game starts with 5 Orbs and 3 Potions.

**New game**: choose a name, a look and one of the 3 starters (level 5). The intro line is "Welcome to Willowby, <name>!"

**Later (not now)**: care activities and minigames that give exp, and co-op / PvP. Keep the battle rules apart from
drawing so a server could run them later.

## 3. Starting data
**Types**: normal, fire, water, grass, electric, bug, rock, flying.

Type chart (attacker → defender. Any pair not listed is ×1):

| Attacker | ×2 | ×½ |
|---|---|---|
| normal | | rock |
| fire | grass, bug | fire, water, rock |
| water | fire, rock | water, grass |
| grass | water, rock | fire, grass, bug, flying |
| electric | water, flying | grass, electric |
| bug | grass | fire, flying |
| rock | fire, bug, flying | |
| flying | grass, bug | electric, rock |

**Creatures** (stats in the order hp / atk / def / spa / spd / spe)

| Id | Name | Types | Stats | Catch | Exp | Learnset |
|---|---|---|---|---|---|---|
| sprigling | Sprigling | grass | 45/49/49/65/65/45 | 45 | 64 | 1 tackle, 1 growl, 5 leafage, 12 harden, 16 seedBurst |
| emberpup | Emberpup | fire | 39/60/43/60/50/65 | 45 | 64 | 1 scratch, 1 leer, 5 ember, 12 quickStrike, 16 flameDash |
| puddlefin | Puddlefin | water | 44/48/65/50/64/43 | 45 | 64 | 1 tackle, 1 harden, 5 bubble, 12 growl, 16 aquaTail |
| buzzlet | Buzzlet | bug | 40/35/40/30/30/50 | 255 | 40 | 1 tackle, 1 silkShot, 6 bugBite |
| hootle | Hootle | normal, flying | 40/45/40/35/35/56 | 255 | 50 | 1 tackle, 1 growl, 5 peck, 9 gust, 13 quickStrike |
| voltail | Voltail | electric | 35/50/35/50/45/80 | 120 | 60 | 1 quickStrike, 1 growl, 5 zap, 10 spark |
| pebblit | Pebblit | rock | 50/65/80/30/40/20 | 190 | 60 | 1 tackle, 1 harden, 6 pebbleToss |

**Starters**: Sprigling, Emberpup, Puddlefin.

**Route 1 encounters**: Buzzlet 2–4 (35), Hootle 2–4 (35), Voltail 3–5 (15), Pebblit 3–5 (15).

**Moves** (power / accuracy / PP. Status moves show their effect instead of power)

| Id | Name | Type | Kind | Power / Acc / PP |
|---|---|---|---|---|
| tackle | Tackle | normal | physical | 40 / 100 / 35 |
| scratch | Scratch | normal | physical | 40 / 100 / 35 |
| quickStrike | Quick Strike | normal | physical | 40 / 100 / 30, priority +1 |
| growl | Growl | normal | status | foe atk −1 · 100 / 40 |
| harden | Harden | normal | status | self def +1 · 100 / 30 |
| leer | Leer | normal | status | foe def −1 · 100 / 30 |
| ember | Ember | fire | special | 40 / 100 / 25 |
| flameDash | Flame Dash | fire | physical | 65 / 95 / 15 |
| bubble | Bubble | water | special | 40 / 100 / 30 |
| aquaTail | Splash Tail | water | physical | 65 / 95 / 15 |
| leafage | Leafage | grass | physical | 40 / 100 / 25 |
| seedBurst | Seed Burst | grass | special | 65 / 95 / 15 |
| spark | Spark | electric | physical | 45 / 100 / 25 |
| zap | Zap | electric | special | 40 / 100 / 30 |
| bugBite | Nibble | bug | physical | 40 / 100 / 25 |
| silkShot | Silk Shot | bug | status | foe spe −1 · 95 / 30 |
| pebbleToss | Pebble Toss | rock | physical | 50 / 90 / 15 |
| gust | Gust | flying | special | 40 / 100 / 35 |
| peck | Peck | flying | physical | 35 / 100 / 35 |

**First map**: "Willowby Town & Route 1". The town is in the south, with a Care Center, a Lab ("closed today")
and flowers. A path runs north to Route 1: tall grass, a pond, trees, a sign and trainers. See `js/world/map.js`.

## Database in the editor (what the owner expects)
Tabs like MV's: Creatures (stats with bars, types, catch rate, exp, learnset, front and back sprite from a sheet
region), Moves, Types (with an editable chart), Encounters, Starters, Items. A creature's sprite can be a sheet
region, a PNG, or a placeholder.
