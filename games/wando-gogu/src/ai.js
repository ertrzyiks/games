import * as THREE from 'three'
import {
  AGGRO_RADIUS,
  FIRE_RAY_TOLERANCE,
  FIRE_RAY_SPREAD,
  TOWER_AIM_MS,
  ROCKET_COOLDOWN_MS,
  ROCKET_DAMAGE,
  ROCKET_RADIUS,
  ROCKET_EXTRA_TOLERANCE,
  TURBO_DURATION_MS,
  TURBO_COOLDOWN_MS,
  WANDO_STREAM_OFFSET,
  WANDO_COLLISION_RADIUS,
  PITCH_LIMIT,
  ENEMY_ACE_HUNT_RADIUS,
  ENEMY_ACE_BREAK_OFF_RADIUS,
  ENEMY_ACE_ROCKET_RANGE,
  ENEMY_ACE_ROCKET_COOLDOWN_MS,
  ENEMY_ACE_TURBO_COOLDOWN_MS,
  ENEMY_ACE_STEER_GAIN,
  otherTeam,
} from './config.js'

const WORLD_UP = new THREE.Vector3(0, 1, 0)

// One shared behavior loop for creeps and bot heroes: chase the nearest
// enemy, attack automatically once in range, else advance — see
// .scratch/wando-gogu-arts/issues/05-ai-behavior.md. The player's hero
// (Wando) is piloted instead: constant forward flight steered by input
// (Hero.flyForward), fire/ability are manual buttons, not automatic — see
// the 2026-11-25 entries in .scratch/wando-gogu-arts/issues/06-controls-camera.md.
export function aiStep(unit, world, now, dt) {
  if (!unit.alive) return

  if (unit.kind === 'hero' && unit.isPlayer) {
    // A real collision destroys the ship outright, not just the normal
    // attack-range damage trade every other unit resolves at range — see
    // .scratch/wando-gogu-arts/issues/06-controls-camera.md.
    const collided = world.nearestEnemyInRadius(unit, WANDO_COLLISION_RADIUS)
    if (collided) {
      unit.takeDamage(unit.hp, collided)
      return
    }
    unit.flyForward(dt, now)
    return
  }

  const nearestEnemy = world.nearestEnemyInRadius(unit, AGGRO_RADIUS)

  if (nearestEnemy) {
    const dist = unit.distanceTo(nearestEnemy)
    if (dist <= unit.attackRange) {
      if (unit.canAttack(now)) {
        unit.attack(nearestEnemy, now)
        world.effects.triggerAttackEffect(unit, nearestEnemy)
      }
      if (unit.kind === 'hero' && unit.canUseAbility(now)) {
        unit.useAbility(nearestEnemy, world, now)
      }
      return
    }
    moveToward(unit, nearestEnemy.position, dt)
    return
  }

  const dest = unit.getAdvanceTarget ? unit.getAdvanceTarget() : null
  if (dest) moveToward(unit, dest, dt)
}

export function attackOnlyStep(unit, world, now) {
  if (!unit.alive) return
  const nearestEnemy = world.nearestEnemyInRadius(unit, unit.attackRange)
  if (nearestEnemy && unit.canAttack(now)) {
    unit.attack(nearestEnemy, now)
    world.effects.triggerAttackEffect(unit, nearestEnemy)
  }
}

// Manual fire for the player's hero — called from main.js's fire button, a
// fixed forward-firing gun like a WWII fighter's: no auto-aim, no bending
// toward a *target*. But it IS cheated to match the crosshair exactly:
// `aimRay` (origin/direction straight from the camera, computed in main.js)
// is what's actually raycast, not Wando's own nose/forward vector. A
// third-person camera sits above her, so a shot along her true forward
// vector only ever reads as "landing below the crosshair" at any finite
// range (parallel lines offset by the camera's height never truly
// converge) — see .scratch/wando-gogu-arts/issues/06-controls-camera.md for
// the two correction attempts before this one. Firing from the camera's own
// ray makes the two identical by construction. Falls back to her own
// forward vector if no aimRay is given.
//
// Fires as a twin parallel stream (two independent hit-checks, offset left
// and right of the aim ray by WANDO_STREAM_OFFSET), not a single shot — each
// stream can land its own hit, so a target that's hit by both takes double
// damage. Returns whichever target was hit (if any), or null on a total
// miss/cooldown.
export function manualAttack(unit, world, now, aimRay) {
  if (!unit.alive || !unit.canAttack(now)) return null
  unit.lastAttackAt = now

  const baseOrigin = aimRay ? aimRay.origin : unit.position
  const forward = aimRay ? aimRay.direction : unit.getForwardVector()
  const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize()

  let hitTarget = null
  for (const side of [-1, 1]) {
    const streamOrigin = baseOrigin.clone().addScaledVector(right, side * WANDO_STREAM_OFFSET)
    const streamRay = { origin: streamOrigin, direction: forward }
    const hit = findForwardTarget(unit, world, 0, streamRay)
    const shotDistance = hit ? hit.forwardDist : unit.attackRange
    const endpoint = streamOrigin.clone().addScaledVector(forward, shotDistance)
    // Visual origin stays anchored to Wando's own ship (offset the same way,
    // just relative to her position instead of the camera's) so the twin
    // streams visibly come from her, not from the camera overhead.
    const visualOrigin = unit.position.clone().addScaledVector(right, side * WANDO_STREAM_OFFSET)
    world.effects.triggerStraightShot(unit, endpoint, visualOrigin)
    if (hit) {
      hit.target.takeDamage(unit.damage, unit)
      hitTarget = hit.target
    }
  }
  return hitTarget
}

