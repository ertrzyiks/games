// Threat Scanner brackets and the lead indicator — screen-space aim aids
// computed from the world and the camera each frame; hud/reticle.js draws
// them.
import * as THREE from 'three'
import { TEAM, PROJECTILE, SCANNER_RANGE } from '../config.js'
import { leadPoint, hitCenterOf, effectiveHitRadius } from '../projectiles.js'

// Threat Scanner: a default feature of every aircraft (not a shop module) —
// project every living enemy hero within SCANNER_RANGE into screen space and
// size its [ ] bracket from the unit's bounding sphere (cached per unit —
// meshes never change shape) at its view depth.
const _scanBox = new THREE.Box3()
const _scanSphere = new THREE.Sphere()
const _scanCamDir = new THREE.Vector3()
const _scanProj = new THREE.Vector3()
const _scanToUnit = new THREE.Vector3()
const SCANNER_COLOR = '#ff9a2e'
const LOCKED_COLOR = '#ff3b3b' // the hero game/lockOn.js is locked onto
export function computeScannerMarks(world, wando, camera, locked = null) {
  if (!wando.alive) return []
  const w = window.innerWidth
  const h = window.innerHeight
  const focalPx = h / 2 / Math.tan((camera.fov * Math.PI) / 360)
  camera.getWorldDirection(_scanCamDir)
  const marks = []
  for (const unit of world.allAlive()) {
    if (unit.team !== TEAM.ENEMY || unit.kind !== 'hero') continue
    const pos = unit.position
    if (pos.distanceTo(wando.position) > SCANNER_RANGE) continue
    const depth = _scanToUnit.subVectors(pos, camera.position).dot(_scanCamDir)
    if (depth <= camera.near) continue // behind the camera
    _scanProj.copy(pos).project(camera)
    if (Math.abs(_scanProj.x) > 1.1 || Math.abs(_scanProj.y) > 1.1) continue
    if (unit._scanRadius === undefined) {
      _scanBox.setFromObject(unit.mesh).getBoundingSphere(_scanSphere)
      unit._scanRadius = _scanSphere.radius || 1
    }
    const size = Math.max(18, Math.min(h * 0.6, (2.2 * unit._scanRadius * focalPx) / depth))
    marks.push({
      x: (_scanProj.x * 0.5 + 0.5) * w,
      y: (-_scanProj.y * 0.5 + 0.5) * h,
      size,
      color: unit === locked ? LOCKED_COLOR : SCANNER_COLOR,
      label: `${unit === locked ? 'LOCK ' : ''}${unit.aiTreeKey === 'ace' ? 'ACE ' : ''}${Math.round(pos.distanceTo(wando.position))}m`,
    })
  }
  return marks
}


// Lead indicator: the player's bolts take real time to arrive
// (PROJECTILE.player.speed — see projectiles.js), so a moving target has to
// be led. For the one moving enemy (hero or mob) nearest the crosshair,
// this projects where to aim — its intercept point for a bolt fired from
// the crosshair line right now, assuming it holds course — and hud/reticle.js draws
// a small pip there, tethered to the target. The pip turns solid when the
// crosshair line actually passes through the target's hit sphere at that
// point, i.e. "fire now and it lands if they don't turn". Purely a hint:
// nothing about the shot itself bends toward it.
const LEAD_MAX_SCREEN_FRAC = 0.28 // only targets near the crosshair (fraction of the shorter screen side)
const LEAD_MIN_SPEED = 0.5 // a parked/static target needs no lead
const _leadAim = new THREE.Vector3()
const _leadFrom = new THREE.Vector3()
const _leadPt = new THREE.Vector3()
const _leadCenter = new THREE.Vector3()
const _leadTmp = new THREE.Vector3()
const _leadProjA = new THREE.Vector3()
const _leadProjB = new THREE.Vector3()
// While game/lockOn.js holds a lock, the indicator always shows that
// target (flagged `locked`), whatever else is nearer the crosshair.
export function computeLeadIndicator(world, wando, camera, locked = null) {
  if (!wando.alive) return null
  const w = window.innerWidth
  const h = window.innerHeight
  const maxPx = Math.min(w, h) * LEAD_MAX_SCREEN_FRAC
  camera.getWorldDirection(_leadAim)
  // Same launch point manualAttack uses: the crosshair line at Wando's depth.
  const depth = _leadTmp.subVectors(wando.position, camera.position).dot(_leadAim)
  _leadFrom.copy(camera.position).addScaledVector(_leadAim, Math.max(0, depth))
  const speed = PROJECTILE.player.speed
  let best = null
  for (const unit of locked?.alive ? [locked] : world.allAlive()) {
    if (unit.team !== TEAM.ENEMY || (unit.kind !== 'hero' && unit.kind !== 'mob')) continue
    if (unit !== locked && (!unit.velocity || unit.velocity.length() < LEAD_MIN_SPEED)) continue
    hitCenterOf(unit, _leadCenter)
    if (_leadCenter.distanceTo(_leadFrom) > wando.attackRange) continue
    leadPoint(_leadFrom, unit, speed, _leadPt)
    if (_leadTmp.subVectors(_leadPt, camera.position).dot(_leadAim) <= camera.near) continue
    _leadProjB.copy(_leadPt).project(camera)
    const lx = (_leadProjB.x * 0.5 + 0.5) * w
    const ly = (-_leadProjB.y * 0.5 + 0.5) * h
    const offPx = Math.hypot(lx - w / 2, ly - h / 2)
    if ((offPx > maxPx && unit !== locked) || (best && offPx >= best.offPx)) continue
    _leadProjA.copy(_leadCenter).project(camera)
    // Distance from the lead point to the crosshair line, vs. the target's
    // hit radius — "would a shot fired right now connect?"
    const along = _leadTmp.subVectors(_leadPt, _leadFrom).dot(_leadAim)
    const lateral = _leadTmp.addScaledVector(_leadAim, -along).length()
    best = {
      offPx,
      tx: (_leadProjA.x * 0.5 + 0.5) * w,
      ty: (-_leadProjA.y * 0.5 + 0.5) * h,
      lx,
      ly,
      onTarget: unit === locked || (along > 0 && lateral <= effectiveHitRadius(unit) + PROJECTILE.player.radius),
      locked: unit === locked,
    }
  }
  return best
}
