// Wando & Gogu: ARTS — simplified 3D MOBA-lite. See .scratch/wando-gogu-arts/map.md.

import { random } from './rng.js'

export const TEAM = {
  ALLY: 'ally',
  ENEMY: 'enemy',
}

export const TEAM_COLOR = {
  [TEAM.ALLY]: 0x3a7bd5,
  [TEAM.ENEMY]: 0xd5473a,
}

// Lane runs along Z. Ally base at +Z, enemy base at -Z. Mobs/heroes advance
// toward negative Z if ally, positive Z if enemy.
// 2026-11-28: lengthened (140 -> 220) specifically to spread the towers
// further apart — everything else downstream (ground size, hero movement
// clamp, mob spawn points) derives proportionally from these constants,
// so lengthening the lane is the one change needed.
// 2026-11-29: three parallel lanes instead of one, and a bigger arena
// (220 -> 300 long). Each side keeps a single base at x=0; the side lanes
// branch off/rejoin near the bases (see Mob.getAdvanceTarget).
export const LANE_LENGTH = 300
export const LANE_HALF = LANE_LENGTH / 2
export const LANE_WIDTH = 16
// Lane center lines, left to right as seen from the ally side (the chase
// camera looks toward -Z, so +X is screen-right). Index = lane id.
export const LANE_X = [-70, 0, 70]
// How far out from each base the side lanes branch off / rejoin the base.
export const LANE_BRANCH_DIST = 30
// Playfield half-width — the player's sideways flight clamp and the
// ground's size derive from it.
export const ARENA_HALF_WIDTH = 110

export const BASE_Z = {
  [TEAM.ALLY]: LANE_HALF,
  [TEAM.ENEMY]: -LANE_HALF,
}

// Either hero's spawn/respawn point — offset forward from its own base,
// randomized sideways (and a little in depth) each time instead of a fixed
// point dead-center on the lane axis, directly in front of whichever tower
// sits down that same line. Originally Wando-only; now also used for the
// ace's own spawn/respawn (see Hero.respawn), on the same "same rules for
// both" basis as its XP/level progression. See Hero.respawn, which calls
// this again on every respawn, not just the very first spawn.
export const WANDO_SPAWN_X_SPREAD = LANE_WIDTH * 2 // +/- 16
export const WANDO_SPAWN_FORWARD_MIN = 5
export const WANDO_SPAWN_FORWARD_MAX = 11
export function randomHeroSpawn(team) {
  const baseZ = BASE_Z[team]
  const forward = WANDO_SPAWN_FORWARD_MIN + random() * (WANDO_SPAWN_FORWARD_MAX - WANDO_SPAWN_FORWARD_MIN)
  return {
    x: (random() - 0.5) * WANDO_SPAWN_X_SPREAD,
    z: baseZ - Math.sign(baseZ) * forward,
  }
}

// Two towers per lane per side (6 per side), spaced along each side's half
// of the lane: [nearBase, nearMid].
export const TOWER_Z = {
  [TEAM.ALLY]: [LANE_HALF - 50, LANE_HALF - 110],
  [TEAM.ENEMY]: [-LANE_HALF + 50, -LANE_HALF + 110],
}

export const ADVANCE_DIR = {
  [TEAM.ALLY]: -1,
  [TEAM.ENEMY]: 1,
}

export function otherTeam(team) {
  return team === TEAM.ALLY ? TEAM.ENEMY : TEAM.ALLY
}

// Shared AI tuning (see issues/05-ai-behavior.md).
export const AGGRO_RADIUS = 14

// Hero roles (issues/02-heroes.md). Wando is the player's Vanguard.
export const HERO_ROLES = {
  VANGUARD: 'vanguard',
  MYSTIC: 'mystic',
  MARKSMAN: 'marksman',
  SKIRMISHER: 'skirmisher',
  SENTINEL: 'sentinel',
}

