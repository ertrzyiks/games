// Player lock-on against enemy heroes. Sits between the steering input and
// the ship: while locked, it steers the ship itself so the crosshair stays
// on the target's lead point (where a bolt fired now would meet it), which
// keeps the target in front. While locked, the gun (and rocket) also fire
// straight at that lead point rather than along the crosshair (ai.js reads
// hero.lockTarget), so steering lag doesn't cost shots: bolts still fly
// straight and only hit what they reach (projectiles.js), so only a target
// that changes course mid-flight dodges them. A target that out-turns the
// ship still gets away, and that's what drops the lock.
//
// Knobs live in config.js's LOCK_ON.
import * as THREE from 'three'
import { TEAM, PROJECTILE, PITCH_LIMIT, LOCK_ON } from '../config.js'
import { leadPoint, hitCenterOf } from '../projectiles.js'

const _aim = new THREE.Vector3()
const _from = new THREE.Vector3()
const _lead = new THREE.Vector3()
const _toLead = new THREE.Vector3()
const _center = new THREE.Vector3()
const DEG = Math.PI / 180
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
const clamp1 = (v) => Math.max(-1, Math.min(1, v))

export function createLockOn({ world, hero, camera }) {
  let target = null
  let breakingSince = null // when the player's strong stick input started
  const suppressedUntil = new Map() // target -> time it may re-lock

  // The crosshair line's launch point (same as ai.js's playerFireLine) and
  // the lead point on `unit` from it; returns the angle (rad) between the
  // crosshair and that lead point, leaving the lead direction in _toLead.
  function leadAngle(unit) {
    camera.getWorldDirection(_aim)
    const depth = _toLead.subVectors(hero.position, camera.position).dot(_aim)
    _from.copy(camera.position).addScaledVector(_aim, Math.max(0, depth))
    leadPoint(_from, unit, PROJECTILE.player.speed, _lead)
    _toLead.subVectors(_lead, _from)
    if (_toLead.lengthSq() < 1e-9) return 0
    return _toLead.angleTo(_aim)
  }

  function inRange(unit, mult = 1) {
    return hitCenterOf(unit, _center).distanceTo(hero.position) <= hero.attackRange * mult
  }

  function release(now, byPlayer) {
    if (byPlayer && target) suppressedUntil.set(target, now + LOCK_ON.relockMs)
    target = null
    hero.lockTarget = null
    breakingSince = null
  }

  function tryAcquire(now) {
    let best = null
    let bestAngle = LOCK_ON.acquireDeg * DEG
    for (const unit of world.allAlive()) {
      if (unit.team !== TEAM.ENEMY || unit.kind !== 'hero') continue
      if ((suppressedUntil.get(unit) ?? 0) > now || !inRange(unit)) continue
      const angle = leadAngle(unit)
      if (angle <= bestAngle) {
        best = unit
        bestAngle = angle
      }
    }
    target = best
    hero.lockTarget = best // ai.js's manualAttack/fireRocket aim at its lead point
  }

  return {
    get target() {
      return target
    },

    // Takes the player's raw steer ({x, y} in -1..1) and returns the steer
    // to actually fly with.
    update(input, now) {
      if (!hero.alive) {
        release(now, false)
        return input
      }

      const strong = Math.hypot(input.x, input.y) >= LOCK_ON.breakSteer
      if (target) {
        if (strong) {
          breakingSince ??= now
          if (now - breakingSince >= LOCK_ON.breakHoldMs) release(now, true)
        } else {
          breakingSince = null
        }
      }
      if (target && (!target.alive || !inRange(target, LOCK_ON.rangeMult))) release(now, false)
      if (!target && !strong) tryAcquire(now)
      if (!target) return input

      const angle = leadAngle(target)
      if (angle > LOCK_ON.breakDeg * DEG) {
        release(now, false) // out-turned: can't hold it any more
        return input
      }
      // Steer the ship's heading (camera forward = ship forward) onto the
      // lead direction, plus whatever small nudge the player is giving.
      const desiredYaw = Math.atan2(_toLead.x, -_toLead.z)
      const desiredPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.atan2(_toLead.y, Math.hypot(_toLead.x, _toLead.z))))
      return {
        x: clamp1(wrap(desiredYaw - hero.yaw) * LOCK_ON.gain + input.x),
        y: clamp1((desiredPitch - hero.pitch) * LOCK_ON.gain + input.y),
      }
    },
  }
}
