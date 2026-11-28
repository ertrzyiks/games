# Design the AI behavior shared by creeps and bot-controlled heroes

Type: grilling
Status: resolved

## Question

9 of the 10 heroes (4 allies + 5 enemies) and every creep are computer-controlled. What's the
actual behavior rule? Simplified v1 bar: basic "chase nearest enemy and attack," explicitly not
sophisticated pathfinding or retreat logic.

## Answer

One shared behavior loop, used by creeps and every AI hero alike (heroes additionally use their
ability on cooldown; creeps have no ability):

1. Look for the nearest enemy unit (creep, hero, tower, or base — whichever is closest) within an
   aggro radius.
2. If one exists: move toward it; once within attack range, stop and attack it (basic auto-attack
   on a fixed interval) instead of advancing.
3. If none exists: advance along the lane toward the enemy base (for creeps, this means following
   the lane path; for AI heroes, moving directly toward a point further down the lane, since heroes
   aren't path-constrained — see [02-heroes.md](02-heroes.md)).
4. (Heroes only) if an enemy is in range and the hero's ability is off cooldown, use it on that
   same nearest-enemy target.

No retreat-at-low-HP logic, no target prioritization beyond distance, no group coordination — this
is intentionally the simplest rule that produces a lane push, matching the user's explicit scope
call. Hero death/respawn is covered in [04-towers-base.md](04-towers-base.md).

## 2026-11-28 — the enemy side becomes 1 aggressive "ace" instead of 5 mirrored heroes

Explicit instruction: the enemy's 5-hero squadron is reduced to a single enemy hero, which should
act differently from both the mobs and the old enemy heroes — stronger, more aggressive, piloted
like a plane (constant forward flight, steering only changes heading — exactly the player's own
movement model), with access to the player's rocket/turbo kit. Ally bot heroes and creeps are
unaffected — still the shared chase-and-attack loop above, unchanged.

- **New dedicated stats and AI** (`ENEMY_ACE_STATS` in config.js, `ai.js`'s `aceStep`): HP 420,
  damage 30, attack range 12, speed 11 — all notably higher than any of the 5 normal hero roles
  (max HP 260, max damage 20, max speed 9) or even Wando herself (HP 220, speed 10). Its own
  distinct stat block, not tied to any of the 5 roles.
- **Flies like a plane, AI-steered**: reuses `Hero.flyForward` (the exact same piloting model as
  the player) rather than the generic `moveToward` position-lerp every other bot unit uses. A new
  `steerToward` helper computes the angular error to its current target and sets `steer.x/y` (the
  same -1..1 stick values input.js feeds the player) proportionally, so `flyForward`'s own turn-
  rate clamping applies identically whether the steering came from a human or the AI.
- **Hunts the player specifically**: prioritizes the player's hero whenever she's within
  `ENEMY_ACE_HUNT_RADIUS` (90 — much larger than the normal `AGGRO_RADIUS` of 14), falling back to
  the nearest enemy unit of any kind, then to just advancing toward the ally base if nothing is in
  hunt range — actively seeking a fight, not just reacting to whatever wanders close.
- **Rocket and turbo**, same `ai.js` functions the player's special actions call
  (`fireRocket`/`activateTurbo`), just on its own faster cooldowns (`ENEMY_ACE_ROCKET_COOLDOWN_MS`
  6s vs. the player's 8s, `ENEMY_ACE_TURBO_COOLDOWN_MS` 7s vs. 10s) — required parameterizing both
  functions to accept a cooldown override (defaulting to the player's existing constants, so
  main.js's call sites needed no changes).
- Same physical collision-destroys-the-ship rule as the player (ramming it, or it ramming you, is
  an instant kill either way) — a legitimate, risky counter-play given how aggressively it closes
  distance.
- Spawns (and respawns after death) exactly at its own base, not offset forward like the other
  heroes.

## 2026-11-28 — creep waves bigger again, and now spawn from towers too

- **Reinforcements now also spawn from each side's still-standing towers**, not just the base
  (`World.js`'s `_randomCreepSpawnZ` picks uniformly at random among the base and any `alive`
  tower of that team) — a destroyed tower naturally stops contributing, no special-casing needed.
  Creep movement itself is unaffected (`Creep.getAdvanceTarget` already only cares about the
  opposing base, not its own spawn point).
- **Wave size and frequency bumped again** (6 → 10 creeps per wave, interval 10s → 8s, stagger
  500ms → 400ms) now that spawns are spread across three points instead of bunching everyone at
  one.

## 2026-11-28 — an event log

A new HUD panel below the gyro (top-left corner) logs "X destroyed Y" for every kill — mob, tower,
base, or hero on either side — except mob-vs-mob, explicitly excluded since opposing creep waves
clash constantly and that'd drown out everything else worth reading. `World.js`'s `_logKill`
reads `victim.lastDamagedBy` (already set on every hit via `Unit.takeDamage`, regardless of unit
type) so it needed no special-casing per kill site beyond being wired into every `onDeath` —
including two that previously had none at all (ally bot heroes, and the strongholds/bases, which
until now never triggered anything on death beyond the win-condition check). Capped at 50 stored
entries; the HUD only ever shows the last 6.