// Hit detection only (never changes the shot's direction): the nearest
// enemy within tolerance of the exact forward line, out to attackRange.
// Tolerance widens with distance (FIRE_RAY_TOLERANCE near, +FIRE_RAY_SPREAD
// per unit of range) — a flat tolerance made long-range hits require
// near-pixel-perfect alignment, which read as "shots do nothing far away."
// `extraTolerance` lets a bigger projectile (the rocket) be more forgiving
// than the gun without duplicating this whole scan. `aimRay` (see
// manualAttack) overrides the ray's origin/direction — bots never pass one,
// only the player's cheated-to-the-crosshair shots do.
// Returns { target, forwardDist } or null.
function findForwardTarget(unit, world, extraTolerance = 0, aimRay) {
  const origin = aimRay ? aimRay.origin : unit.position
  const forward = aimRay ? aimRay.direction : unit.getForwardVector()
  let best = null
  let bestForwardDist = unit.attackRange
  for (const other of world.allAlive()) {
    if (other.team === unit.team || other === unit) continue
    const toOther = other.position.clone().sub(origin)
    const forwardDist = toOther.dot(forward) // how far along the ray
    if (forwardDist <= 0 || forwardDist > bestForwardDist) continue
    const lateralDist = toOther.addScaledVector(forward, -forwardDist).length() // perpendicular offset
    const tolerance = FIRE_RAY_TOLERANCE + forwardDist * FIRE_RAY_SPREAD + extraTolerance
    if (lateralDist > tolerance) continue
    best = { target: other, forwardDist }
    bestForwardDist = forwardDist
  }
  return best
}

// Wando's rocket — a special action, distinct from manual fire and Guard
// Up. Fires along the camera's aim ray (see manualAttack's comment on
// `aimRay`) as one bigger, slower, more forgiving-to-aim projectile.
// Explodes in a radius wherever it lands — on a direct hit's position, or
// at max range if nothing was hit. Returns true if it actually fired (false
// if on cooldown).
export function fireRocket(unit, world, now, aimRay, cooldownMs = ROCKET_COOLDOWN_MS) {
  if (!unit.alive || now - unit.lastRocketAt < cooldownMs) return false
  unit.lastRocketAt = now

  const origin = aimRay ? aimRay.origin : unit.position
  const forward = aimRay ? aimRay.direction : unit.getForwardVector()
  const hit = findForwardTarget(unit, world, ROCKET_EXTRA_TOLERANCE, aimRay)
  const travelDistance = hit ? hit.forwardDist : unit.attackRange
  const impactPoint = origin.clone().addScaledVector(forward, travelDistance)
  const enemyTeam = otherTeam(unit.team)

  world.effects.fireRocket(unit, impactPoint, () => {
    world.unitsInRadius(impactPoint, ROCKET_RADIUS, enemyTeam).forEach((target) => {
      target.takeDamage(ROCKET_DAMAGE, unit)
    })
  })
  return true
}

// Wando's other special action: a temporary speed boost. Returns true if it
// actually activated (false if on cooldown).
export function activateTurbo(unit, now, cooldownMs = TURBO_COOLDOWN_MS) {
  if (!unit.alive || now - unit.lastTurboAt < cooldownMs) return false
  unit.lastTurboAt = now
  unit.turboUntil = now + TURBO_DURATION_MS
  return true
}

// Tower-only: telegraphs for TOWER_AIM_MS (a visible aim line to the locked
// target) before firing, instead of attacking instantly — see
// .scratch/wando-gogu-arts/issues/04-towers-base.md. attackIntervalMs gates
// how soon a *completed* shot can be followed by a new aim phase; a
// cancelled aim (target died/left range) can retry immediately.
export function towerStep(tower, world, now) {
  if (!tower.alive) return

  if (tower.aimTarget && (!tower.aimTarget.alive || tower.distanceTo(tower.aimTarget) > tower.attackRange)) {
    world.effects.cancelAimLine(tower)
    tower.aimTarget = null
  }

  if (tower.aimTarget) {
    world.effects.updateAimLine(tower, tower.aimTarget)
    if (now - tower.aimStart >= TOWER_AIM_MS) {
      const target = tower.aimTarget
      world.effects.cancelAimLine(tower)
      tower.aimTarget = null
      tower.attack(target, now)
      world.effects.triggerAttackEffect(tower, target)
    }
    return
  }

  if (!tower.canAttack(now)) return
  const candidate = world.nearestEnemyInRadius(tower, tower.attackRange)
  if (!candidate) return
  tower.aimTarget = candidate
  tower.aimStart = now
  world.effects.startAimLine(tower, candidate)
}