export const HERO_STATS = {
  [HERO_ROLES.VANGUARD]: { hp: 220, damage: 16, attackRange: 3, attackIntervalMs: 900, speed: 7 },
  [HERO_ROLES.MYSTIC]: { hp: 150, damage: 14, attackRange: 9, attackIntervalMs: 1100, speed: 7 },
  [HERO_ROLES.MARKSMAN]: { hp: 120, damage: 20, attackRange: 10, attackIntervalMs: 950, speed: 7.5 },
  [HERO_ROLES.SKIRMISHER]: { hp: 160, damage: 15, attackRange: 2.5, attackIntervalMs: 800, speed: 9 },
  [HERO_ROLES.SENTINEL]: { hp: 260, damage: 12, attackRange: 2.5, attackIntervalMs: 1000, speed: 6 },
}

export const HERO_ABILITY = {
  [HERO_ROLES.VANGUARD]: { name: 'Guard Up', cooldownMs: 8000 },
  [HERO_ROLES.MYSTIC]: { name: 'Pulse Wave', cooldownMs: 7000, radius: 6, damage: 18 },
  [HERO_ROLES.MARKSMAN]: { name: 'Piercing Shot', cooldownMs: 6000, damage: 36 },
  [HERO_ROLES.SKIRMISHER]: { name: 'Dash Strike', cooldownMs: 6500, bonusDamage: 20 },
  [HERO_ROLES.SENTINEL]: { name: 'Fortify', cooldownMs: 9000, shieldAmount: 70 },
}

export const RESPAWN_MS = 5000

// Piloting feel for the player's hero (2026-11-25 — see
// .scratch/wando-gogu-arts/issues/06-controls-camera.md): constant forward
// flight, steering only adjusts heading, no stop/reverse.
export const STEER_MAX_RADIUS_PX = 110
export const STEER_TURN_RATE = 0.9 // rad/sec at full steer deflection
export const PITCH_LIMIT = 0.6 // radians, ~34 degrees either way

// Every ranged shot in the game — the player's gun and rocket, bot heroes,
// mobs, towers, bases — is a real projectile with travel time (see
// projectiles.js). It only hits what its path actually passes through:
// each tick the bolt's swept segment is tested against every enemy's hit
// sphere (hitRadius × HIT_RADIUS_SCALE[kind], centered on the mesh's
// bounding-sphere center) plus the bolt's own radius. No aim cone, no
// lateral tolerance that grows with range — a moving target has to be led.
// The same rule applies to the player and to every bot.
//
// `speed` is units/sec, `radius` the bolt's own collision radius. A bot's
// bolt flies up to its attackRange × PROJECTILE_RANGE_MULT before fizzling
// (a little past its range, so a shot at a target that's moving away can
// still arrive); the player's gun flies WANDO_ATTACK_RANGE.
// 2026-12-07: replaced FIRE_RAY_TOLERANCE/FIRE_RAY_SPREAD (a widening,
// near-hitscan forward ray that landed on whatever was roughly in front).
export const PROJECTILE = {
  // 2026-12-08: more forgiving for the player — a fatter bolt (0.12 -> 0.6,
  // so a near-miss still clips the hull) that's faster (80 -> 110, so less
  // lead is needed). Bots keep thin bolts.
  player: { speed: 110, radius: 0.6 },
  hero: { speed: 55, radius: 0.12 },
  mob: { speed: 32, radius: 0.12 },
  tower: { speed: 48, radius: 0.3 },
  base: { speed: 55, radius: 0.4 },
}
export const PROJECTILE_RANGE_MULT = 1.5

// Splash: a hero's bolt (the player's and bot heroes') also damages ground
// units and buildings near wherever it lands — a direct hit, a hit on
// something else, or the ground — for `fraction` of its damage, to every
// enemy of `kinds` whose hit sphere is within `radius` of the impact point
// (the directly-hit unit only takes the full hit, not both). Strafing a
// mob wave or a tower doesn't need pin-point aim; heroes in the air still
// do. See projectiles.js's applySplash.
export const SPLASH = { radius: 3, fraction: 0.5, kinds: ['mob', 'tower', 'base'], shooters: ['hero'] }

