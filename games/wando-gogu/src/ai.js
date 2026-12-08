import { random } from './rng.js'
import * as THREE from 'three'
import {
  PROJECTILE,
  ROCKET_DAMAGE,
  ROCKET_RADIUS,
  ROCKET_SPEED,
  ROCKET_PROXIMITY,
  WANDO_GUN_CONVERGENCE,
  TURBO_DURATION_MS,
  SHIELD_DURATION_MS,
  WANDO_STREAM_OFFSET,
  WANDO_COLLISION_RADIUS,
  COLLISION_BOUNCE_KNOCKBACK,
  COLLISION_ATTACK_LOCKOUT_MS,
  COLLISION_BOUNCE_TURN_DEG,
  PITCH_LIMIT,
  otherTeam,
} from './config.js'
import { apDamage, apRadius, apDuration } from './specials/power.js'
import { unitAttack, botAimDirection, muzzleOf, leadPoint } from './projectiles.js'

const WORLD_UP = new THREE.Vector3(0, 1, 0)

// The player's hero (Wando) is piloted: constant forward flight steered by
// input (Hero.flyForward), fire/ability are manual buttons, not automatic —
// see the 2026-11-25 entries in
// .scratch/wando-gogu-arts/issues/06-controls-camera.md. Every other unit
// (mobs, towers, bot heroes, the ace) runs a data-driven decision tree
// instead (see aiTrees/) — this is the one hard-coded exception, since
// she's not AI-driven at all.
export function aiStep(unit, world, now, dt) {
  if (!unit.alive) return

  // Only start a *new* bounce once any previous one's lockout has cleared —
  // otherwise re-touching the same obstacle every frame while still sliding
  // past it would keep restarting the smooth turn (see bounceOffCollision)
  // from scratch, effectively re-freezing it at the same small angle
  // forever instead of ever finishing the correction.
  // A dash (e.g. Lancer's lance pass) flies straight through enemies.
  const collided = unit.isDashing?.(now) ? null : world.nearestEnemyInRadius(unit, WANDO_COLLISION_RADIUS)
  if (collided && now >= unit.actionLockedUntil) {
    bounceOffCollision(unit, collided, now)
  }
  unit.flyForward(dt, now)
}

// Steers a piloted unit (one with flyForward) toward targetPos by setting
// its steer.x/y intent — the move itself happens in flyForward. Used by the
// decision-tree blocks shared by every tree-driven piloted unit (bot heroes,
// the ace — see blockLibrary.js's seek/flee-target).
export function steerToward(unit, targetPos, gain = 2.5) {
  const dx = targetPos.x - unit.position.x
  const dz = targetPos.z - unit.position.z
  const dy = targetPos.y - unit.position.y
  const desiredYaw = Math.atan2(dx, -dz)
  const desiredPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.atan2(dy, Math.hypot(dx, dz))))
  const normalizeAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a))
  unit.steer.x = Math.max(-1, Math.min(1, normalizeAngle(desiredYaw - unit.yaw) * gain))
  unit.steer.y = Math.max(-1, Math.min(1, (desiredPitch - unit.pitch) * gain))
}

export function attackOnlyStep(unit, world, now) {
  if (!unit.alive) return
  const nearestEnemy = world.nearestEnemyInRadius(unit, unit.attackRange)
  if (nearestEnemy && unit.canAttack(now)) unitAttack(unit, nearestEnemy, world, now)
}

// Where the player's shots actually fly from: the point on the camera's
// aim ray (the crosshair line) level with Wando's own depth. The chase
// camera sits behind and above her looking parallel to her heading, so the
// crosshair line runs CHASE_HEIGHT above her nose and never converges with
// it — firing along it is what makes "on the crosshair" mean "on the bolt's
// path" (see .scratch/wando-gogu-arts/issues/06-controls-camera.md for the
// history). Bolts are still *drawn* leaving her wingtips; effects.js eases
// that visual offset onto the true path over the first moments of flight.
// Falls back to her own nose/forward vector with no aimRay.
function playerFireLine(unit, aimRay) {
  if (!aimRay) return { origin: unit.position.clone(), forward: unit.getForwardVector() }
  const forward = aimRay.direction.clone().normalize()
  const depth = unit.position.clone().sub(aimRay.origin).dot(forward)
  return { origin: aimRay.origin.clone().addScaledVector(forward, Math.max(0, depth)), forward }
}