// The single enemy hero — an aggressive AI "ace," distinct from the generic
// creep/bot-hero chase-and-attack loop (aiStep). Flies like a plane, same
// as the player: constant forward flight, steering only changes heading
// (Hero.flyForward) — just AI-steered via steerToward below instead of
// input-steered. Hunts the player specifically whenever within
// ENEMY_ACE_HUNT_RADIUS (much larger than the normal AGGRO_RADIUS, so it's
// actively seeking her out, not just reacting to whatever wanders close),
// falling back to the nearest enemy unit, then to just advancing toward
// the ally base if nothing's in hunt range. Also uses the player's own
// rocket/turbo kit, on its own (faster) cooldowns.
export function aceStep(unit, world, now, dt) {
  if (!unit.alive) return

  // Same physical collision rule as the player — see aiStep's isPlayer
  // branch — so ramming the ace is a legitimate (if risky) counter-play.
  const collided = world.nearestEnemyInRadius(unit, WANDO_COLLISION_RADIUS)
  if (collided) {
    unit.takeDamage(unit.hp, collided)
    return
  }

  const player = world.heroes.find((h) => h.isPlayer && h.alive)
  const target =
    player && unit.distanceTo(player) <= ENEMY_ACE_HUNT_RADIUS
      ? player
      : world.nearestEnemyInRadius(unit, ENEMY_ACE_HUNT_RADIUS)

  // Objective-based, not a beeline into a collision: once within
  // ENEMY_ACE_BREAK_OFF_RADIUS (well outside WANDO_COLLISION_RADIUS), steer
  // AWAY from the target instead of toward it, peeling off for another pass
  // like a real dogfighter rather than flying straight into her. It can
  // still shoot while breaking off — the basic attack is a simple distance
  // check, not a forward-cone one, same as every other unit's attack.
  const dist = target ? unit.distanceTo(target) : Infinity
  if (target && dist < ENEMY_ACE_BREAK_OFF_RADIUS) {
    const away = new THREE.Vector3().subVectors(unit.position, target.position).normalize()
    steerToward(unit, unit.position.clone().addScaledVector(away, 20))
  } else {
    steerToward(unit, target ? target.position : unit.getAdvanceTarget())
  }
  unit.flyForward(dt, now)

  if (target) {
    if (dist <= unit.attackRange && unit.canAttack(now)) {
      unit.attack(target, now)
      world.effects.triggerAttackEffect(unit, target)
    }
    if (dist <= ENEMY_ACE_ROCKET_RANGE) {
      fireRocket(unit, world, now, undefined, ENEMY_ACE_ROCKET_COOLDOWN_MS)
    }
  }

  activateTurbo(unit, now, ENEMY_ACE_TURBO_COOLDOWN_MS)
}

// Sets steer.x/y (the same -1..1 stick values input.js feeds the player)
// toward targetPos, proportional to the angular error — Hero.flyForward
// does the actual turning/clamping from there, identically for AI or input.
function steerToward(unit, targetPos) {
  const dx = targetPos.x - unit.position.x
  const dz = targetPos.z - unit.position.z
  const dy = targetPos.y - unit.position.y
  const desiredYaw = Math.atan2(dx, -dz)
  const desiredPitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -PITCH_LIMIT, PITCH_LIMIT)
  unit.steer.x = clamp(normalizeAngle(desiredYaw - unit.yaw) * ENEMY_ACE_STEER_GAIN, -1, 1)
  unit.steer.y = clamp((desiredPitch - unit.pitch) * ENEMY_ACE_STEER_GAIN, -1, 1)
}

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function moveToward(unit, dest, dt) {
  const dx = dest.x - unit.mesh.position.x
  const dz = dest.z - unit.mesh.position.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.05) return
  // Harmless for the mostly-symmetric creep/ally-bot shapes, but needed now
  // that enemy heroes are directional starfighter silhouettes - otherwise
  // they'd slide around always facing whatever way they originally spawned.
  unit.mesh.rotation.y = Math.atan2(dx, -dz)
  const step = Math.min(dist, unit.speed * dt)
  unit.mesh.position.x += (dx / dist) * step
  unit.mesh.position.z += (dz / dist) * step
}