// Player lock-on against enemy heroes (game/lockOn.js). When the lead point
// of an enemy hero in gun range comes within `acquireDeg` of the crosshair,
// the ship steers itself to keep the crosshair on that lead point
// (`gain` = steer per radian of error, like ai.js's steerToward). The lock
// drops when it can't be held — the lead point drifts more than
// `breakDeg` off the nose (the target out-turned the ship's turn rate or
// pitch limit), the target dies or leaves range × `rangeMult` — or when
// the player pushes the stick at least `breakSteer` (0..1) for
// `breakHoldMs`; smaller stick input just nudges the locked aim. After a
// player-broken lock, that same target can't re-lock for `relockMs`.
export const LOCK_ON = {
  acquireDeg: 7,
  breakDeg: 30,
  rangeMult: 1.1,
  gain: 3,
  breakSteer: 0.6,
  breakHoldMs: 180,
  relockMs: 1500,
}
// Each kind's hit sphere — gameplay data, deliberately not measured from
// the 3D model, so swapping or restyling a model (gallery.html, the ship
// picker) never changes how hard a unit is to hit. `radius` is the sphere
// before HIT_RADIUS_SCALE; `centerY` is its center's height above the
// unit's position. Values were measured from the default models on
// 2026-12-07, so hit behavior is unchanged from when they were derived.
export const HIT_SPHERE = {
  hero: { radius: 1.76, centerY: 0.2 },
  mob: { radius: 1.15, centerY: 0.2 },
  tower: { radius: 4.28, centerY: 0.3 },
  base: { radius: 6.33, centerY: 1.18 },
}
// The hit sphere is generous for flat ships — wingtips and tail push it
// out well past the hull — so projectile hits shrink it per kind. Lower =
// a tighter, more precise target.
export const HIT_RADIUS_SCALE = { hero: 0.7, mob: 0.8, tower: 0.85, base: 0.85 }

// Bot aim error (bot heroes, mobs, towers, bases — everything that isn't
// the player). Each shot solves the intercept against the target's
// *perceived* velocity — an exponentially smoothed estimate (see
// TARGET_VELOCITY_SMOOTHING) that lags behind a turning target — scaled by
// a lead factor drawn per shot from N(leadAccuracy, leadJitter): 1 is a
// perfect lead, 0 aims straight at where the target is now. Then the
// direction is knocked off by a random angle drawn from N(0, spreadDeg).
// Fast, close or turning targets are the ones that get missed. Raise
// leadJitter/spreadDeg (or lower leadAccuracy) to make bots miss more.
export const BOT_AIM = {
  hero: { leadAccuracy: 0.8, leadJitter: 0.45, spreadDeg: 7.5 },
  mob: { leadAccuracy: 0.5, leadJitter: 0.4, spreadDeg: 4.5 },
  tower: { leadAccuracy: 0.9, leadJitter: 0.25, spreadDeg: 2 },
  base: { leadAccuracy: 0.9, leadJitter: 0.25, spreadDeg: 2 },
}
// Per-second blend rate of the velocity estimate bots aim with (1 - e^(-k·dt)
// per tick). Lower = more lag = more misses on a target that just turned or
// boosted. The player's lead indicator uses the raw velocity instead.
export const TARGET_VELOCITY_SMOOTHING = 4

