// The building blocks available to the decision-tree editor (editor.html)
// and executed by the runtime interpreter (interpreter.js). Every block is
// a plain function of (ctx, params) -> boolean (conditions) or -> STATUS
// (actions); `ctx` is a per-tick blackboard shared across one unit's whole
// tree evaluation: { unit, world, now, dt }. There is no separate "acquire"
// step and no shared per-tick target field — Move and Attack each do their
// own targeting internally (same nearestEnemyInRadius filters, merged in as
// their own params) and publish the result onto unit.currentTarget, which
// is what everything else here (Flee Target, Fire Rocket, Use Role Ability,
// the Has Target / *-To-Target-* conditions, and another unit's own
// attackingKind filter) reads. Hiding the target inside Move/Attack this
// way means a tree never needs a dedicated targeting node just to feed
// them — see .scratch/wando-gogu-arts/issues/09-ai-decision-trees.md.
//
// BLOCK_CATALOG mirrors these same ids with editor-facing metadata (label,
// category, param schema) so the editor's palette and this runtime registry
// can never drift apart — the catalog IS the source of truth for what
// exists; CONDITIONS/ACTIONS just supply the implementation per id.
import { random } from '../rng.js'
import * as THREE from 'three'
import { steerToward } from '../ai.js'
import { unitAttack } from '../projectiles.js'

export const STATUS = { SUCCESS: 'success', FAILURE: 'failure' }
const bool = (ok) => (ok ? STATUS.SUCCESS : STATUS.FAILURE)
const WORLD_UP = new THREE.Vector3(0, 1, 0)
// Scratch vectors for the blocks below — they run for every unit every
// tick, so they reuse these instead of allocating.
const _toTarget = new THREE.Vector3()
const _tangent = new THREE.Vector3()
const _point = new THREE.Vector3()

function moveToward(unit, dest, dt) {
  const dx = dest.x - unit.position.x
  const dz = dest.z - unit.position.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.05) return
  unit.mesh.rotation.y = Math.atan2(dx, -dz)
  const step = Math.min(dist, unit.speed * dt)
  unit.position.x += (dx / dist) * step
  unit.position.z += (dz / dist) * step
}

// `gain` only ever matters for a piloted unit (steerToward's own turn-rate
// multiplier) — ground units ignore it, moveToward has no equivalent knob.
function seekPosition(unit, pos, dt, gain) {
  if (unit.flyForward) steerToward(unit, pos, gain)
  else moveToward(unit, pos, dt)
}

// Shared by Move and Attack (both carry the same targeting params, merged
// in from the old standalone Acquire block — see their own doc comments).
// 'custom' uses `radius` as-is; 'withinAttackRange' uses this unit's own
// attackRange (so it only ever finds something already attackable, without
// having to keep radius in sync with attackRange by hand); 'unlimited'
// skips the distance cutoff entirely instead of needing a magic huge radius
// like the old 100000/100 values did.
function resolveRadius(unit, p) {
  if (p.radiusMode === 'withinAttackRange') return unit.attackRange
  if (p.radiusMode === 'unlimited') return Infinity
  return p.radius ?? 90
}

