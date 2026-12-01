// The building blocks available to the decision-tree editor (editor.html)
// and executed by the runtime interpreter (interpreter.js). Every block is
// a plain function of (ctx, params) -> boolean (conditions) or -> STATUS
// (actions); `ctx` is a per-tick blackboard shared across one unit's whole
// tree evaluation: { unit, world, now, dt, target }. `target` is set by an
// "acquire" action and read by later nodes in the same tree — a tree that
// never acquires one just never has a target-dependent node succeed.
//
// BLOCK_CATALOG mirrors these same ids with editor-facing metadata (label,
// category, param schema) so the editor's palette and this runtime registry
// can never drift apart — the catalog IS the source of truth for what
// exists; CONDITIONS/ACTIONS just supply the implementation per id.
import * as THREE from 'three'
import { fireRocket, activateTurbo, steerToward } from '../ai.js'

export const STATUS = { SUCCESS: 'success', FAILURE: 'failure' }
const bool = (ok) => (ok ? STATUS.SUCCESS : STATUS.FAILURE)
const WORLD_UP = new THREE.Vector3(0, 1, 0)

function moveToward(unit, dest, dt) {
  const dx = dest.x - unit.mesh.position.x
  const dz = dest.z - unit.mesh.position.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.05) return
  unit.mesh.rotation.y = Math.atan2(dx, -dz)
  const step = Math.min(dist, unit.speed * dt)
  unit.mesh.position.x += (dx / dist) * step
  unit.mesh.position.z += (dz / dist) * step
}

// `gain` only ever matters for a piloted unit (steerToward's own turn-rate
// multiplier) — ground units ignore it, moveToward has no equivalent knob.
function seekPosition(unit, pos, dt, gain) {
  if (unit.flyForward) steerToward(unit, pos, gain)
  else moveToward(unit, pos, dt)
}

export const CONDITIONS = {
  // Checks this unit's persisted currentTarget (see Unit.js and Acquire
  // Nearest Enemy, below) — not just whatever ctx.target happens to hold
  // this tick — so it still reports true on a tick where nothing
  // re-acquired, e.g. for gating re-acquisition itself: selector[Has
  // Target, Acquire Nearest Enemy] only scans for a new target when there
  // isn't a live one already, which is what a unit that needs an
  // uninterrupted lock (a tower mid-telegraph) wants. Also syncs ctx.target
  // from it whenever it's alive, so a later block in the same tick (e.g.
  // Tower Telegraph Attack) sees the carried-over target even on a tick
  // where Acquire itself didn't run. `negate` flips true/false (so one
  // block covers both "has a target" and "doesn't have a target" instead
  // of needing a separate negated block).
  'has-target': (ctx, p) => {
    const has = !!ctx.unit.currentTarget?.alive
    if (has) ctx.target = ctx.unit.currentTarget
    const negate = (p.negate ?? 'false') === 'true'
    return negate ? !has : has
  },
  'target-in-attack-range': (ctx) =>
    !!(ctx.target && ctx.target.alive && ctx.unit.distanceTo(ctx.target) <= ctx.unit.attackRange),
  'distance-to-target-below': (ctx, p) =>
    !!(ctx.target && ctx.target.alive && ctx.unit.distanceTo(ctx.target) < (p.distance ?? 10)),
  'distance-to-target-above': (ctx, p) =>
    !!(ctx.target && ctx.target.alive && ctx.unit.distanceTo(ctx.target) > (p.distance ?? 10)),
  'hp-below': (ctx, p) => ctx.unit.hp / ctx.unit.maxHp < (p.fraction ?? 0.3),
  'off-cooldown': (ctx, p) => {
    const { unit, now } = ctx
    if (p.which === 'rocket') return now - unit.lastRocketAt >= (p.cooldownMs ?? 6000)
    if (p.which === 'turbo') return now - unit.lastTurboAt >= (p.cooldownMs ?? 7000)
    return unit.canAttack(now)
  },
  chance: (ctx, p) => Math.random() < (p.probability ?? 0.5),
}