// Wando is flying a starfighter, not melee-ing on foot — override the
// Vanguard role's melee range with laser-cannon range so manual fire is both
// usable while constantly moving forward and visibly a projectile (see
// projectiles.js: melee vs. projectile attacks key off attackRange). Covers
// both the gun and the rocket (ai.js's manualAttack/fireRocket). Doubled
// 36 -> 72 so enemies can be engaged from much further out.
export const WANDO_ATTACK_RANGE = 72
// 2026-11-29: slowed from 150 to 350 — she starts noticeably less of a
// machine gun now; getting back toward that original snappy rate is gated
// behind the Rapid Loader utility module instead (see MODULE_CATALOG's
// fireRateReduction, applied in Hero.recomputeStats), so fire rate becomes
// a real progression choice rather than a given from the start.
export const WANDO_ATTACK_INTERVAL_MS = 350
// A dedicated twin parallel stream instead of a single shot — see ai.js's
// manualAttack. Per-shot damage was raised to 24 on 2026-11-25 ("faster/
// harder-hitting Wando"); reduced back down since a direct twin-stream hit
// (both streams landing) at a 150ms fire rate was dealing 48 damage per
// trigger pull, strong enough to make most fights too one-sided.
export const WANDO_DAMAGE = 16
// Wide enough to clearly read as left/right wingtip cannons (an X-wing
// silhouette), not just barely-split center fire — Wando's own hull is
// ~1.4 units wide, so this noticeably clears it on each side.
export const WANDO_STREAM_OFFSET = 1.1
// The twin streams angle inward to cross the crosshair line at this range
// (see ai.js's manualAttack) — a target dead on the crosshair here takes
// both bolts; nearer or further, each stream drifts up to
// WANDO_STREAM_OFFSET off the line, so precise aim still pays.
export const WANDO_GUN_CONVERGENCE = 36
// Faster than the generic Vanguard bot speed — she's the player's ship, not
// a ground-based mirror-match hero.
export const WANDO_SPEED = 15 // 2026-12-08: raised from 10 (+50%) for every plane (bots use it as their minimum)
// Bot heroes (every hero except the player and the ace) fly like the
// player — constant forward flight, never stopping (see their own tree,
// aiTrees/trees/bot-hero-default.json). Their role speeds/ranges in
// HERO_STATS were tuned for
// walking up and standing still to fight, so flying bots get at least the
// player's speed, and a minimum attack range wide enough to land shots on
// a pass, since they can't stop next to a target.
export const BOT_HERO_MIN_SPEED = WANDO_SPEED
export const BOT_HERO_MIN_ATTACK_RANGE = 10

// Starting-ship archetypes — picked once at match start (shipPicker.js),
// keyed by visuals.js's SHIP_CHOICES family.id. Hero.applyShipArchetype
// applies these as straight multipliers on top of the normal Vanguard
// baseline (WANDO_DAMAGE/SPEED, HERO_STATS.VANGUARD.hp) rather than
// replacing recomputeStats's output directly, so level growth and modules
// still layer on top the same way no matter which was picked. Per-level
// growth itself (LEVEL_UP_*_PER_LEVEL) stays flat for every archetype —
// only the *starting* point differs, matching the ask.
export const SHIP_ARCHETYPES = {
  sleek: { name: 'Interceptor', speedMult: 1.4, hpMult: 0.7, damageMult: 0.9 }, // fast, fragile
  armor: { name: 'Gunship', speedMult: 0.7, hpMult: 1.45, damageMult: 1.0 }, // slow, bulky
  drone: { name: 'Striker', speedMult: 1.0, hpMult: 1.0, damageMult: 1.5 }, // middle speed, high damage
  wingman: { name: 'Escort', speedMult: 1.1, hpMult: 0.9, damageMult: 0.9 }, // its hornets do much of the work
  siphon: { name: 'Duelist', speedMult: 1.0, hpMult: 1.15, damageMult: 1.0 }, // spends its own HP, so it gets more of it
  bomber: { name: 'Bomber', speedMult: 0.85, hpMult: 1.25, damageMult: 0.8 }, // slow and sturdy, weak gun
  arc: { name: 'Skirmisher', speedMult: 1.25, hpMult: 0.8, damageMult: 0.9 }, // fast, fragile, wants crowds
}

