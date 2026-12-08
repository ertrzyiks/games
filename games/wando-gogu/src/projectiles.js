import { random } from './rng.js'
import * as THREE from 'three'
import {
  PROJECTILE,
  PROJECTILE_RANGE_MULT,
  HIT_RADIUS_SCALE,
  HIT_SPHERE,
  BOT_AIM,
  TARGET_VELOCITY_SMOOTHING,
  SPLASH,
} from './config.js'
import { terrainHeightAt } from './terrain.js'

// Gameplay-side projectiles: every ranged shot (player gun + rocket, bot
// heroes, mobs, towers, bases) is a moving point with a velocity that only
// hits what its path actually passes through. This lives on the world
// (`world.projectiles`), NOT in the visual effects layer — effects.js only
// draws whatever this system holds (via `world.effects.trackProjectile`), so
// the headless match sim's null effects stub resolves hits exactly the same
// way the live game does.
//
// Hit rule (the same for everyone): each tick the bolt sweeps a segment from
// its previous to its new position; the earliest enemy whose hit sphere
// (center = position + hitCenterY, radius = hitRadius × HIT_RADIUS_SCALE
// [kind]) comes within the bolt's own radius of that segment takes the hit.
//
// The system also keeps each unit's velocity up to date (`unit.velocity` raw,
// `unit.aimVelocity` smoothed) since nothing else tracks it — bots lead their
// shots with the smoothed one, the player's lead indicator uses the raw one.

const _seg = new THREE.Vector3()
const _toC = new THREE.Vector3()
const _center = new THREE.Vector3()
const _step = new THREE.Vector3()
const MAX_PLAUSIBLE_SPEED = 60 // anything faster between ticks is a teleport (respawn, dash)

export function hitCenterOf(unit, out = new THREE.Vector3()) {
  return out.copy(unit.position).setY(unit.position.y + (unit.hitCenterY ?? 0))
}

export function effectiveHitRadius(unit) {
  return unit.hitRadius * (HIT_RADIUS_SCALE[unit.kind] ?? 1)
}

// The largest effectiveHitRadius any unit kind has — bounds the area a
// projectile segment can hit something in.
const MAX_HIT_REACH = Math.max(...Object.entries(HIT_SPHERE).map(([kind, s]) => s.radius * (HIT_RADIUS_SCALE[kind] ?? 1)))

