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
  { id: 'sequence', kind: 'composite', label: 'Sequence', params: [] },
  { id: 'selector', kind: 'composite', label: 'Selector', params: [] },
  { id: 'all', kind: 'composite', label: 'All (run every child)', params: [] },

  { id: 'has-target', kind: 'condition', label: 'Has Target', params: [] },
  { id: 'target-in-attack-range', kind: 'condition', label: 'Target In Attack Range', params: [] },
  {
    id: 'distance-to-target-below',
    kind: 'condition',
    label: 'Distance To Target Below',
    params: [{ key: 'distance', type: 'number', default: 10 }],
  },
  {
    id: 'distance-to-target-above',
    kind: 'condition',
    label: 'Distance To Target Above',
    params: [{ key: 'distance', type: 'number', default: 10 }],
  },
  {
    id: 'hp-below',
    kind: 'condition',
    label: 'HP Below',
    params: [{ key: 'fraction', type: 'number', default: 0.3 }],
  },
  {
    id: 'off-cooldown',
    kind: 'condition',
    label: 'Off Cooldown',
    params: [
      { key: 'which', type: 'select', options: ['attack', 'rocket', 'turbo'], default: 'attack' },
      { key: 'cooldownMs', type: 'number', default: 6000 },
    ],
  },
  {
    id: 'chance',
    kind: 'condition',
    label: 'Chance',
    params: [{ key: 'probability', type: 'number', default: 0.5 }],
  },

  {
    id: 'acquire-nearest-enemy',
    kind: 'action',
    label: 'Acquire Nearest Enemy',
    params: [{ key: 'radius', type: 'number', default: 90 }],
  },
  {
    id: 'acquire-player',
    kind: 'action',
    label: 'Acquire Player',
    params: [{ key: 'radius', type: 'number', default: 90 }],
  },
  { id: 'seek-target', kind: 'action', label: 'Seek Target', params: [] },
  {
    id: 'flee-target',
    kind: 'action',
    label: 'Flee Target',
    params: [{ key: 'distance', type: 'number', default: 20 }],
  },
  { id: 'seek-objective', kind: 'action', label: 'Seek Objective', params: [] },
  { id: 'fly-forward', kind: 'action', label: 'Fly Forward', params: [] },
  { id: 'basic-attack', kind: 'action', label: 'Basic Attack', params: [] },
  {
    id: 'fire-rocket',
    kind: 'action',
    label: 'Fire Rocket',
    params: [{ key: 'cooldownMs', type: 'number', default: 6000 }],
  },
  {
    id: 'activate-turbo',
    kind: 'action',
    label: 'Activate Turbo',
    params: [{ key: 'cooldownMs', type: 'number', default: 7000 }],
  },
  {
    id: 'collision-death',
    kind: 'action',
    label: 'Collision Death',
    params: [{ key: 'radius', type: 'number', default: 2.2 }],
  },
  {
    id: 'tower-telegraph-attack',
    kind: 'action',
    label: 'Tower Telegraph Attack',
    params: [{ key: 'aimMs', type: 'number', default: 2000 }],
  },
]