// Flying into any enemy unit, mob, tower, or base is a real collision,
// not just the normal attack-range damage trade every other unit resolves
// at range — see ai.js's aiStep. Bounces her off (deflects her heading
// away from the obstacle, with a small knockback so she isn't still
// overlapping it next frame) and briefly locks out her gun/rocket, rather
// than destroying the ship outright (the 2026-11-28 behavior, reverted —
// see .scratch/wando-gogu-arts/issues/06-controls-camera.md). The ace's own
// collision rule is separate (blockLibrary.js's collision-death block) and
// still an instant kill — only the player's own collision response
// changed.
export const WANDO_COLLISION_RADIUS = 2.2
export const COLLISION_BOUNCE_KNOCKBACK = 4
export const COLLISION_ATTACK_LOCKOUT_MS = 1000
// 2026-11-29: the heading change on a bounce used to snap instantly to
// face directly away from whatever she hit — up to a ~180 degree flip in a
// single frame, reading as a teleport/glitch rather than a bounce. Now a
// small, fixed turn (picking whichever of left/right is the shorter way
// toward "away") eased in smoothly over COLLISION_BOUNCE_TURN_MS instead —
// see Hero.flyForward, which lerps yaw from bounceFromYaw to bounceToYaw
// over this window, overriding her own steering input for just that long.
export const COLLISION_BOUNCE_TURN_DEG = 25
export const COLLISION_BOUNCE_TURN_MS = 450
// 2026-12-05: raised (was 1) once bases/towers got real hills (see
// terrain.js's BASE_HILL_HEIGHT/TOWER_HILL_HEIGHT, 6/3) — flight altitude
// is still an absolute world height, not terrain-relative, so a hero
// diving to the old minimum would have clipped straight into a hill's
// peak. Clears the taller (base) hill with a few units of headroom.
export const ALTITUDE_MIN = 8
export const ALTITUDE_MAX = 28

// attackRange was 2, then 3.5 — still tight melee. 40 makes mobs a
// long-range unit instead (further than even a tower's 20), by design.
// 2026-12-08: hp raised 55 -> 80 — waves should take real effort to clear.
export const MOB_STATS = { hp: 80, damage: 9, attackRange: 15, attackIntervalMs: 1000, speed: 4.5 }
// Minimum center-to-center distance between two mobs — see
// World._separateMobs. Mobs are a 0.9-wide box, so 0.55 each (1.1
// total) leaves them just touching rather than visibly overlapping.
export const MOB_SEPARATION_RADIUS = 0.55
// 2026-11-28: bigger, more frequent waves ("more mobs") — bumped again (was
// 6/10000ms, before that 3/15000ms) now that spawns also come from towers,
// not just the base (see World.js's _randomMobSpawnPoint), spreading the
// bigger waves across more points on the map instead of bunching them all
// at one spawn. 2026-11-29: 10 -> 12 with three lanes, split evenly (4 per
// lane, see World.js's wave spawner).
export const MOB_WAVE_SIZE = 12
export const MOB_WAVE_INTERVAL_MS = 8000
export const MOB_SPAWN_STAGGER_MS = 400