export const CONDITIONS = {
  // Checks this unit's persisted currentTarget (see Unit.js and Move/
  // Attack, below) — whichever of them last found/published one, not
  // something this condition itself sets. `negate` flips true/false (so
  // one block covers both "has a target" and "doesn't have a target"
  // instead of needing a separate negated block).
  'has-target': (ctx, p) => {
    const has = !!ctx.unit.currentTarget?.alive
    const negate = (p.negate ?? 'false') === 'true'
    return negate ? !has : has
  },
  'target-in-attack-range': (ctx) => {
    const t = ctx.unit.currentTarget
    return !!(t && t.alive && ctx.unit.distanceTo(t) <= ctx.unit.attackRange)
  },
  'distance-to-target-below': (ctx, p) => {
    const t = ctx.unit.currentTarget
    return !!(t && t.alive && ctx.unit.distanceTo(t) < (p.distance ?? 10))
  },
  'distance-to-target-above': (ctx, p) => {
    const t = ctx.unit.currentTarget
    return !!(t && t.alive && ctx.unit.distanceTo(t) > (p.distance ?? 10))
  },
  'hp-below': (ctx, p) => ctx.unit.hp / ctx.unit.maxHp < (p.fraction ?? 0.3),
  'off-cooldown': (ctx, p) => {
    const { unit, now } = ctx
    if (p.which === 'rocket') return now - unit.lastRocketAt >= ctx.world.specialCooldownMs(unit, 'rocket', p.cooldownMs ?? 6000)
    if (p.which === 'turbo') return now - unit.lastTurboAt >= ctx.world.specialCooldownMs(unit, 'turbo', p.cooldownMs ?? 7000)
    return unit.canAttack(now)
  },
  chance: (ctx, p) => random() < (p.probability ?? 0.5),
}