export function createProjectileSystem(world) {
  const active = []
  // Shots fired / landed per owner kind ('player' for the player's hero) —
  // the match sim reports these as per-kind accuracy.
  const stats = { fired: {}, hit: {} }
  // Bot shots also tally under '<shooter>>' + '<intended target>' kind
  // (e.g. 'hero>hero'), since accuracy against a slow mob says little
  // about accuracy against a fast, turning hero.
  const statKey = (owner) => (owner.isPlayer ? 'player' : owner.kind)
  const bump = (map, key) => (map[key] = (map[key] ?? 0) + 1)

  // `spec`: { owner, origin, direction (unit vector), speed, radius,
  // maxRange, damage, kind ('bolt' | 'rocket' | 'missile' | 'bomblet' |
  // 'pellet' — only changes how effects.js draws it), onHit(target, point,
  // now), onImpact(point, targetOrNull, now) (hit OR expiry), visualOrigin,
  // homing: { target, turnRate (rad/s) } — steers toward a living target }.
  function fire(spec) {
    const p = {
      owner: spec.owner,
      team: spec.owner.team,
      kind: spec.kind ?? 'bolt',
      position: spec.origin.clone(),
      velocity: spec.direction.clone().normalize().multiplyScalar(spec.speed),
      radius: spec.radius ?? 0.12,
      damage: spec.damage ?? 0,
      remaining: spec.maxRange,
      age: 0,
      done: false,
      onHit: spec.onHit,
      onImpact: spec.onImpact,
      homing: spec.homing ?? null,
      // Hero bolts splash ground units/buildings — see config.js's SPLASH.
      splash: spec.splash !== undefined ? spec.splash : (spec.kind ?? 'bolt') === 'bolt' && SPLASH.shooters.includes(spec.owner.kind) ? SPLASH : null,
      // Where the bolt is *drawn* from at launch (e.g. the player's wingtip
      // vs. the camera-aligned line it actually flies along) — effects.js
      // eases this offset away over the first moments of flight.
      visualOffset: spec.visualOrigin ? spec.visualOrigin.clone().sub(spec.origin) : null,
    }
    active.push(p)
    p.pairKey = spec.aimedAt ? `${statKey(p.owner)}>${spec.aimedAt.isPlayer ? 'player' : spec.aimedAt.kind}` : null
    bump(stats.fired, statKey(p.owner))
    if (p.pairKey) bump(stats.fired, p.pairKey)
    world.effects?.trackProjectile?.(p)
    return p
  }

  function sampleVelocities(dt) {
    if (dt <= 0) return
    const blend = 1 - Math.exp(-TARGET_VELOCITY_SMOOTHING * dt)
    for (const u of world.allAlive()) {
      if (!u.velocity) {
        u.velocity = new THREE.Vector3()
        u.aimVelocity = new THREE.Vector3()
        u._prevPos = u.position.clone()
        continue
      }
      _step.subVectors(u.position, u._prevPos).divideScalar(dt)
      u._prevPos.copy(u.position)
      if (_step.lengthSq() > MAX_PLAUSIBLE_SPEED * MAX_PLAUSIBLE_SPEED) {
        u.velocity.set(0, 0, 0)
        u.aimVelocity.set(0, 0, 0)
        continue
      }
      u.velocity.copy(_step)
      u.aimVelocity.lerp(_step, blend)
    }
  }

  function finish(p, i, point, target) {
    p.done = true
    active.splice(i, 1)
    if (target) {
      bump(stats.hit, statKey(p.owner))
      if (p.pairKey) bump(stats.hit, p.pairKey)
      if (p.damage > 0) target.takeDamage(p.damage, p.owner, p.now)
      p.onHit?.(target, point, p.now)
    }
    if (p.splash && p.damage > 0) applySplash(p, point, target)
    p.onImpact?.(point, target, p.now)
  }

  function applySplash(p, point, directTarget) {
    const { radius, fraction, kinds } = p.splash
    // Copied: candidatesNear reuses one array, and a kill below can query again.
    const near = [...world.candidatesNear(point.x, point.z, radius + MAX_HIT_REACH)]
    for (let k = 0; k < near.length; k++) {
      const u = near[k]
      if (u === directTarget || u.team === p.team || !u.alive || !kinds.includes(u.kind)) continue
      const gap = hitCenterOf(u, _center).distanceTo(point) - effectiveHitRadius(u)
      if (gap <= radius) u.takeDamage(p.damage * fraction, p.owner, p.now)
    }
  }

  // Turns a homing projectile's velocity toward its target's hit center,
  // by at most turnRate·dt — so a hard-turning target can still shake it.
  function steerHoming(p, dt) {
    const target = p.homing.target
    if (!target?.alive) return
    hitCenterOf(target, _center)
    _toC.subVectors(_center, p.position)
    if (_toC.lengthSq() < 1e-9) return
    const speed = p.velocity.length()
    _toC.normalize()
    _step.copy(p.velocity).normalize()
    const angle = _step.angleTo(_toC)
    const maxTurn = p.homing.turnRate * dt
    if (angle <= maxTurn) {
      p.velocity.copy(_toC).multiplyScalar(speed)
    } else {
      _step.lerp(_toC, maxTurn / angle).normalize()
      p.velocity.copy(_step).multiplyScalar(speed)
    }
  }

  function update(dt, now) {
    sampleVelocities(dt)
    if (!active.length) return
    for (let i = active.length - 1; i >= 0; i--) {
      const p = active[i]
      p.now = now
      p.age += dt
      if (p.homing) steerHoming(p, dt)
      const travel = Math.min(p.velocity.length() * dt, p.remaining)
      _seg.copy(p.velocity).setLength(travel)
      const segLenSq = _seg.lengthSq()

      // Only units near this tick's segment can be hit: a circle around its
      // midpoint covering the whole segment plus the largest hit reach.
      const targets = world.candidatesNear(
        p.position.x + _seg.x / 2,
        p.position.z + _seg.z / 2,
        travel / 2 + p.radius + MAX_HIT_REACH
      )
      let best = null
      let bestT = Infinity
      for (let k = 0; k < targets.length; k++) {
        const u = targets[k]
        if (u.team === p.team || !u.alive) continue
        hitCenterOf(u, _center)
        _toC.subVectors(_center, p.position)
        const t = segLenSq > 0 ? Math.max(0, Math.min(1, _toC.dot(_seg) / segLenSq)) : 0
        const reach = effectiveHitRadius(u) + p.radius
        const dx = _toC.x - _seg.x * t
        const dy = _toC.y - _seg.y * t
        const dz = _toC.z - _seg.z * t
        if (dx * dx + dy * dy + dz * dz <= reach * reach && t < bestT) {
          bestT = t
          best = u
        }
      }

      if (best) {
        p.position.addScaledVector(_seg, bestT)
        finish(p, i, p.position.clone(), best)
        continue
      }
      p.position.add(_seg)
      p.remaining -= travel
      if (p.remaining <= 1e-6 || p.position.y <= terrainHeightAt(p.position.x, p.position.z)) {
        finish(p, i, p.position.clone(), null)
      }
    }
  }

  // Plain data for a saved match: every shot still in flight that is pure
  // data. A shot with an onHit/onImpact callback (the player's bolts, with
  // their hit marker and kit hooks; rockets and kit missiles, whose blast
  // is the callback) can't be written down, and neither can one whose
  // shooter has left the match — those are left out. Each lives a second
  // or two, so losing them across a reload costs next to nothing.
  // `refOf` turns a unit into its id (Simulation.refOf).
  function toSave(refOf) {
    const out = []
    for (const p of active) {
      const owner = refOf(p.owner)
      if (p.done || p.onHit || p.onImpact || owner === null) continue
      out.push({
        owner,
        kind: p.kind,
        position: p.position.toArray(),
        velocity: p.velocity.toArray(),
        radius: p.radius,
        damage: p.damage,
        remaining: p.remaining,
        age: p.age,
        homing: p.homing ? { target: refOf(p.homing.target), turnRate: p.homing.turnRate } : null,
        splash: p.splash ? { ...p.splash, kinds: [...p.splash.kinds] } : null,
        pairKey: p.pairKey,
      })
    }
    return out
  }

  // Puts toSave()'s shots back in flight. `unitById` (Simulation.unitById)
  // turns ids back into units; a shot whose shooter isn't there is skipped.
  function restoreSave(list, unitById) {
    for (const s of list) {
      const owner = unitById(s.owner)
      if (!owner) continue
      const p = {
        owner,
        team: owner.team,
        kind: s.kind,
        position: new THREE.Vector3().fromArray(s.position),
        velocity: new THREE.Vector3().fromArray(s.velocity),
        radius: s.radius,
        damage: s.damage,
        remaining: s.remaining,
        age: s.age,
        done: false,
        homing: s.homing ? { target: unitById(s.homing.target), turnRate: s.homing.turnRate } : null,
        splash: s.splash,
        visualOffset: null,
        pairKey: s.pairKey,
      }
      active.push(p)
      world.effects?.trackProjectile?.(p)
    }
  }

  return { fire, update, active, stats, toSave, restoreSave }
}