// Towers telegraph before firing (TOWER_STATS.aimMs below, currently
// 600ms — see Unit.js's aimMs and aiTrees/blockLibrary.js's 'attack') so a
// shot is dodgeable, not instant — see
// .scratch/wando-gogu-arts/issues/04-towers-base.md.
// attackIntervalMs is Unit.canAttack's normal cooldown gate, checked against
// lastAttackAt (set at the moment of firing, i.e. right after the aim phase
// ends) before a tower may start a *new* aim phase — so the real shot-to-
// shot cadence is aimMs + attackIntervalMs, not attackIntervalMs alone.
// 2026-11-28: damage more than doubled (70 -> 180) and aimMs cut from 2000
// to 600 — towers were too easy to stand in front of; now a shot lands
// fast enough to punish lingering and hits hard enough that tanking one
// unsupported is a real mistake, not a shrug.
// 2026-11-29: hp raised (700 -> 1100, 1400 -> 2200) alongside the tower
// damage/aimMs buff above — more damage and a faster shot made towers hit
// much harder, so they needed more HP too or a committed push could just
// burst one down before it got to use that extra bite.
// 2026-11-29: range and fire rate both raised again (14 -> 20, 2300ms ->
// 1400ms cadence) — towers should threaten a real zone around themselves,
// not just whoever's standing right on top of them, and re-engage faster.
// aimMs telegraphs the shot (a visible aim line for this long before it
// actually lands) instead of firing instantly — see Unit.js's aimMs and
// aiTrees/blockLibrary.js's 'attack'. Every other unit type leaves it at
// Unit's own default (0, instant); towers are the one unit that needs the
// dodgeable delay, so it lives here on the tower's own stats rather than
// as something a tree has to specify.
// 2026-12-08: hp raised again (1100 -> 1600, base 2200 -> 3500) so a
// push has to be sustained, not a single dive.
export const TOWER_STATS = { hp: 1600, damage: 180, attackRange: 30, attackIntervalMs: 1400, aimMs: 600 }
// 2026-11-29: damage raised way past towers (18 -> 350) — the base is the
// last line of defense, so it should hit far harder than anything in
// front of it, not softer. Its faster cadence (attackIntervalMs below,
// vs. the tower's 1400) on top of that makes diving it unsupported a real
// gamble, not a formality.
export const BASE_STATS = { hp: 3500, damage: 350, attackRange: 20, attackIntervalMs: 700 }
// The tower nearer a team's own base takes much less damage while the one
// in front of it (nearer mid, same lane) still stands — can't be sniped/
// backdoored past an intact front line. See Tower's guardedBy (set in
// main.js's tower-creation loop) and Unit.takeDamage. Not full immunity —
// a determined, sustained push still works, just far slower.
export const TOWER_PROTECTED_DAMAGE_REDUCTION = 0.75

// Economy — gold for destroying enemy structures/units, spent in the shop
// (module costs 150-350). Towers and the enemy ace are big, rare kills and
// pay far more than mobs: one tower ~ a Mk2 module. The ace respawns, so it
// pays a bit less than a tower.
export const GOLD_FOR_MOB_KILL = 10
export const GOLD_FOR_TOWER_KILL = 300
export const GOLD_FOR_ACE_KILL = 200
// The outer-lane bot heroes (main.js's BOT_HERO_ROLES) — less than the ace.
export const GOLD_FOR_HERO_KILL = 100

// Wando's death sequence: fall to the ground, camera cuts to an external
// crash-site view on impact, then a countdown before respawning. Reuses
// RESPAWN_MS (5000ms) as the post-impact countdown so it's literally a
// 5-second count, matching the ask.
export const CRASH_FALL_MS = 900

// Wando's rocket: a special action distinct from Guard Up and manual fire —
// fires straight ahead along the same forward line as the gun (so it's
// always visible in view, unlike the original straight-down bomb, which
// fell behind her as she kept flying forward and was never actually seen),
// but as a single bigger/slower projectile that explodes in a radius
// wherever it lands — see .scratch/wando-gogu-arts/issues/06-controls-camera.md.
export const ROCKET_COOLDOWN_MS = 8000
export const ROCKET_DAMAGE = 90
export const ROCKET_RADIUS = 8
export const ROCKET_SPEED = 26 // units/sec — slower than bullets, so it's visibly a projectile in flight
// The rocket is a real projectile like the gun's bolts (see projectiles.js)
// with a proximity fuse: it detonates when its path passes within this
// distance of an enemy's hit sphere (or at max range / on hitting the
// ground), then deals ROCKET_DAMAGE to everything within ROCKET_RADIUS.
export const ROCKET_PROXIMITY = 1.5

// Wando's second special action: a temporary speed boost.
export const TURBO_DURATION_MS = 3000
export const TURBO_SPEED_MULTIPLIER = 1.8
export const TURBO_COOLDOWN_MS = 10000

// Wando's third special action: a temporary damage-reduction shield — see
// Unit.takeDamage, which halves (1 - SHIELD_DAMAGE_REDUCTION) any damage
// she takes while active. Distinct from the Guard Up role ability's flat
// HP-absorption `shield` pool — this is a multiplier that just expires,
// not a pool that gets consumed.
export const SHIELD_DURATION_MS = 3000
export const SHIELD_DAMAGE_REDUCTION = 0.5
export const SHIELD_COOLDOWN_MS = 12000

