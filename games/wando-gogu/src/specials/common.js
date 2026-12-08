// Helpers shared by the special-attack kits.
import * as THREE from 'three'
import { otherTeam } from '../config.js'
import { playerFireLine } from '../ai.js'
import { hitCenterOf } from '../projectiles.js'

const _a = new THREE.Vector3()

// Living enemies of `team` whose position is within `radius` of `point` on
// the ground plane and within `height` of it vertically. Heroes fly at
// altitude while mobs walk the ground, so a ship-centered blast is a
// cylinder rather than a sphere (a sphere around a ship at altitude would
// never reach a mob). Returns a fresh array.
export function enemiesInCylinder(world, point, radius, team, height = Infinity) {
  const enemyTeam = otherTeam(team)
  const out = []
  for (const u of world.candidatesNear(point.x, point.z, radius)) {
    if (!u.alive || u.team !== enemyTeam) continue
    const dx = u.position.x - point.x
    const dz = u.position.z - point.z
    if (dx * dx + dz * dz > radius * radius) continue
    if (Math.abs(hitCenterOf(u, _a).y - point.y) > height) continue
    out.push(u)
  }
  return out
}

// Same, but around the segment from `a` to `b` (on the ground plane) —
// for things laid along a path: a lance pass, a flame trail.
export function enemiesNearSegment(world, a, b, radius, team, height = Infinity) {
  const enemyTeam = otherTeam(team)
  const midX = (a.x + b.x) / 2
  const midZ = (a.z + b.z) / 2
  const half = Math.hypot(b.x - a.x, b.z - a.z) / 2
  const ex = b.x - a.x
  const ez = b.z - a.z
  const lenSq = ex * ex + ez * ez
  const out = []
  for (const u of world.candidatesNear(midX, midZ, half + radius)) {
    if (!u.alive || u.team !== enemyTeam) continue
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((u.position.x - a.x) * ex + (u.position.z - a.z) * ez) / lenSq)) : 0
    const dx = u.position.x - (a.x + ex * t)
    const dz = u.position.z - (a.z + ez * t)
    if (dx * dx + dz * dz > radius * radius) continue
    const y = a.y + (b.y - a.y) * t
    if (Math.abs(hitCenterOf(u, _a).y - y) > height) continue
    out.push(u)
  }
  return out
}

// Where a kit ability fires from and toward: the player's crosshair line
// when there's an aim ray, else (a bot) its nose.
export function aimLine(hero, aimRay) {
  if (aimRay) return playerFireLine(hero, aimRay)
  return { origin: hero.position.clone(), forward: hero.getForwardVector() }
}

// A direction `dir` rotated by `yawDeg` about world up and `pitchDeg`
// about its own right axis — for fanning out a volley.
export function fanDirection(dir, yawDeg, pitchDeg = 0) {
  const out = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yawDeg))
  if (pitchDeg) {
    const right = new THREE.Vector3().crossVectors(out, new THREE.Vector3(0, 1, 0))
    if (right.lengthSq() > 1e-9) out.applyAxisAngle(right.normalize(), THREE.MathUtils.degToRad(pitchDeg))
  }
  return out.normalize()
}

// The enemy nearest the crosshair line for abilities that pick a target:
// Wingman's Dive Strike, Siphon's Drain Beam, Arc Conductor's bolts. An
// enemy qualifies within `range` of the ship and within `coneDeg` of the
// line — plus a fixed slack, because the crosshair line passes a few units
// above the ship and a pure cone would miss anything close. A bot has no
// aim ray and passes its own `target` instead. null when nothing qualifies.
const AIM_SLACK = 3

export function aimedEnemy(world, hero, aimRay, target, { range, coneDeg }) {
  if (!aimRay) return target?.alive && target.team !== hero.team ? target : null
  const { origin, forward } = aimLine(hero, aimRay)
  const enemy = otherTeam(hero.team)
  const tan = Math.tan(THREE.MathUtils.degToRad(coneDeg))
  let best = null
  let bestScore = 1
  const ahead = origin.clone().addScaledVector(forward, range / 2)
  for (const u of world.candidatesNear(ahead.x, ahead.z, range / 2 + 10)) {
    if (!u.alive || u.team !== enemy) continue
    hitCenterOf(u, _a).sub(origin)
    const along = _a.dot(forward)
    if (along <= 0 || _a.length() > range + AIM_SLACK) continue
    const off = Math.sqrt(Math.max(0, _a.lengthSq() - along * along))
    // 0 = dead on the line, 1 = at the edge of what counts.
    const score = off / (along * tan + AIM_SLACK + u.hitRadius)
    if (score < bestScore) {
      bestScore = score
      best = u
    }
  }
  return best
}

// Ground units and structures (not flying heroes) of the enemy team within
// `radius` of a point on the ground — for bombs, which only hit what's below.
export function groundEnemiesNear(world, point, radius, team) {
  return enemiesInCylinder(world, point, radius, team, 12).filter((u) => u.kind !== 'hero')
}

export function isStructure(unit) {
  return unit.kind === 'tower' || unit.kind === 'base'
}

export function planarDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}