// Time for a projectile at `speed` from `from` to meet a target at `pos`
// moving at constant `vel` — the smallest positive root of
// |pos + vel·t − from| = speed·t, or null if it can never catch up.
export function solveInterceptTime(from, pos, vel, speed) {
  const rx = pos.x - from.x
  const ry = pos.y - from.y
  const rz = pos.z - from.z
  const a = vel.lengthSq() - speed * speed
  const b = 2 * (rx * vel.x + ry * vel.y + rz * vel.z)
  const c = rx * rx + ry * ry + rz * rz
  if (Math.abs(a) < 1e-6) {
    if (Math.abs(b) < 1e-6) return null
    const t = -c / b
    return t > 0 ? t : null
  }
  const disc = b * b - 4 * a * c
  if (disc < 0) return null
  const sq = Math.sqrt(disc)
  const t1 = (-b - sq) / (2 * a)
  const t2 = (-b + sq) / (2 * a)
  const t = Math.min(t1, t2) > 0 ? Math.min(t1, t2) : Math.max(t1, t2)
  return t > 0 ? t : null
}

// Where to aim to hit `target` from `from` at `speed`, assuming it keeps
// its current (raw) velocity. Used by the player's lead indicator — the
// "perfect" lead, unlike botAimDirection's deliberately imperfect one.
export function leadPoint(from, target, speed, out = new THREE.Vector3()) {
  hitCenterOf(target, out)
  const vel = target.velocity
  if (!vel) return out
  const t = solveInterceptTime(from, out, vel, speed)
  if (t != null) out.addScaledVector(vel, t)
  return out
}