// Player progression — XP, levels, stat growth, and modules. Only Wando
// ever levels up or equips modules; bot heroes/the ace are untouched.
// XP awarded on the same last-hit-by-the-player rule as gold (World.js's
// awardXp, called alongside awardGold at every kill site).
// Towers/the ace are worth ~27 mobs each (about two levels early on).
export const XP_FOR_MOB_KILL = 15
export const XP_FOR_TOWER_KILL = 400
export const XP_FOR_ACE_KILL = 400
export const XP_FOR_HERO_KILL = 200 // outer-lane bot heroes
// 2026-11-29: lowered from 15 — each level now hands out an ability point
// (see ABILITY_IDS/ABILITY_MAX_TIER below) instead of levels themselves
// auto-unlocking rocket/turbo/shield at fixed thresholds, and 10 levels
// (levelsGained 1-9, 9 points total) lines up exactly with maxing all 3
// special attacks (3 abilities x 3 tiers = 9 points).
export const MAX_LEVEL = 10
// Cumulative XP needed to go from `level` to `level + 1`.
export function xpForLevel(level) {
  return level * 100
}

// Special attacks no longer auto-unlock at a fixed level — see
// World.addXp (grants ABILITY_POINTS_PER_LEVEL on every level-up) and
// World.spendAbilityPoint (the shop's new Abilities tab spends one to
// raise an ability from locked (tier 0) up through tier ABILITY_MAX_TIER).
// Tier 1 just unlocks the ability at its base cooldown; each tier after
// that also cuts the cooldown further (see main.js's effectiveXCooldown
// helpers) — index 0 is unused (an ability at tier 0 can't be used at
// all, regardless of what multiplier would sit there).
// The three special-attack slots (keys 1/2/3). What each slot does depends
// on the hero's kit (src/specials/): the standard rocket/turbo/shield for
// bots and an unpicked ship, or the picked ship's own set of 3. Tiers and
// cooldowns are tracked per slot, so the shop and HUD work for any kit.
export const SPECIAL_SLOTS = ['slot1', 'slot2', 'slot3']
export const ABILITY_IDS = SPECIAL_SLOTS
export const ABILITY_MAX_TIER = 3
export const ABILITY_TIER_COOLDOWN_MULT = [1, 1, 0.8, 0.6]
export const ABILITY_POINTS_PER_LEVEL = 1

// Small stat growth per level, independent of modules — attack adds flat
// damage, defense is a flat damage-reduction fraction (see Unit.takeDamage),
// speed adds flat units/sec.
export const LEVEL_UP_ATTACK_PER_LEVEL = 1.5
export const LEVEL_UP_DEFENSE_PER_LEVEL = 0.01
export const LEVEL_UP_SPEED_PER_LEVEL = 0.15

// The ship's equipment is one flat list of this many slots: any module
// fits any slot (the same one can be bought more than once). With every
// slot full nothing more can be bought until something is sold back, for
// MODULE_SELL_SHARE of what was paid.
export const INVENTORY_SIZE = 8
export const MODULE_SELL_SHARE = 0.5

