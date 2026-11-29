import * as THREE from 'three'
import {
  AGGRO_RADIUS,
  FIRE_RAY_TOLERANCE,
  FIRE_RAY_SPREAD,
  ROCKET_COOLDOWN_MS,
  ROCKET_DAMAGE,
  ROCKET_RADIUS,
  ROCKET_EXTRA_TOLERANCE,
  TURBO_DURATION_MS,
  TURBO_COOLDOWN_MS,
  SHIELD_DURATION_MS,
  SHIELD_COOLDOWN_MS,
  WANDO_STREAM_OFFSET,
  WANDO_COLLISION_RADIUS,
  COLLISION_BOUNCE_KNOCKBACK,
  COLLISION_ATTACK_LOCKOUT_MS,
  COLLISION_BOUNCE_TURN_DEG,
  PITCH_LIMIT,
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
    // Only start a *new* bounce once any previous one's lockout has
    // cleared — otherwise re-touching the same obstacle every frame while
    // still sliding past it would keep restarting the smooth turn (see
    // bounceOffCollision) from scratch, effectively re-freezing it at the
    // same small angle forever instead of ever finishing the correction.
    const collided = world.nearestEnemyInRadius(unit, WANDO_COLLISION_RADIUS)
    if (collided && now >= unit.actionLockedUntil) {
      bounceOffCollision(unit, collided, now)
    }
    unit.flyForward(dt, now)
    return
  }

  if (unit.kind === 'hero') {
    botHeroStep(unit, world, now, dt)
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
      return
    }
    moveToward(unit, nearestEnemy.position, dt)
    return
  }

  const dest = unit.getAdvanceTarget ? unit.getAdvanceTarget() : null
  if (dest) moveToward(unit, dest, dt)
}

// Steers a piloted unit (one with flyForward) toward targetPos by setting
// its steer.x/y intent — the move itself happens in flyForward. Shared by
// bot heroes (botHeroStep) and the ace's decision-tree blocks.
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

// Bot heroes (every hero but the player and the ace) fly exactly like the
// player: constant forward flight (Hero.flyForward), only ever steering,
// never slowing or stopping. Chase the nearest enemy, circling it once in
// range (aiming beside it rather than dead at its center, like the ace's
// Seek block, so it doesn't collapse into a tight loop on top of it) and
// firing automatically whenever it's in range; else head for the enemy
// base.
function botHeroStep(unit, world, now, dt) {
  const enemy = world.nearestEnemyInRadius(unit, AGGRO_RADIUS + unit.attackRange)
  if (enemy) {
    const dist = unit.distanceTo(enemy)
    if (dist <= unit.attackRange) {
      const toEnemy = new THREE.Vector3().subVectors(enemy.position, unit.position)
      const tangent = new THREE.Vector3().crossVectors(WORLD_UP, toEnemy).normalize()
      steerToward(unit, enemy.position.clone().addScaledVector(tangent, unit.attackRange * 0.6))
      if (unit.canAttack(now)) {
        unit.attack(enemy, now)
        world.effects.triggerAttackEffect(unit, enemy)
      }
      if (unit.canUseAbility(now)) unit.useAbility(enemy, world, now)
    } else {
      steerToward(unit, enemy.position)
    }
  } else {
    const dest = unit.getAdvanceTarget()
    // Cruise a little above the ground instead of diving at the base's
    // ground-level center point.
    steerToward(unit, new THREE.Vector3(dest.x, Math.max(dest.y, 6), dest.z))
  }
  unit.flyForward(dt, now)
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
// damage. Damage is deferred to the moment each bolt actually reaches its
// endpoint (effects.js's onImpact, same pattern fireRocket already used) —
// not applied instantly at the moment of firing, so a shot is simulated to
// travel rather than being a true hitscan. Returns whichever target *will
// be* hit (if any) for the caller's immediate hit-marker feedback, which
// stays instant even though the damage itself lands a beat later — or null
// on a total miss/cooldown.
export function manualAttack(unit, world, now, aimRay) {
  if (!unit.alive || !unit.canAttack(now)) return null
  unit.lastAttackAt = now

  const baseOrigin = aimRay ? aimRay.origin : unit.position
  const forward = aimRay ? aimRay.direction : unit.getForwardVector()
  const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize()
  const damage = unit.damage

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
    world.effects.triggerStraightShot(
      unit,
      endpoint,
      visualOrigin,
      hit ? () => hit.target.takeDamage(damage, unit) : undefined
    )
    if (hit) hitTarget = hit.target
  }
  return hitTarget
}

// Hit detection only (never changes the shot's direction): the nearest
// enemy within tolerance of the exact forward line, out to attackRange.
// Tolerance widens with distance (FIRE_RAY_TOLERANCE near, +FIRE_RAY_SPREAD
// per unit of range) — a flat tolerance made long-range hits require
// near-pixel-perfect alignment, which read as "shots do nothing far away."
// Also widens per-target by `other.hitRadius` (Unit.js's bounding-sphere
// radius of the target's own mesh) — without it, the flat tolerance alone
// was tighter than a big target's actual visible width (a tower/base is far
// wider than FIRE_RAY_TOLERANCE), so a bolt that visibly flew straight
// through the model still rolled a miss because its line only grazed the
// target's center within a tolerance sized for a small hero/creep. Letting
// each target's own size count is also what makes long-range fire against a
// normal-sized ship actually land again, not just big structures.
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
    const tolerance = FIRE_RAY_TOLERANCE + forwardDist * FIRE_RAY_SPREAD + extraTolerance + other.hitRadius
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

// Wando's third special action: a temporary damage-reduction shield (see
// Unit.takeDamage/config.js's SHIELD_DAMAGE_REDUCTION) — distinct from the
// Guard Up role ability's flat HP-absorption pool. Returns true if it
// actually activated (false if on cooldown).
export function activateShield(unit, now, cooldownMs = SHIELD_COOLDOWN_MS) {
  if (!unit.alive || now - unit.lastShieldAt < cooldownMs) return false
  unit.lastShieldAt = now
  unit.damageReductionUntil = now + SHIELD_DURATION_MS
  return true
}

// towerStep and aceStep used to live here as hard-coded functions; both are
// now expressed as decision trees instead (see aiTrees/ — tower-default.json
// and ace-default.json, executed by aiTrees/interpreter.js's runTree,
// composed from blockLibrary.js's blocks, editable via editor.html). Their
// old logic is preserved as the 'tower-telegraph-attack' action block and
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
    away.set(Math.random() - 0.5, 0, Math.random() - 0.5)
  }
  away.normalize()
  const awayYaw = Math.atan2(away.x, -away.z)
  const turnLimit = THREE.MathUtils.degToRad(COLLISION_BOUNCE_TURN_DEG)
  const delta = Math.atan2(Math.sin(awayYaw - unit.yaw), Math.cos(awayYaw - unit.yaw))
  const clampedDelta = Math.max(-turnLimit, Math.min(turnLimit, delta))
  unit.bounceFromYaw = unit.yaw
  unit.bounceToYaw = unit.yaw + clampedDelta
  unit.bounceStart = now
  unit.mesh.position.addScaledVector(away, COLLISION_BOUNCE_KNOCKBACK)
  unit.actionLockedUntil = now + COLLISION_ATTACK_LOCKOUT_MS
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