// Manual fire for the player's hero — called from game/playerControls.js's fire button
// (or auto-fire), a fixed forward-firing gun: no auto-aim, no bending
// toward a target. Each trigger pull launches a twin stream of real
// projectiles (projectiles.js) from left/right of the crosshair line,
// angled to converge on it at WANDO_GUN_CONVERGENCE — like wing-mounted
// guns, a target dead on the crosshair at that range takes both, nearer or
// further it's offset a little either side. Bolts travel at
// PROJECTILE.player.speed and only hit what their path actually reaches,
// so a moving target has to be led (main.js draws a lead indicator).
// `onHit(target)` fires when (if) each bolt lands, for the hit marker.
// Returns true if it fired (false on cooldown / dead).
export function manualAttack(unit, world, now, aimRay, onHit) {
  if (!unit.alive || !unit.canAttack(now)) return false
  unit.lastAttackAt = now

  const { origin, forward } = playerFireLine(unit, aimRay)
  const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize()
  const convergePoint = origin.clone().addScaledVector(forward, WANDO_GUN_CONVERGENCE)
  const spec = PROJECTILE.player
  // Locked on (game/lockOn.js sets unit.lockTarget): each stream is aimed
  // straight at the target's lead point — the marker on screen — instead
  // of along the crosshair, so the steering's lag doesn't cost the shot.
  const locked = unit.lockTarget?.alive ? unit.lockTarget : null
  for (const side of [-1, 1]) {
    const streamOrigin = origin.clone().addScaledVector(right, side * WANDO_STREAM_OFFSET)
    const aimPoint = locked ? leadPoint(streamOrigin, locked, spec.speed) : convergePoint
    world.projectiles.fire({
      owner: unit,
      origin: streamOrigin,
      direction: aimPoint.clone().sub(streamOrigin).normalize(),
      aimedAt: locked ?? undefined,
      speed: spec.speed,
      radius: spec.radius,
      maxRange: unit.attackRange,
      // A kit may boost the gun for a while (Siphon Reactor's Overcharge).
      damage: unit.damage * (unit.kit?.gunDamageMult?.(now) ?? 1),
      onHit,
      visualOrigin: unit.position.clone().addScaledVector(right, side * WANDO_STREAM_OFFSET),
    })
  }
  return true
}

// The player's fire line (see playerFireLine), for kit abilities that
// shoot along the crosshair.
export { playerFireLine }

// Wando's rocket — a special action, distinct from manual fire and Guard
// Up — and also the bots' Fire Rocket block. One bigger, slower projectile
// (ROCKET_SPEED) with a proximity fuse (ROCKET_PROXIMITY): it detonates
// where its path first passes near an enemy, or at max range / the ground,
// and damages everything within ROCKET_RADIUS. The player fires it along
// the crosshair line (`aimRay`, like the gun); a bot passes `target` and
// aims it with the same imperfect lead as its gun (projectiles.js's
// botAimDirection) — and won't waste the cooldown on a target beyond the
// rocket's reach. Returns true if it actually fired. Cooldowns are the
// caller's (Simulation.useSpecial).
export function fireRocket(unit, world, now, aimRay, target = null) {
  if (!unit.alive) return false
  const enemyTeam = otherTeam(unit.team)
  let origin
  let direction
  let maxRange
  if (target && !aimRay) {
    maxRange = Math.max(unit.attackRange * 2, 20)
    if (unit.distanceTo(target) > maxRange * 0.9) return false
    origin = muzzleOf(unit)
    direction = botAimDirection(unit, origin, target, ROCKET_SPEED)
  } else {
    const line = playerFireLine(unit, aimRay)
    origin = line.origin
    direction = line.forward
    // Locked on: the rocket goes for the lead point too (see manualAttack).
    const locked = unit.lockTarget?.alive ? unit.lockTarget : null
    if (locked) direction = leadPoint(origin, locked, ROCKET_SPEED).sub(origin).normalize()
    maxRange = unit.attackRange
  }
  world.projectiles.fire({
    owner: unit,
    kind: 'rocket',
    origin,
    direction,
    speed: ROCKET_SPEED,
    radius: ROCKET_PROXIMITY,
    maxRange,
    damage: 0, // all of it comes from the blast below, direct hit or not
    visualOrigin: aimRay ? unit.position.clone() : undefined,
    onImpact: (point, _hit, impactAt) => {
      world.effects?.spawnExplosion?.(point)
      const damage = ROCKET_DAMAGE * apDamage(unit)
      world.unitsInRadius(point, ROCKET_RADIUS * apRadius(unit), enemyTeam).forEach((u) => u.takeDamage(damage, unit, impactAt))
    },
  })
  return true
}