export const ACTIONS = {
  // Movement + targeting, merged into one block (see this file's header
  // comment) — simple by design, no stickiness: every tick, scan for the
  // nearest living enemy matching `unitType`/`attackingKind`/`hpBelowPct`/
  // `radiusMode`+`radius` (identical filters the old standalone Acquire
  // block had) and move straight toward it; if the match changes from one
  // tick to the next (died, or something else is now nearest), this just
  // moves toward the new one next tick — no commitment to protect, unlike
  // Attack. Publishes whatever it found (or null) onto unit.currentTarget.
  // Falls back to this unit's side's objective (the enemy base) when
  // nothing matches, so this always succeeds — there's always something to
  // do, either chase or advance.
  //
  // A piloted unit (one with flyForward, e.g. the ace) already within
  // attack range of its target aims at a point beside it (orbiting)
  // instead of dead at its center, when `orbit` is on (the default) —
  // steering straight at the target's exact position lets a fast, tight-
  // turning flier collapse into looping almost in place right on top of it,
  // which reads as "it stopped to shoot" even though it's technically still
  // moving; orbiting keeps it visibly circling instead, at
  // `orbitDistanceFrac` × attack range out from the target. `steerGain` is
  // that piloted unit's own turn-rate multiplier (see ai.js's steerToward)
  // — higher snaps onto heading faster. Ground units ignore both — they
  // always just close straight in, and moveToward already stops them
  // cleanly once they're there.
  move: (ctx, p) => {
    const { unit, dt } = ctx
    const gain = p.steerGain ?? 2.5
    const found = ctx.world.nearestEnemyInRadius(unit, resolveRadius(unit, p), p.unitType, p.attackingKind, p.hpBelowPct)
    unit.currentTarget = found
    if (found) {
      const shouldOrbit = (p.orbit ?? 'true') === 'true' && unit.flyForward && unit.distanceTo(found) <= unit.attackRange
      if (shouldOrbit) {
        _toTarget.subVectors(found.position, unit.position)
        _tangent.crossVectors(WORLD_UP, _toTarget).normalize()
        _point.copy(found.position).addScaledVector(_tangent, unit.attackRange * (p.orbitDistanceFrac ?? 0.6))
        seekPosition(unit, _point, dt, gain)
      } else {
        seekPosition(unit, found.position, dt, gain)
      }
      return STATUS.SUCCESS
    }
    const dest = unit.getAdvanceTarget ? unit.getAdvanceTarget() : null
    if (dest) seekPosition(unit, dest, dt, gain)
    return STATUS.SUCCESS
  },
  'flee-target': (ctx, p) => {
    const t = ctx.unit.currentTarget
    if (!t || !t.alive) return STATUS.FAILURE
    const away = _toTarget.subVectors(ctx.unit.position, t.position).normalize()
    seekPosition(ctx.unit, _point.copy(ctx.unit.position).addScaledVector(away, p.distance ?? 20), ctx.dt)
    return STATUS.SUCCESS
  },
  // Piloted units (anyone with flyForward, e.g. the ace) only actually move
  // once this runs — Move/Flee Target above only steer toward a heading
  // without moving. A no-op (but still SUCCESS) for ground units.
  'fly-forward': (ctx) => {
    if (ctx.unit.flyForward) ctx.unit.flyForward(ctx.dt, ctx.now)
    return STATUS.SUCCESS
  },
  // Combat + targeting, merged into one block the same way Move is (see
  // this file's header comment and Move's own doc comment for the shared
  // unitType/attackingKind/hpBelowPct/radiusMode/radius filters) — but
  // unlike Move, Attack is NOT simple: it's a 3-phase cycle (aim, shot,
  // cooldown) that has to survive being re-evaluated every tick without
  // either getting stolen by a merely-closer candidate mid-aim, or letting
  // a target change get silently dropped, or letting the cooldown itself
  // be gamed by swapping actions around it. The aim phase's length is
  // unit.aimMs (Unit.js) — a property of what kind of unit this is, not
  // something a tree specifies (0 for everyone but towers, which get a
  // dodgeable telegraphed shot instead of an instant one — see
  // TOWER_STATS.aimMs); the aim-line visual is simply skipped at aimMs=0,
  // so nothing tower-specific lives here either.
  //
  // State lives on the unit, not here (one Attack node can be anywhere in
  // the tree and still pick up where it left off): unit.attackTarget is
  // the in-progress aim's target (null when idle), unit.attackAimStart is
  // when that aim began, and unit.lastAttackAt (Unit.js, shared with
  // canAttack) is set only at the instant a shot fires — that's the sole
  // cooldown gate, and it's never touched by anything below except the
  // literal moment of firing, so no sequence of interruptions can cheat it.
  //
  // Once committed (mid-aim), a fresh scan every tick would be pointless
  // churn and wrong besides — the whole point of committing is that a
  // target change mid-cycle doesn't steal the shot, so the *next* scan
  // only happens once this cycle actually ends (fires, or the committed
  // target dies/leaves range first). That's the "1-slot queue": whatever
  // the scan finds right when a new cycle is about to start is what gets
  // used, nothing more elaborate than that.
  //
  // Interruption: if the tree didn't call this node on the immediately
  // preceding tick (it ran some other action instead, e.g. Move), any
  // in-progress aim is cancelled outright — switching off Attack stops
  // aiming. Detected by comparing `now` against attackLastTickAt (stamped
  // every time this actually runs) to roughly one tick's worth of time;
  // cooldown is unaffected either way, per the paragraph above.
  attack: (ctx, p) => {
    const { unit, world, now, dt } = ctx
    const aimMs = Math.max(0, unit.aimMs ?? 0)

    // `now`/attackLastTickAt are ms (performance.now() convention, same as
    // aimMs/attackIntervalMs); `dt` is seconds (unit.speed*dt convention) —
    // converted to ms here before comparing, since mixing the two units
    // would flag a false interruption on literally every tick.
    if (unit.attackTarget && unit.attackLastTickAt != null && now - unit.attackLastTickAt > dt * 1000 * 1.5 + 1) {
      if (aimMs > 0) world.effects.cancelAimLine(unit)
      unit.attackTarget = null
    }
    unit.attackLastTickAt = now

    if (unit.attackTarget) {
      if (!unit.attackTarget.alive || unit.distanceTo(unit.attackTarget) > unit.attackRange) {
        if (aimMs > 0) world.effects.cancelAimLine(unit)
        unit.attackTarget = null
        // Falls through to the idle scan below, same tick — a cancelled
        // aim immediately looks for something new to commit to instead of
        // waiting a whole extra tick to notice.
      } else {
        if (aimMs > 0) world.effects.updateAimLine(unit, unit.attackTarget)
        if (now - unit.attackAimStart >= aimMs) {
          const firedAt = unit.attackTarget
          if (aimMs > 0) world.effects.cancelAimLine(unit)
          unit.attackTarget = null
          unitAttack(unit, firedAt, world, now)
        }
        return STATUS.SUCCESS
      }
    }

    const candidate = world.nearestEnemyInRadius(unit, resolveRadius(unit, p), p.unitType, p.attackingKind, p.hpBelowPct)
    if (!candidate || unit.distanceTo(candidate) > unit.attackRange) return STATUS.FAILURE
    unit.currentTarget = candidate

    // Something in range — hold position for it regardless of cooldown
    // (engaging it is still the right call between swings), but only
    // actually start a new aim cycle once off cooldown.
    if (unit.canAttack(now)) {
      unit.attackTarget = candidate
      unit.attackAimStart = now
      if (aimMs > 0) {
        world.effects.startAimLine(unit, candidate)
      } else {
        // Instant — resolve the whole cycle this same tick instead of
        // waiting one extra tick just to notice aimMs has already elapsed.
        unit.attackTarget = null
        unitAttack(unit, candidate, world, now)
      }
    }
    return STATUS.SUCCESS
  },
  'fire-rocket': (ctx, p) => {
    const t = ctx.unit.currentTarget
    if (!t || !t.alive) return STATUS.FAILURE
    return bool(ctx.world.useSpecial(ctx.unit, 'rocket', ctx.now, { target: t, baseCooldownMs: p.cooldownMs }))
  },
  'activate-turbo': (ctx, p) => bool(ctx.world.useSpecial(ctx.unit, 'turbo', ctx.now, { baseCooldownMs: p.cooldownMs })),
  // Every hero's own role ability (Guard Up / Fortify / Piercing Shot /
  // Pulse Wave / Dash Strike — see config.js's HERO_ABILITY, Hero.useAbility)
  // on its role's own cooldown. Distinct from Activate Turbo, which is the
  // player/ace's separate speed-boost kit. Works with or without a current
  // target — a self-buff like Guard Up/Fortify ignores it, the rest need one
  // and simply do nothing without it (Hero.useAbility's own switch handles
  // that), so this block doesn't gate on has-target itself.
  'use-role-ability': (ctx) => bool(ctx.world.useRoleAbility(ctx.unit, ctx.now)),
  // A unit that rams something within this radius takes fatal self-damage
  // — the physical "collision destroys the ship" rule, as just another
  // block rather than a hardcoded special case, so it only applies to
  // whichever unit types a tree actually includes it for.
  'collision-death': (ctx, p) => {
    const collided = ctx.world.nearestEnemyInRadius(ctx.unit, p.radius ?? 2.2)
    if (collided) ctx.unit.takeDamage(ctx.unit.hp, collided, ctx.now)
    return STATUS.SUCCESS
  },
}