// Modules feed the same attack/defense/speed stats level-ups do, or give
// distinct perks: faster cooldowns, more max HP, ability power, bonus gold.
// `consumable` items are used up on purchase and never take a slot.
// `maxOwned`: how many copies one ship may carry (MODULE_MAX_OWNED when
// unset) — the top-tier items are one per ship, smaller ones stack a bit.
export const MODULE_MAX_OWNED = 3
export const MODULE_CATALOG = [
  { id: 'cannon_mk1', name: 'Mk1 Cannon', cost: 250, attack: 8 },
  { id: 'cannon_mk2', name: 'Mk2 Cannon', cost: 650, attack: 18, maxOwned: 1 },
  { id: 'armor_mk1', name: 'Plated Hull', cost: 250, defense: 0.08 },
  { id: 'armor_mk2', name: 'Reinforced Hull', cost: 650, defense: 0.16, maxOwned: 1 },
  { id: 'engine_mk1', name: 'Tuned Thrusters', cost: 250, speed: 1.5 },
  { id: 'engine_mk2', name: 'Overdrive Engine', cost: 650, speed: 3, maxOwned: 1 },
  // Ability Power (Hero.abilityPower): +X% to every special's damage, and
  // half that to its radius and duration — see specials/power.js.
  { id: 'reactor_mk1', name: 'Focus Core', cost: 350, abilityPower: 0.2 },
  { id: 'reactor_mk2', name: 'Overcharged Core', cost: 800, abilityPower: 0.45, maxOwned: 1 },
  { id: 'utility_capacitor', name: 'Capacitor Bank', cost: 300, abilityPower: 0.15 },
  // Max health, small to large.
  { id: 'utility_hullpatch', name: 'Hull Patch Kit', cost: 300, bonusMaxHp: 40 },
  { id: 'hp_composite', name: 'Composite Plating', cost: 500, bonusMaxHp: 90 },
  { id: 'hp_bulkhead', name: 'Bastion Bulkhead', cost: 950, bonusMaxHp: 180, maxOwned: 1 },
  { id: 'utility_cooldown', name: 'Cooldown Coil', cost: 400, cooldownReduction: 0.2, maxOwned: 1 },
  { id: 'utility_scanner', name: 'Salvage Scanner', cost: 350, goldGainBonus: 0.25, maxOwned: 1 },
  // Claws back some of the fire rate WANDO_ATTACK_INTERVAL_MS gave up as
  // the starting baseline — see Hero.recomputeStats.
  { id: 'utility_rapidfire', name: 'Rapid Loader', cost: 400, fireRateReduction: 0.4, maxOwned: 1 },
  // Consumable: grants `xp` instantly on purchase (World.addXp, so it can
  // level her up on the spot). Gold-for-XP at a worse rate than fighting —
  // a tower kill pays 300g AND 400 XP.
  { id: 'tome_xp', name: 'Tome of Experience', consumable: true, cost: 300, xp: 250 },
]

// Threat Scanner — a default feature of every aircraft, not a shop module:
// enemy heroes within this distance of Wando get a [ ] bracket drawn around
// them on screen (game/targeting.js projects them, hud/reticle.js draws them).
export const SCANNER_RANGE = 140

// How close to her own base the player needs to be for the shop to open.
export const SHOP_RADIUS = 22

// Ability Power: a hero's bonus to its special attacks and role ability
// (0.3 = +30%). Damage, shield HP and other "amounts" scale by the full
// 1 + AP; radii and durations by this share of it, so areas don't balloon.
export const ABILITY_POWER_RADIUS_SHARE = 0.5
export const ABILITY_POWER_DURATION_SHARE = 0.5

// Inside that same dome a living hero is repaired gradually: this share of
// max HP per second (0.04 → empty to full in 25 s). Bots get it too.
export const BASE_REPAIR_PER_SEC = 0.04

// Assist rewards: when an enemy mob or tower is destroyed by someone else
// (an ally mob/tower) while the player is alive within NEARBY_KILL_RADIUS
// of it (ground distance, so altitude doesn't matter), she still gets
// NEARBY_KILL_SHARE of its XP — and, for towers only, the same share of its
// gold. Killing blows by the player herself still pay in full. See
// World.js's awardXp/awardGold.
export const NEARBY_KILL_RADIUS = 30
export const NEARBY_KILL_SHARE = 0.5

// Event log — stored entries capped here (World.js's _logKill); the HUD
// only ever displays the last handful anyway (see hud/eventLog.js's MAX_LOG_LINES).
export const MAX_LOG_ENTRIES = 50

// There's no "ace" unit kind — every hero (ally or enemy, player or
// AI-controlled) is built from the same HERO_STATS[role] block and the
// same per-level growth below; only its assigned AI tree can make one
// hero behave more aggressively than another (see World.js's treeFor,
// Hero.js's aiTreeKey, src/aiTrees/trees/ace-default.json).