function gaussian() {
  // Box–Muller; one sample is all we need per call.
  let u = 0
  while (u === 0) u = random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
}

// A bot's aim at `target`: intercept against its smoothed (lagging)
// velocity scaled by a per-shot lead factor, then knocked off by a random
// angular spread — see config.js's BOT_AIM for the knobs.
export function botAimDirection(shooter, from, target, speed) {
  const aim = BOT_AIM[shooter.kind] ?? BOT_AIM.hero
  const point = hitCenterOf(target)
  const vel = (target.aimVelocity ?? new THREE.Vector3()).clone()
  vel.multiplyScalar(aim.leadAccuracy + gaussian() * aim.leadJitter)
  const t = solveInterceptTime(from, point, vel, speed)
  if (t != null) point.addScaledVector(vel, t)
  const dir = point.sub(from)
  if (dir.lengthSq() < 1e-9) return new THREE.Vector3(0, 0, -1)
  dir.normalize()
  const spread = THREE.MathUtils.degToRad(aim.spreadDeg) * gaussian()
  if (spread !== 0) {
    // Rotate by `spread` about a random axis perpendicular to the shot.
    const perp = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
    perp.addScaledVector(dir, -perp.dot(dir))
    if (perp.lengthSq() > 1e-9) dir.applyAxisAngle(perp.normalize(), spread)
  }
  return dir
}

// Where a non-player unit's shot leaves from — its hit-sphere center, so a
// tower fires from its body rather than its foundation.
export function muzzleOf(unit) {
  return hitCenterOf(unit)
}

// A bot's ranged attack: one aimed, imperfect projectile at `target`.
// Returns the projectile (or null if the world has no projectile system).
export function fireBotShot(unit, target, world, now, { damage = unit.damage, speedMult = 1 } = {}) {
  if (!world.projectiles) {
    // A host with no projectile system (shouldn't happen — World, the match
    // sim and the editor sandbox all have one) degrades to an instant hit
    // rather than silently dealing no damage.
    target.takeDamage(damage, unit, now)
    return null
  }
  const spec = PROJECTILE[unit.kind] ?? PROJECTILE.hero
  const speed = spec.speed * speedMult
  const from = muzzleOf(unit)
  // A target dropping decoy flares (Missile Boat's Flare Break) pulls the
  // shot onto the flares instead of itself.
  const decoy = target.decoy && now < target.decoy.until ? decoyTarget(target.decoy.point) : null
  return world.projectiles.fire({
    owner: unit,
    origin: from,
    direction: botAimDirection(unit, from, decoy ?? target, speed),
    speed,
    radius: spec.radius,
    maxRange: unit.attackRange * PROJECTILE_RANGE_MULT,
    damage,
    aimedAt: target,
  })
}

const _still = new THREE.Vector3()
function decoyTarget(point) {
  return { position: point, hitCenterY: 0, aimVelocity: _still }
}

// Melee units (attackRange ≤ MELEE_RANGE) still resolve instantly — there's
// nothing to aim. Every current unit is ranged (bot heroes have a minimum
// range of 10), so this is just a safety valve for tree-sandbox units.
export const MELEE_RANGE = 4

// Every non-player unit's basic attack (the tree's Attack block, a base's
// attackOnlyStep): starts the cooldown, then either a melee hit (with the
// effects layer's flash) or an aimed projectile.
export function unitAttack(unit, target, world, now) {
  if (unit.attackRange <= MELEE_RANGE) {
    unit.attack(target, now)
    world.effects?.triggerAttackEffect?.(unit, target)
    return
  }
  unit.lastAttackAt = now
  fireBotShot(unit, target, world, now)
}