// Wando's other special action: a temporary speed boost. Returns true if it
// actually activated.
export function activateTurbo(unit, now) {
  if (!unit.alive) return false
  unit.turboUntil = now + TURBO_DURATION_MS * apDuration(unit)
  return true
}

// Wando's third special action: a temporary damage-reduction shield (see
// Unit.takeDamage/config.js's SHIELD_DAMAGE_REDUCTION) — distinct from the
// Guard Up role ability's flat HP-absorption pool. Returns true if it
// actually activated.
export function activateShield(unit, now) {
  if (!unit.alive) return false
  unit.damageReductionUntil = now + SHIELD_DURATION_MS * apDuration(unit)
  return true
}

// towerStep and aceStep used to live here as hard-coded functions; both are
// now expressed as decision trees instead (see aiTrees/ — tower-default.json
// and ace-default.json, executed by aiTrees/interpreter.js's runTree,
// composed from blockLibrary.js's blocks, editable via editor.html). Their
// old logic is preserved as the 'attack' action block's aimMs phase and
// the ace-default.json tree, respectively. fireRocket/activateTurbo below
// are still used directly by both the player (main.js) and the ace's tree
// (blockLibrary.js).

// Deflects the player away from whatever she just flew into instead of
// destroying the ship: nudges her heading a little toward "away from it"
// (so the next several flyForward calls gradually carry her clear, rather
// than reversing in place), nudges her position by a small knockback so
// she isn't still overlapping it next frame (otherwise she'd immediately
// re-collide and never actually clear it), and briefly locks out her gun/
// rocket (main.js checks actionLockedUntil before firing either).
//
// The heading change itself is deliberately small and eased in, not a
// snap: facing fully away from the obstacle could be close to a 180 degree
// flip in the time it takes to read one frame, which looked like a
// teleport/glitch rather than a bounce. Only turning by
// COLLISION_BOUNCE_TURN_DEG — whichever of left/right is the shorter way
// toward "away" — and lerping into it over COLLISION_BOUNCE_TURN_MS (see
// Hero.flyForward) keeps it small and lets the player actually see the
// correction happen.
function bounceOffCollision(unit, obstacle, now) {
  const away = new THREE.Vector3(
    unit.position.x - obstacle.position.x,
    0,
    unit.position.z - obstacle.position.z
  )
  if (away.lengthSq() < 1e-6) {
    // Exact overlap (rare): pick an arbitrary clear direction rather than
    // leaving her pointed nowhere.
    away.set(random() - 0.5, 0, random() - 0.5)
  }
  away.normalize()
  const awayYaw = Math.atan2(away.x, -away.z)
  const turnLimit = THREE.MathUtils.degToRad(COLLISION_BOUNCE_TURN_DEG)
  const delta = Math.atan2(Math.sin(awayYaw - unit.yaw), Math.cos(awayYaw - unit.yaw))
  const clampedDelta = Math.max(-turnLimit, Math.min(turnLimit, delta))
  unit.bounceFromYaw = unit.yaw
  unit.bounceToYaw = unit.yaw + clampedDelta
  unit.bounceStart = now
  unit.position.addScaledVector(away, COLLISION_BOUNCE_KNOCKBACK)
  unit.actionLockedUntil = now + COLLISION_ATTACK_LOCKOUT_MS
}
