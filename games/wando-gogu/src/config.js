// Wando & Gogu: ARTS — simplified 3D MOBA-lite. See .scratch/wando-gogu-arts/map.md.

export const TEAM = {
  ALLY: 'ally',
  ENEMY: 'enemy',
}

export const TEAM_COLOR = {
  [TEAM.ALLY]: 0x3a7bd5,
  [TEAM.ENEMY]: 0xd5473a,
}

// Lane runs along Z. Ally base at +Z, enemy base at -Z. Creeps/heroes advance
// toward negative Z if ally, positive Z if enemy.
// 2026-11-28: lengthened (140 -> 220) specifically to spread the towers
// further apart — everything else downstream (ground size, hero movement
// clamp, creep spawn points) derives proportionally from these constants,
// so lengthening the lane is the one change needed.
export const LANE_LENGTH = 220
export const LANE_HALF = LANE_LENGTH / 2
export const LANE_WIDTH = 16

export const BASE_Z = {
  [TEAM.ALLY]: LANE_HALF,
  [TEAM.ENEMY]: -LANE_HALF,
}

// Two towers per side, spaced along their half of the lane.
export const TOWER_Z = {
  [TEAM.ALLY]: [LANE_HALF - 40, LANE_HALF - 85],
  [TEAM.ENEMY]: [-LANE_HALF + 40, -LANE_HALF + 85],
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

// Manual fire is a straight-ahead raycast, not an angular cone: it hits
// whatever's within a lateral distance of the exact forward line (a
// forgiving "reticle width", not pixel-perfect), never something off to the
// side. The tolerance widens with distance (FIRE_RAY_TOLERANCE at point-blank
// up to +FIRE_RAY_SPREAD per unit of range) — a fixed tolerance made hits at
// long range require near-pixel-perfect alignment, which read as "shots do
// nothing far away" even though they were landing fine up close — see
// .scratch/wando-gogu-arts/issues/06-controls-camera.md.
// 2026-11-28: both reduced — at the camera's actual FOV and this portrait
// viewport's narrow horizontal half-width, the old tolerance (1.8 flat, +0.12
// per unit) was literally wider than the visible frame at close range (2.16
// units of lateral forgiveness vs. ~0.94 units of actual on-screen half-
// width at 3 units out), landing hits on targets nowhere near the crosshair
// and reading as unintended auto-aim. FIRE_RAY_TOLERANCE must stay above
// WANDO_STREAM_OFFSET (each wingtip stream's own ray is already that far
// from the visual crosshair) or a target standing exactly on the crosshair
// line stops being hit by either stream at all — caught via a direct-hit
// regression test before shipping the first (too aggressive) cut of this
// value. These stay comfortably inside the visible frame's horizontal
// half-width at medium-to-long range, where the "hits things off-screen"
// complaint actually came from; very close range (a few units out) still
// has some unavoidable slack from the wingtip offset itself, same as real
// wing-mounted guns only truly converging at one reference range.
export const FIRE_RAY_TOLERANCE = 1.3
export const FIRE_RAY_SPREAD = 0.05

// Wando is flying a starfighter, not melee-ing on foot — override the
// Vanguard role's melee range with laser-cannon range so manual fire is both
// usable while constantly moving forward and visibly a projectile (see
// effects.js: ranged vs. melee attack visuals key off attackRange). Covers
// both the gun and the rocket (ai.js's manualAttack/fireRocket). Doubled
// 36 -> 72 so enemies can be engaged from much further out.
export const WANDO_ATTACK_RANGE = 72
// Machine-gun fire rate — overrides the Vanguard role's slow melee cadence.
export const WANDO_ATTACK_INTERVAL_MS = 150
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
// Faster than the generic Vanguard bot speed — she's the player's ship, not
// a ground-based mirror-match hero.
export const WANDO_SPEED = 10
// Flying into any enemy unit, creep, tower, or base is a real collision,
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
export const ALTITUDE_MIN = 1
export const ALTITUDE_MAX = 28

export const CREEP_STATS = { hp: 55, damage: 9, attackRange: 2, attackIntervalMs: 1000, speed: 4.5 }
// 2026-11-28: bigger, more frequent waves ("more mobs") — bumped again (was
// 6/10000ms, before that 3/15000ms) now that spawns also come from towers,
// not just the base (see World.js's _randomCreepSpawnZ), spreading the
// bigger waves across more points on the map instead of bunching them all
// at one spawn.
export const CREEP_WAVE_SIZE = 10
export const CREEP_WAVE_INTERVAL_MS = 8000
export const CREEP_SPAWN_STAGGER_MS = 400

// Towers telegraph before firing (TOWER_AIM_MS) so a shot is dodgeable, not
// instant — see .scratch/wando-gogu-arts/issues/04-towers-base.md.
// attackIntervalMs is Unit.canAttack's normal cooldown gate, checked against
// lastAttackAt (set at the moment of firing, i.e. right after the aim phase
// ends) before a tower may start a *new* aim phase — so the real shot-to-
// shot cadence is TOWER_AIM_MS + attackIntervalMs, not attackIntervalMs
// alone. Lowered from 3800 to 2300 (cadence 5800ms -> 4300ms) so towers
// re-engage noticeably sooner after firing — staying in range unsupported
// is genuinely dangerous, pushing the player to use creep waves as cover
// (the tower targets the nearest enemy, so standing amid your own creeps
// usually means they draw its attention instead of you).
export const TOWER_AIM_MS = 2000
export const TOWER_STATS = { hp: 700, damage: 70, attackRange: 14, attackIntervalMs: 2300 }
export const BASE_STATS = { hp: 1400, damage: 18, attackRange: 10, attackIntervalMs: 700 }

// Economy — gold for destroying enemy structures/units, spent in the shop
// (module costs 150-350). Towers and the enemy ace are big, rare kills and
// pay far more than mobs: one tower ~ a Mk2 module. The ace respawns, so it
// pays a bit less than a tower.
export const GOLD_FOR_CREEP_KILL = 10
export const GOLD_FOR_TOWER_KILL = 300
export const GOLD_FOR_ACE_KILL = 200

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
// Rocket hit detection reuses the gun's forward-ray check but more
// forgiving (a bigger projectile should be easier to land), hence the
// larger added tolerance on top of the gun's own FIRE_RAY_TOLERANCE/SPREAD.
export const ROCKET_EXTRA_TOLERANCE = 2.5

// Wando's second special action: a temporary speed boost.
export const TURBO_DURATION_MS = 3000
export const TURBO_SPEED_MULTIPLIER = 1.8
export const TURBO_COOLDOWN_MS = 10000

// Player progression — XP, levels, stat growth, and modules. Only Wando
// ever levels up or equips modules; bot heroes/the ace are untouched.
// XP awarded on the same last-hit-by-the-player rule as gold (World.js's
// awardXp, called alongside awardGold at every kill site).
// Towers/the ace are worth ~27 mobs each (about two levels early on).
export const XP_FOR_CREEP_KILL = 15
export const XP_FOR_TOWER_KILL = 400
export const XP_FOR_ACE_KILL = 400
export const MAX_LEVEL = 15
// Cumulative XP needed to go from `level` to `level + 1`.
export function xpForLevel(level) {
  return level * 100
}

// Special attacks aren't available from the start — each unlocks at a
// level, reinforcing that leveling up matters immediately.
export const ROCKET_UNLOCK_LEVEL = 3
export const TURBO_UNLOCK_LEVEL = 6

// Small stat growth per level, independent of modules — attack adds flat
// damage, defense is a flat damage-reduction fraction (see Unit.takeDamage),
// speed adds flat units/sec.
export const LEVEL_UP_ATTACK_PER_LEVEL = 1.5
export const LEVEL_UP_DEFENSE_PER_LEVEL = 0.01
export const LEVEL_UP_SPEED_PER_LEVEL = 0.15

// 6 module slots: 3 specialized (exactly one cannon/armor/engine at a time)
// plus 3 generic utility slots. A module occupies exactly one slot of its
// own type; buying a new one of the same type replaces whatever was there.
export const MODULE_SLOT = {
  CANNON: 'cannon',
  ARMOR: 'armor',
  ENGINE: 'engine',
  UTILITY: 'utility',
}
export const UTILITY_SLOT_COUNT = 3

// Cannon/armor/engine modules feed directly into the same attack/defense/
// speed stats level-ups do. Utility modules are distinct perks instead of
// more of the same three stats: faster rocket/turbo cooldowns, more max HP,
// or bonus gold from kills.
export const MODULE_CATALOG = [
  { id: 'cannon_mk1', name: 'Mk1 Cannon', slot: MODULE_SLOT.CANNON, cost: 150, attack: 8 },
  { id: 'cannon_mk2', name: 'Mk2 Cannon', slot: MODULE_SLOT.CANNON, cost: 350, attack: 18 },
  { id: 'armor_mk1', name: 'Plated Hull', slot: MODULE_SLOT.ARMOR, cost: 150, defense: 0.08 },
  { id: 'armor_mk2', name: 'Reinforced Hull', slot: MODULE_SLOT.ARMOR, cost: 350, defense: 0.16 },
  { id: 'engine_mk1', name: 'Tuned Thrusters', slot: MODULE_SLOT.ENGINE, cost: 150, speed: 1.5 },
  { id: 'engine_mk2', name: 'Overdrive Engine', slot: MODULE_SLOT.ENGINE, cost: 350, speed: 3 },
  { id: 'utility_cooldown', name: 'Cooldown Coil', slot: MODULE_SLOT.UTILITY, cost: 200, cooldownReduction: 0.2 },
  { id: 'utility_hullpatch', name: 'Hull Patch Kit', slot: MODULE_SLOT.UTILITY, cost: 200, bonusMaxHp: 40 },
  { id: 'utility_scanner', name: 'Salvage Scanner', slot: MODULE_SLOT.UTILITY, cost: 200, goldGainBonus: 0.25 },
  {
    id: 'utility_threat_scanner',
    name: 'Threat Scanner',
    slot: MODULE_SLOT.UTILITY,
    cost: 250,
    enemyScanner: true,
    desc: 'Marks enemies on screen with [ ]',
  },
]

// Threat Scanner — enemies within this distance of Wando get a [ ] bracket
// drawn around them on screen (main.js projects them, hud.js draws them).
export const SCANNER_RANGE = 140

// How close to her own base the player needs to be for the shop to open.
export const SHOP_RADIUS = 22

// Assist rewards: when an enemy mob or tower is destroyed by someone else
// (an ally mob/tower) while the player is alive within NEARBY_KILL_RADIUS
// of it (ground distance, so altitude doesn't matter), she still gets
// NEARBY_KILL_SHARE of its XP — and, for towers only, the same share of its
// gold. Killing blows by the player herself still pay in full. See
// World.js's awardXp/awardGold.
export const NEARBY_KILL_RADIUS = 30
export const NEARBY_KILL_SHARE = 0.5

// Event log — stored entries capped here (World.js's _logKill); the HUD
// only ever displays the last handful anyway (see hud.js's MAX_LOG_LINES).
export const MAX_LOG_ENTRIES = 50

// The single enemy hero (an aggressive "ace") — distinct from the 5 ally
// hero roles and from the generic creep/bot-hero chase loop entirely:
// stronger stats, flies like a plane (ai.js's aceStep steers it the same
// way Hero.flyForward pilots the player, just AI-driven instead of input-
// driven), hunts the player specifically from much farther away than the
// normal AGGRO_RADIUS, and uses the player's own rocket/turbo kit instead
// of a role ability. See .scratch/wando-gogu-arts/issues/05-ai-behavior.md.
export const ENEMY_ACE_STATS = { hp: 420, damage: 30, attackRange: 12, attackIntervalMs: 450, speed: 11 }
export const ENEMY_ACE_HUNT_RADIUS = 90
// Well outside WANDO_COLLISION_RADIUS — once this close it peels away
// instead of continuing to close distance, so it reads as a fighter plane
// making firing passes rather than beelining into a collision every time.
export const ENEMY_ACE_BREAK_OFF_RADIUS = 6
export const ENEMY_ACE_ROCKET_RANGE = 26
export const ENEMY_ACE_ROCKET_COOLDOWN_MS = 6000
export const ENEMY_ACE_TURBO_COOLDOWN_MS = 7000
// Converts an angular error (radians) into a -1..1 stick value for
// Hero.flyForward's steer.x/y — higher is a snappier (less floaty) turn.
export const ENEMY_ACE_STEER_GAIN = 2.5
