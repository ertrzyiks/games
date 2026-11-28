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
import { fireRocket, activateTurbo } from '../ai.js'

export const STATUS = { SUCCESS: 'success', FAILURE: 'failure' }
const bool = (ok) => (ok ? STATUS.SUCCESS : STATUS.FAILURE)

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

function steerToward(unit, targetPos, gain = 2.5) {
  const dx = targetPos.x - unit.position.x
  const dz = targetPos.z - unit.position.z
  const dy = targetPos.y - unit.position.y
  const PITCH_LIMIT = 0.6
  const desiredYaw = Math.atan2(dx, -dz)
  const desiredPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.atan2(dy, Math.hypot(dx, dz))))
  const normalizeAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a))
  unit.steer.x = Math.max(-1, Math.min(1, normalizeAngle(desiredYaw - unit.yaw) * gain))
  unit.steer.y = Math.max(-1, Math.min(1, (desiredPitch - unit.pitch) * gain))
}

function seekPosition(unit, pos, dt) {
  if (unit.flyForward) steerToward(unit, pos)
  else moveToward(unit, pos, dt)
}

export const CONDITIONS = {
  'has-target': (ctx) => !!(ctx.target && ctx.target.alive),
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
  // Acquire/target
  'acquire-nearest-enemy': (ctx, p) => {
    ctx.target = ctx.world.nearestEnemyInRadius(ctx.unit, p.radius ?? 90)
    return bool(!!ctx.target)
  },
  'acquire-player': (ctx, p) => {
    const player = ctx.world.heroes.find((h) => h.isPlayer && h.alive)
    const inRange = player && ctx.unit.distanceTo(player) <= (p.radius ?? 90)
    if (inRange) ctx.target = player
    return bool(!!inRange)
  },
  // Movement — seekPosition picks the right locomotion for the unit (piloted
  // flyForward-steering vs. ground moveToward) so one block works for any
  // unit type.
  'seek-target': (ctx) => {
    if (!ctx.target || !ctx.target.alive) return STATUS.FAILURE
    seekPosition(ctx.unit, ctx.target.position, ctx.dt)
    return STATUS.SUCCESS
  },
  'flee-target': (ctx, p) => {
    if (!ctx.target || !ctx.target.alive) return STATUS.FAILURE
    const away = new THREE.Vector3().subVectors(ctx.unit.position, ctx.target.position).normalize()
    seekPosition(ctx.unit, ctx.unit.position.clone().addScaledVector(away, p.distance ?? 20), ctx.dt)
    return STATUS.SUCCESS
  },
  'seek-objective': (ctx) => {
    const dest = ctx.unit.getAdvanceTarget ? ctx.unit.getAdvanceTarget() : null
    if (dest) seekPosition(ctx.unit, dest, ctx.dt)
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
  'basic-attack': (ctx) => {
    const { unit, target, world, now } = ctx
    if (!target || !target.alive || !unit.canAttack(now)) return STATUS.FAILURE
    unit.attack(target, now)
    world.effects.triggerAttackEffect(unit, target)
    return STATUS.SUCCESS
  },
  'fire-rocket': (ctx, p) => {
    if (!ctx.target || !ctx.target.alive) return STATUS.FAILURE
    return bool(fireRocket(ctx.unit, ctx.world, ctx.now, undefined, p.cooldownMs))
  },
  'activate-turbo': (ctx, p) => bool(activateTurbo(ctx.unit, ctx.now, p.cooldownMs)),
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
  // see .scratch/wando-gogu-arts/issues/04-towers-base.md. Manages its own
  // state across ticks via unit.aimTarget/aimStart, so (unlike every other
  // action here) it doesn't use ctx.target at all.
  'tower-telegraph-attack': (ctx, p) => {
    const { unit, world, now } = ctx
    const aimMs = p.aimMs ?? 2000
    if (unit.aimTarget && (!unit.aimTarget.alive || unit.distanceTo(unit.aimTarget) > unit.attackRange)) {
      world.effects.cancelAimLine(unit)
      unit.aimTarget = null
    }
    if (unit.aimTarget) {
      world.effects.updateAimLine(unit, unit.aimTarget)
      if (now - unit.aimStart >= aimMs) {
        const target = unit.aimTarget
        world.effects.cancelAimLine(unit)
        unit.aimTarget = null
        unit.attack(target, now)
        world.effects.triggerAttackEffect(unit, target)
      }
      return STATUS.SUCCESS
    }
    if (!unit.canAttack(now)) return STATUS.FAILURE
    const candidate = world.nearestEnemyInRadius(unit, unit.attackRange)
    if (!candidate) return STATUS.FAILURE
    unit.aimTarget = candidate
    unit.aimStart = now
    world.effects.startAimLine(unit, candidate)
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
    description: 'True if a target was acquired earlier in this tick’s tree evaluation and it’s still alive.',
    params: [],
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
    description: 'Sets the current target to the nearest living enemy unit of any kind (hero, creep, tower, or base) within the given radius. Fails (leaves the target unset) if nothing is found.',
    params: [{ key: 'radius', type: 'number', default: 90 }],
  },
  {
    id: 'acquire-player',
    kind: 'action',
    label: 'Acquire Player',
    description: 'Sets the current target to the player’s hero if she’s alive and within the given radius. Fails otherwise, leaving the target unset.',
    params: [{ key: 'radius', type: 'number', default: 90 }],
  },
  {
    id: 'seek-target',
    kind: 'action',
    label: 'Seek Target',
    description: 'Moves/steers this unit toward the current target — flying units turn toward it (an actual move happens on the next Fly Forward), ground units walk straight at it. Fails if there’s no current target.',
    params: [],
  },
  {
    id: 'flee-target',
    kind: 'action',
    label: 'Flee Target',
    description: 'Moves/steers this unit away from the current target, toward a point the given distance beyond it on the opposite side. Fails if there’s no current target.',
    params: [{ key: 'distance', type: 'number', default: 20 }],
  },
  {
    id: 'seek-objective',
    kind: 'action',
    label: 'Seek Objective',
    description: 'Moves/steers this unit toward its side’s objective (the enemy base) — the usual fallback when nothing else to chase was found. Always succeeds.',
    params: [],
  },
  {
    id: 'fly-forward',
    kind: 'action',
    label: 'Fly Forward',
    description: 'Actually advances a piloted unit (one with a flyForward method, like the player or the ace) along its current heading, which Seek Target / Flee Target / Seek Objective only steer toward without moving. Does nothing (but still succeeds) for ground units like creeps.',
    params: [],
  },
  {
    id: 'basic-attack',
    kind: 'action',
    label: 'Basic Attack',
    description: 'Attacks the current target for this unit’s damage, if it exists and the attack is off cooldown. Fails otherwise.',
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
    description: 'Tower-only: finds the nearest enemy in range, aims at it for the given time (with a visible aim line) before actually firing — a dodgeable, telegraphed shot rather than an instant one. Manages its own aim state across ticks, so it doesn’t use an acquired target at all.',
    params: [{ key: 'aimMs', type: 'number', default: 2000 }],
  },
]
