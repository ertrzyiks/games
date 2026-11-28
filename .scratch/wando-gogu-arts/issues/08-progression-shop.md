# Player progression: XP, levels, stats, modules, and a shop

Type: feature
Status: resolved

## Request (verbatim)

"add the plane inventory of modules; player can attach up to 6 modules; 3 of them should be
specialized - 1 per canon, 1 per armor and 1 per engine; the remaining 3 are for utilities;
introduce also XP and level up; special attacks should be unlocked every 3 levels; introduce idea
of player stats; attack, defense, speed; modules can be bought in the shop that can be open only
near friendly base."

Two scoping questions were asked before implementing (see below); everything else was judgment,
following this project's established "simplified v1" bar.

## Decisions

- **Rocket/turbo are now level-gated**, not available from the start: rocket unlocks at level 3,
  turbo at level 6 (`ROCKET_UNLOCK_LEVEL`/`TURBO_UNLOCK_LEVEL`). Early game is gun-only; leveling
  up is immediately meaningful. The "every 3 levels" rule only has these two attacks to apply to
  for now — a future third special attack would presumably unlock at level 9.
- **Utility modules are distinct perks**, not just more attack/defense/speed: Cooldown Coil
  (faster rocket/turbo cooldowns), Hull Patch Kit (+max HP), Salvage Scanner (+gold from kills) —
  chosen over "more of the same 3 stats" for more build variety.
- **No sell-back/refund** when a module purchase replaces one already in that slot — matches this
  project's existing no-inventory-depth stance (see the original shooter's "no inventory" scope
  call, and this game's v1 bar generally).

## What was built

- **XP and levels** (`config.js`'s `XP_FOR_*`/`xpForLevel`/`MAX_LEVEL`, `World.js`'s `addXp`/
  `awardXp`): same last-hit-by-the-player rule as gold, awarded at the same three kill sites
  (creep, tower, and now the enemy ace too — `XP_FOR_ACE_KILL`, wired via a new `onDeath` on the
  ace in `World.addHero`, since nothing granted anything for an ace kill before). Cumulative XP
  needed to reach the next level is `level * 100`. Capped at level 15.
- **Player stats — attack, defense, speed** (`Hero.recomputeStats`): defense is a flat
  damage-reduction fraction applied in `Unit.takeDamage` (new `this.defense` field, default 0 for
  every unit — only Wando ever has a nonzero value) before shield absorption. All three stats are
  recomputed from scratch on every level-up or module purchase — base value + level growth +
  module bonuses — never incrementally adjusted, so nothing can compound by accident. A max-HP
  bonus (from the Hull Patch Kit) adjusts `maxHp` and heals/grows current HP by the same delta.
- **6 module slots**: `World.equippedModules = { cannon, armor, engine, utility: [x3] }`. Buying a
  module assigns it straight to the matching slot (replacing whatever was there for cannon/armor/
  engine; filling the first empty utility slot, or replacing the first utility slot if all three
  are full). `World.buyModule(id)` checks gold, deducts it, and triggers a stat recompute.
- **The shop** only opens within `SHOP_RADIUS` (22) of the player's own base
  (`World.isNearAllyBase`) — a "🛒 Shop" button appears/disappears each frame based on that check,
  auto-closing the panel if the player flies off. The panel lists the full `MODULE_CATALOG` with
  cost/slot/afford-state, a Buy button per module, and a running gold total — all plain DOM,
  touch-sized tap targets per this repo's small-screen/touch requirement.
- **HUD additions**: a "Lv N" badge + XP progress bar stacked above Wando's HP gauge; rocket/turbo
  buttons show a distinct locked state (dimmed, the key badge replaced by the unlock level) instead
  of the normal cooldown wipe until actually unlocked.
- `fireRocket`/`activateTurbo` (ai.js) now take an optional cooldown override parameter (defaulting
  to the existing constants) so the player's effective cooldown — reduced by the Cooldown Coil
  module/level growth — and the enemy ace's own distinct (faster) cooldown can both reuse the same
  functions without duplicating their logic.

Verified via the live dev server: rocket correctly refused to fire at level 1 and fired once forced
to level 3; `addXp(250)` correctly leveled from 1 to 2 leaving 150 xp (250 - xpForLevel(1)=100);
stat growth from level 3 to 6 matched the per-level formulas exactly (damage +4.5, speed +0.45,
defense +0.03 for 3 levels); buying Mk2 Cannon added exactly its +18 attack and deducted exactly
350 gold; a forced 50% defense value halved 100 incoming damage to 50 taken; shop proximity
correctly read true standing on the base and false from mid-lane. Screenshots confirmed the level
badge, locked/unlocked action buttons, the shop button, and the shop panel all render correctly.