// Editor-facing metadata — param schemas drive the editor's auto-generated
// forms. `kind` is 'composite' | 'condition' | 'action' (composites are
// handled by the interpreter directly, not via CONDITIONS/ACTIONS).
export const BLOCK_CATALOG = [
  {
    id: 'sequence',
    kind: 'composite',
    label: 'Sequence',
    description: 'Runs its children in order and stops at the first one that fails. Succeeds only if every child succeeds — use for "do A, then B, then C, all required."',
    params: [],
  },
  {
    id: 'selector',
    kind: 'composite',
    label: 'Selector',
    description: 'Runs its children in order and stops at the first one that succeeds. Fails only if every child fails — use for "try A, else B, else C."',
    params: [],
  },
  {
    id: 'all',
    kind: 'composite',
    label: 'All (run every child)',
    description: 'Runs every child regardless of whether earlier ones succeeded or failed, and always succeeds itself. Use for independent checks that shouldn’t block each other, like "try to attack, and separately try a rocket, and separately try turbo."',
    params: [],
  },

  {
    id: 'has-target',
    kind: 'condition',
    label: 'Has Target',
    description: 'True if this unit has a live target — its persisted currentTarget, published by whichever of Move/Attack last found one (not something this condition sets itself). "negate" flips the result, for "doesn\'t have a target" instead.',
    params: [{ key: 'negate', type: 'select', options: ['false', 'true'], default: 'false' }],
  },
  {
    id: 'target-in-attack-range',
    kind: 'condition',
    label: 'Target In Attack Range',
    description: 'True if the current target exists and is within this unit’s attack range.',
    params: [],
  },
  {
    id: 'distance-to-target-below',
    kind: 'condition',
    label: 'Distance To Target Below',
    description: 'True if there’s a current target and the distance to it is less than the given value.',
    params: [{ key: 'distance', type: 'number', default: 10 }],
  },
  {
    id: 'distance-to-target-above',
    kind: 'condition',
    label: 'Distance To Target Above',
    description: 'True if there’s a current target and the distance to it is greater than the given value.',
    params: [{ key: 'distance', type: 'number', default: 10 }],
  },
  {
    id: 'hp-below',
    kind: 'condition',
    label: 'HP Below',
    description: 'True if this unit’s current HP fraction (hp / maxHp) is below the given value (0–1).',
    params: [{ key: 'fraction', type: 'number', default: 0.3 }],
  },
  {
    id: 'off-cooldown',
    kind: 'condition',
    label: 'Off Cooldown',
    description: 'True if the chosen action (attack, rocket, or turbo) is ready to use again. For rocket/turbo, checks against the given cooldown value, not a fixed constant.',
    params: [
      { key: 'which', type: 'select', options: ['attack', 'rocket', 'turbo'], default: 'attack' },
      { key: 'cooldownMs', type: 'number', default: 6000 },
    ],
  },
  {
    id: 'chance',
    kind: 'condition',
    label: 'Chance',
    description: 'True at random, independently each time it’s evaluated, with the given probability (0–1) — use to add unpredictability to a tree.',
    params: [{ key: 'probability', type: 'number', default: 0.5 }],
  },

  {
    id: 'move',
    kind: 'action',
    label: 'Move',
    description: 'Finds the nearest living enemy matching the given filters — unitType, attackingKind (only a candidate currently targeting that kind itself, e.g. unitType=hero+attackingKind=tower finds an enemy hero currently attacking one of our towers), hpBelowPct (only a candidate at or below that % of its own max HP, for cleanup/kill-steal; 100 is unrestricted), and radiusMode/radius (custom distance, this unit\'s own attack range, or unlimited) — and moves straight toward it. No commitment: if the match changes from one tick to the next, this simply moves toward the new one. Falls back to advancing toward this side\'s objective (the enemy base) when nothing matches, so it always succeeds. "orbit"/"orbitDistanceFrac"/"steerGain" are piloted-unit-only (e.g. the ace) — circle at a distance once in range instead of closing to the target\'s exact point; ground units ignore them.',
    params: [
      { key: 'radiusMode', type: 'select', options: ['custom', 'withinAttackRange', 'unlimited'], default: 'custom' },
      { key: 'radius', type: 'number', default: 90, showIf: (params) => (params.radiusMode ?? 'custom') === 'custom' },
      { key: 'unitType', type: 'select', options: ['any', 'player', 'hero', 'mob', 'tower', 'base'], default: 'any' },
      { key: 'attackingKind', type: 'select', options: ['any', 'mob', 'tower', 'base', 'hero'], default: 'any' },
      { key: 'hpBelowPct', type: 'select', options: ['100', '75', '50', '25'], default: '100' },
      { key: 'orbit', type: 'select', options: ['true', 'false'], default: 'true' },
      { key: 'orbitDistanceFrac', type: 'number', default: 0.6 },
      { key: 'steerGain', type: 'number', default: 2.5 },
    ],
  },
  {
    id: 'flee-target',
    kind: 'action',
    label: 'Flee Target',
    description: 'Moves/steers this unit away from the current target, toward a point the given distance beyond it on the opposite side. Fails if there’s no current target.',
    params: [{ key: 'distance', type: 'number', default: 20 }],
  },
  {
    id: 'fly-forward',
    kind: 'action',
    label: 'Fly Forward',
    description: 'Actually advances a piloted unit (one with a flyForward method, like the player or the ace) along its current heading, which Move / Flee Target only steer toward without moving. Does nothing (but still succeeds) for ground units like mobs.',
    params: [],
  },
  {
    id: 'attack',
    kind: 'action',
    label: 'Attack',
    description: 'Finds the nearest living enemy matching the given filters (same unitType/attackingKind/hpBelowPct/radiusMode/radius as Move) within actual attack range and engages it as a 3-phase cycle: aim, shot, cooldown. The aim phase\'s length is this unit\'s own aimMs (0 = instant for everyone but towers, which telegraph a dodgeable shot instead) — a property of the unit, not something set here. Once committed to a target it keeps aiming at that one regardless of what a fresh scan would now find — a merely-closer candidate doesn\'t steal the shot — only losing it outright (dies, or leaves range) cancels early and looks for someone else the same tick. Succeeds whenever a target is in range, even mid-cooldown (still engaging it, just between swings) — fails only with nothing in range at all, so selector[Attack, Move] holds position correctly. If this node isn\'t reached on some tick (the tree ran a different action instead, e.g. Move), any in-progress aim is interrupted next time it does run — but the cooldown itself always reflects real elapsed time since the last shot, so swapping actions around it can\'t speed it up.',
    params: [
      { key: 'radiusMode', type: 'select', options: ['custom', 'withinAttackRange', 'unlimited'], default: 'withinAttackRange' },
      { key: 'radius', type: 'number', default: 90, showIf: (params) => (params.radiusMode ?? 'custom') === 'custom' },
      { key: 'unitType', type: 'select', options: ['any', 'player', 'hero', 'mob', 'tower', 'base'], default: 'any' },
      { key: 'attackingKind', type: 'select', options: ['any', 'mob', 'tower', 'base', 'hero'], default: 'any' },
      { key: 'hpBelowPct', type: 'select', options: ['100', '75', '50', '25'], default: '100' },
    ],
  },
  {
    id: 'fire-rocket',
    kind: 'action',
    label: 'Fire Rocket',
    description: 'Fires a rocket at the current target (aimed with the same imperfect lead as this unit’s gun, so it can miss) on the given cooldown (independent of Attack’s own cooldown). Fails if there’s no current target, it’s beyond the rocket’s reach, or the rocket is still cooling down.',
    params: [{ key: 'cooldownMs', type: 'number', default: 6000 }],
  },
  {
    id: 'activate-turbo',
    kind: 'action',
    label: 'Activate Turbo',
    description: 'Activates a temporary speed boost on the given cooldown. Fails if it’s still cooling down.',
    params: [{ key: 'cooldownMs', type: 'number', default: 7000 }],
  },
  {
    id: 'use-role-ability',
    kind: 'action',
    label: 'Use Role Ability',
    description: 'Activates this hero’s own role ability (Guard Up, Fortify, Piercing Shot, Pulse Wave, or Dash Strike, depending on its role) on that role’s cooldown, aimed at the current target where the ability needs one. Fails if the ability is still cooling down.',
    params: [],
  },
  {
    id: 'collision-death',
    kind: 'action',
    label: 'Collision Death',
    description: 'Instantly destroys this unit if an enemy unit is within the given radius — the physical "ramming" rule. Always succeeds (whether or not a collision actually happened), so it’s safe to run every tick without blocking the rest of the tree.',
    params: [{ key: 'radius', type: 'number', default: 2.2 }],
  },
]