export const ACTIONS = {
  // Acquire/target. `unitType` ('any' | 'hero' | 'mob' | 'tower' | 'base'
  // | 'player') narrows which kind of enemy counts — 'player' replaces the
  // old dedicated Acquire Player block, since it's just another filter on
  // the same nearest-enemy scan rather than a different search.
  // `attackingKind` ('any' | 'mob' | 'tower' | 'base' | 'hero') is a second
  // filter layer on top of `unitType`: only a candidate whose OWN
  // currentTarget is of that kind counts — e.g. unitType='hero' +
  // attackingKind='tower' finds the nearest enemy hero currently
  // targeting one of our towers. `hpBelowPct` ('100' | '75' | '50' | '25')
  // is a third filter layer: '100' is unrestricted (everyone's at or below
  // full HP), anything lower only counts a candidate at or under that
  // fraction of its own max HP — e.g. '25' for a cleanup/kill-steal
  // behavior that goes after whoever's already nearly dead. Also stashes
  // whatever this finds (or null) onto the unit itself (currentTarget, see
  // Unit.js), which is what attackingKind reads on a later tick from
  // whichever other unit is checking this one — and what Has Target (see
  // CONDITIONS, above) checks to gate re-acquisition itself, for a unit
  // that needs an uninterrupted lock instead of always re-scanning.
  'acquire-nearest-enemy': (ctx, p) => {
    ctx.target = ctx.world.nearestEnemyInRadius(ctx.unit, p.radius ?? 90, p.unitType, p.attackingKind, p.hpBelowPct)
    ctx.unit.currentTarget = ctx.target
    return bool(!!ctx.target)
  },
  // Movement — seekPosition picks the right locomotion for the unit (piloted
  // flyForward-steering vs. ground moveToward) so one block works for any
  // unit type. `which` ('target' | 'objective') selects what to seek: the
  // currently acquired target, or (replacing the old dedicated Seek
  // Objective block) this unit's side's objective (the enemy base) when
  // there's nothing else to chase.
  //
  // Seeking the target: a piloted unit (one with flyForward, e.g. the ace)
  // that's already within attack range aims at a point beside the target
  // (orbiting) instead of dead at its center, when `orbit` is on (the
  // default). Its fly-forward never actually drops to zero speed, but
  // steering straight at the target's exact position lets a fast, tight-
  // turning flier collapse into looping almost in place right on top of it
  // — which reads as "it stopped to shoot" even though it's technically
  // still moving. Orbiting keeps it visibly circling instead, at
  // `orbitDistanceFrac` * attackRange out from the target. Turning `orbit`
  // off makes a piloted unit close in on the target's exact position
  // instead, same as a ground unit always does.
  //
  // Ground units (mobs) always close in regardless of `orbit`: moveToward
  // already stops them cleanly once they're close enough. Whether a tree
  // wants a ground unit to hold its ground once in range instead is a
  // tree-composition question, not something this block decides on its
  // own — see blockLibrary's Target In Attack Range + All for the pattern.
  //
  // `steerGain` is a piloted unit's own turn-rate multiplier (see ai.js's
  // steerToward) — higher snaps onto heading faster, lower drifts/overshoots
  // more, for tuning how twitchy vs. lazy a tree's steering feels.
  seek: (ctx, p) => {
    const { unit, target, dt } = ctx
    const gain = p.steerGain ?? 2.5
    if ((p.which ?? 'target') === 'objective') {
      const dest = unit.getAdvanceTarget ? unit.getAdvanceTarget() : null
      if (dest) seekPosition(unit, dest, dt, gain)
      return STATUS.SUCCESS
    }
    if (!target || !target.alive) return STATUS.FAILURE
    const shouldOrbit = (p.orbit ?? 'true') === 'true' && unit.flyForward && unit.distanceTo(target) <= unit.attackRange
    if (shouldOrbit) {
      const toTarget = new THREE.Vector3().subVectors(target.position, unit.position)
      const tangent = new THREE.Vector3().crossVectors(WORLD_UP, toTarget).normalize()
      const orbitPoint = target.position.clone().addScaledVector(tangent, unit.attackRange * (p.orbitDistanceFrac ?? 0.6))
      seekPosition(unit, orbitPoint, dt, gain)
    } else {
      seekPosition(unit, target.position, dt, gain)
    }
    return STATUS.SUCCESS
  },
  'flee-target': (ctx, p) => {
    if (!ctx.target || !ctx.target.alive) return STATUS.FAILURE
    const away = new THREE.Vector3().subVectors(ctx.unit.position, ctx.target.position).normalize()
    seekPosition(ctx.unit, ctx.unit.position.clone().addScaledVector(away, p.distance ?? 20), ctx.dt)
    return STATUS.SUCCESS
  },
  // Piloted units (anyone with flyForward, e.g. the ace) only actually move
  // once this runs — the seek/flee/objective blocks above just set intent
  // (steer.x/y) for it. A no-op (but still SUCCESS) for ground units.
  'fly-forward': (ctx) => {
    if (ctx.unit.flyForward) ctx.unit.flyForward(ctx.dt, ctx.now)
    return STATUS.SUCCESS
  },
  // Combat
  // Succeeds whenever there's a live target in range — that's "engaging
  // this target," regardless of whether a swing actually lands this exact
  // tick. The cooldown only gates the literal damage (unit.attack), not
  // the reported status, so a tree built as a plain selector[Basic Attack,
  // Seek] holds position the whole time a target is in range: Seek only
  // ever takes over for the one real reason to reposition — no target, or
  // out of range — not because this tick happened to land between hits.
  'basic-attack': (ctx) => {
    const { unit, target, world, now } = ctx
    if (!target || !target.alive) return STATUS.FAILURE
    if (unit.distanceTo(target) > unit.attackRange) return STATUS.FAILURE
    if (unit.canAttack(now)) {
      unit.attack(target, now)
      world.effects.triggerAttackEffect(unit, target)
    }
    return STATUS.SUCCESS
  },
  'fire-rocket': (ctx, p) => {
    if (!ctx.target || !ctx.target.alive) return STATUS.FAILURE
    return bool(fireRocket(ctx.unit, ctx.world, ctx.now, undefined, p.cooldownMs))
  },
  'activate-turbo': (ctx, p) => bool(activateTurbo(ctx.unit, ctx.now, p.cooldownMs)),
  // Every hero's own role ability (Guard Up / Fortify / Piercing Shot /
  // Pulse Wave / Dash Strike — see config.js's HERO_ABILITY, Hero.useAbility)
  // on its role's own cooldown. Distinct from Activate Turbo, which is the
  // player/ace's separate speed-boost kit. Works with or without a current
  // target — a self-buff like Guard Up/Fortify ignores it, the rest need one
  // and simply do nothing without it (Hero.useAbility's own switch handles
  // that), so this block doesn't gate on has-target itself.
  'use-role-ability': (ctx) => {
    if (!ctx.unit.canUseAbility(ctx.now)) return STATUS.FAILURE
    ctx.unit.useAbility(ctx.target, ctx.world, ctx.now)
    return STATUS.SUCCESS
  },
  // A unit that rams something within this radius takes fatal self-damage
  // — the physical "collision destroys the ship" rule, as just another
  // block rather than a hardcoded special case, so it only applies to
  // whichever unit types a tree actually includes it for.
  'collision-death': (ctx, p) => {
    const collided = ctx.world.nearestEnemyInRadius(ctx.unit, p.radius ?? 2.2)
    if (collided) ctx.unit.takeDamage(ctx.unit.hp, collided)
    return STATUS.SUCCESS
  },
  // Tower-only: telegraphs for aimMs before the shot actually lands —
  // see .scratch/wando-gogu-arts/issues/04-towers-base.md. Targeting is a
  // separate upstream step (selector[Has Target, Acquire Nearest Enemy] —
  // see tower-default.json — only scans for a new target when there isn't
  // already a live one) — this block only ever reads ctx.target to START
  // a new aim; once aiming it manages its own state across ticks via
  // unit.aimTarget/aimStart and ignores ctx.target entirely, so a mid-aim
  // tick can't interrupt the shot already in flight.
  'tower-telegraph-attack': (ctx, p) => {
    const { unit, world, now, target } = ctx
    const aimMs = p.aimMs ?? 2000
    if (unit.aimTarget && (!unit.aimTarget.alive || unit.distanceTo(unit.aimTarget) > unit.attackRange)) {
      world.effects.cancelAimLine(unit)
      unit.aimTarget = null
    }
    if (unit.aimTarget) {
      world.effects.updateAimLine(unit, unit.aimTarget)
      if (now - unit.aimStart >= aimMs) {
        const firedAt = unit.aimTarget
        world.effects.cancelAimLine(unit)
        unit.aimTarget = null
        unit.attack(firedAt, now)
        world.effects.triggerAttackEffect(unit, firedAt)
      }
      return STATUS.SUCCESS
    }
    if (!target || !target.alive || unit.distanceTo(target) > unit.attackRange) return STATUS.FAILURE
    if (!unit.canAttack(now)) return STATUS.FAILURE
    unit.aimTarget = target
    unit.aimStart = now
    world.effects.startAimLine(unit, target)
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
    description: 'True if this unit has a live target — its persisted currentTarget (see Acquire Nearest Enemy), not just whatever was acquired earlier this same tick, so it still reports true on a tick where nothing re-acquired. Also syncs ctx.target from it, so a later block sees the carried-over target even without a fresh Acquire this tick. Gating an Acquire Nearest Enemy with this (selector[Has Target, Acquire Nearest Enemy]) acquires only when there isn\'t already a live target — for a unit that needs an uninterrupted lock, like a tower mid-telegraph not retargeting just because something closer wandered into range. "negate" flips the result, for "doesn\'t have a target" instead.',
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
    id: 'acquire-nearest-enemy',
    kind: 'action',
    label: 'Acquire Nearest Enemy',
    description: 'Sets the current target to the nearest living enemy within the given radius, optionally narrowed to one kind (e.g. "player" to only ever target the player\'s hero), optionally further narrowed to only candidates currently targeting a given kind themselves (e.g. unitType=hero + attackingKind=tower finds the nearest enemy hero that\'s currently attacking one of our towers), and optionally narrowed to only candidates at or below a given % of their own max HP (e.g. hpBelowPct=25 for a cleanup/kill-steal behavior that goes after whoever\'s already nearly dead instead of just whoever\'s nearest; 100 is unrestricted). Fails (leaves the target unset) if nothing matching is found. Gate this with a Has Target (selector[Has Target, Acquire Nearest Enemy]) to only scan when this unit doesn\'t already have a live target — for a unit that needs an uninterrupted lock, like a tower mid-telegraph.',
    params: [
      { key: 'radius', type: 'number', default: 90 },
      { key: 'unitType', type: 'select', options: ['any', 'player', 'hero', 'mob', 'tower', 'base'], default: 'any' },
      { key: 'attackingKind', type: 'select', options: ['any', 'mob', 'tower', 'base', 'hero'], default: 'any' },
      { key: 'hpBelowPct', type: 'select', options: ['100', '75', '50', '25'], default: '100' },
    ],
  },
  {
    id: 'seek',
    kind: 'action',
    label: 'Seek',
    description: 'Moves/steers this unit toward either the current target or its side\'s objective (the enemy base), chosen by "which". Seeking the target fails if there is none; seeking the objective always succeeds. Flying units turn toward the destination (an actual move happens on the next Fly Forward); ground units walk straight at it. "orbit" (flying units only, seeking the target, in range) circles at orbitDistanceFrac × attack range instead of closing to the target\'s exact position. "steerGain" is the turn-rate multiplier for flying units — higher snaps onto heading faster.',
    params: [
      { key: 'which', type: 'select', options: ['target', 'objective'], default: 'target' },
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
    description: 'Actually advances a piloted unit (one with a flyForward method, like the player or the ace) along its current heading, which Seek Target / Flee Target / Seek Objective only steer toward without moving. Does nothing (but still succeeds) for ground units like mobs.',
    params: [],
  },
  {
    id: 'basic-attack',
    kind: 'action',
    label: 'Basic Attack',
    description: 'Succeeds whenever the current target exists and is within this unit’s attack range — deals this unit’s damage only once the attack is actually off cooldown, but still reports success on a cooldown tick (it’s still engaging the target, just between swings). Fails only when there’s no target or it’s out of range. Safe to use directly in a selector (e.g. selector[Basic Attack, Seek]) without a separate range condition around it — Seek only takes over for an actual reason to reposition, not because this tick landed between hits.',
    params: [],
  },
  {
    id: 'fire-rocket',
    kind: 'action',
    label: 'Fire Rocket',
    description: 'Fires a rocket toward the current target on the given cooldown (independent of the basic attack’s own cooldown). Fails if there’s no target or the rocket is still cooling down.',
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
  {
    id: 'tower-telegraph-attack',
    kind: 'action',
    label: 'Tower Telegraph Attack',
    description: 'Tower-only: starts aiming at the current target (with a visible aim line) for the given time before actually firing — a dodgeable, telegraphed shot rather than an instant one. Needs an Acquire Nearest Enemy earlier in the tree to set that target (gated by a Has Target — selector[Has Target, Acquire Nearest Enemy] — so a shot already in progress can\'t get retargeted mid-aim). Fails to start a new aim without a target in range; once aiming, ignores the current target and manages its own aim state across ticks until it fires.',
    params: [{ key: 'aimMs', type: 'number', default: 2000 }],
  },
]
