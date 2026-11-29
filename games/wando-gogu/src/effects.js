import * as THREE from 'three'
import { TEAM, ROCKET_SPEED } from './config.js'

// Shared, module-level geometry/materials — with a machine-gun fire rate
// and potentially dozens of units attacking at once, allocating a fresh
// geometry+material per shot (the original implementation) is exactly the
// kind of per-frame GC churn that causes stutter. Every projectile reuses
// the same tiny geometry and one of two team-colored materials; only
// position/scale are ever per-instance.
// A short glowing rod, not a sphere, oriented along its travel direction —
// reads as a blaster bolt rather than a bullet. MeshBasicMaterial is unlit
// (ignores scene lighting), which already gives it a flat, glowing-against
// the-lit-scene look typical of a blaster shot.
// Ally (the player's side) bolts are a bit longer and green, distinct from
// the enemy's — split per team the same way the materials already are.
const PROJECTILE_GEOMETRY = {
  [TEAM.ALLY]: new THREE.CylinderGeometry(0.045, 0.045, 0.55, 6),
  [TEAM.ENEMY]: new THREE.CylinderGeometry(0.045, 0.045, 0.38, 6),
}
const PROJECTILE_MATERIAL = {
  [TEAM.ALLY]: new THREE.MeshBasicMaterial({ color: 0x39ff6a }),
  [TEAM.ENEMY]: new THREE.MeshBasicMaterial({ color: 0xff4433 }),
}
const UP = new THREE.Vector3(0, 1, 0)

// A cone, not a sphere — oriented to point along its travel direction so it
// visibly reads as a fired projectile, not a dropped object. Bigger and
// slower than the gun's bullets (ROCKET_SPEED vs. the bullets' fixed
// 120ms-regardless-of-distance), so it's clearly a heavier single shot.
const ROCKET_GEOMETRY = new THREE.ConeGeometry(0.22, 0.9, 8)
const ROCKET_MATERIAL = new THREE.MeshStandardMaterial({ color: 0xff6a00 })

const AIM_LINE_MATERIAL = new THREE.LineBasicMaterial({ color: 0xff3b1f })

// Shield (ai.js's activateShield) — a translucent bubble that wraps the
// whole ship rather than tracking its exact silhouette, so it works for
// any of visuals.js's SHIP_CHOICES families without per-model tuning.
// Parented directly onto the hero's own mesh (see setShieldActive) so it
// rides along with position/rotation for free, same trick as a health bar.
const SHIELD_GEOMETRY = new THREE.SphereGeometry(1.7, 16, 12)
const SHIELD_BASE_MATERIAL = new THREE.MeshBasicMaterial({
  color: 0x9ecbff,
  transparent: true,
  opacity: 0.28,
  side: THREE.DoubleSide,
  depthWrite: false, // a solid bubble around the ship would otherwise occlude it instead of just tinting it
})

// Turbo (ai.js's activateTurbo) boost flame — small cone "exhaust" puffs
// trailing from behind the ship while active, approximating engine
// position from its own forward vector (offset back + out to each side)
// rather than a per-model anchor point, for the same cross-family reason
// as the shield above.
const BOOST_FLAME_GEOMETRY = new THREE.ConeGeometry(0.14, 0.6, 6)
const BOOST_FLAME_BASE_MATERIAL = new THREE.MeshBasicMaterial({ color: 0x7cc9ff, transparent: true, opacity: 0.85 })
const BOOST_FLAME_INTERVAL_MS = 45
const BOOST_FLAME_DURATION_MS = 220
const BOOST_FLAME_SIDE_OFFSET = 0.45
const BOOST_FLAME_BACK_OFFSET = 1.1

// Visual feedback for an attack — every attack in the game routes through
// here (see ai.js), not just the player's, so bot-vs-bot and creep fights
// are legible too. Ranged units (attackRange > 4) get a small travelling
// projectile; melee units get a brief emissive flash on their target.
export function createEffectsSystem(scene) {
  const projectiles = []
  const flashes = []
  const rockets = []
  const explosions = []
  const shields = new Set() // meshes currently visible, pulsed every update()
  const boosting = new Map() // hero -> timestamp of its last boost-flame spawn
  const boostParticles = []

  function triggerAttackEffect(attacker, target) {
    if (attacker.attackRange > 4) {
      spawnProjectileTo(attacker, target.position)
    } else {
      spawnFlash(target)
    }
  }

  // Wando's manual fire (see ai.js's manualAttack): always a straight shot
  // along her exact forward line to the given endpoint — never bent toward
  // a target, so there's no auto-aim, matching a fixed forward-firing gun.
  // `fromOverride` lets the twin wingtip streams visually originate left/
  // right of her center instead of dead-center. `onImpact`, like the
  // rocket's, is called once the bolt actually reaches its endpoint (not
  // at the moment of firing) — damage is simulated to land when the
  // projectile does, not instantly.
  function triggerStraightShot(attacker, endpoint, fromOverride, onImpact) {
    spawnProjectileTo(attacker, endpoint, fromOverride, onImpact)
  }

  // Toggles the shield bubble on `hero` (lazily creating it the first time
  // any hero activates one, parented to hero.mesh so it never needs its
  // own position updates). A per-hero cloned material, not the shared
  // base one, so update()'s pulse can't make two simultaneously-shielded
  // heroes flicker in lockstep off one shared opacity value.
  function setShieldActive(hero, active) {
    if (!hero._shieldMesh) {
      const mesh = new THREE.Mesh(SHIELD_GEOMETRY, SHIELD_BASE_MATERIAL.clone())
      mesh.visible = false
      hero.mesh.add(mesh)
      hero._shieldMesh = mesh
    }
    hero._shieldMesh.visible = active
    if (active) shields.add(hero._shieldMesh)
    else shields.delete(hero._shieldMesh)
  }

  // Starts/stops the periodic boost-flame emitter on `hero` — update()
  // spawns a fresh puff from it every BOOST_FLAME_INTERVAL_MS while active.
  function setBoosting(hero, active) {
    if (active) {
      if (!boosting.has(hero)) boosting.set(hero, 0)
    } else {
      boosting.delete(hero)
    }
  }

  // One flame puff per side, right behind the hero along its own -forward
  // axis — an approximation of "where the engines are" that works for any
  // ship family (see BOOST_FLAME_* above) without per-model anchor data.
  function spawnBoostFlame(hero) {
    const forward = hero.getForwardVector ? hero.getForwardVector() : new THREE.Vector3(0, 0, -1)
    const behind = hero.position.clone().addScaledVector(forward, -BOOST_FLAME_BACK_OFFSET)
    const right = new THREE.Vector3().crossVectors(UP, forward).normalize()
    const backward = forward.clone().negate()
    for (const side of [-1, 1]) {
      const mesh = new THREE.Mesh(BOOST_FLAME_GEOMETRY, BOOST_FLAME_BASE_MATERIAL.clone())
      mesh.position.copy(behind).addScaledVector(right, side * BOOST_FLAME_SIDE_OFFSET)
      mesh.quaternion.setFromUnitVectors(UP, backward) // cone tip trails away from the ship
      scene.add(mesh)
      boostParticles.push({ mesh, start: performance.now() })
    }
  }

  function spawnProjectileTo(attacker, targetPoint, fromOverride, onImpact) {
    const mesh = new THREE.Mesh(PROJECTILE_GEOMETRY[attacker.team], PROJECTILE_MATERIAL[attacker.team])
    // Use each end's own height — forcing both ends flat (a leftover from
    // when every shot was ground-to-ground) is exactly what made Wando's
    // shots fire level regardless of her pitch: her endpoint's Y (computed
    // correctly in ai.js's manualAttack from her actual forward vector) was
    // being discarded here.
    const fromSource = fromOverride || attacker.position
    const from = new THREE.Vector3(fromSource.x, attacker.mesh.position.y + 0.5, fromSource.z)
    const to = new THREE.Vector3(targetPoint.x, targetPoint.y, targetPoint.z)
    const direction = to.clone().sub(from)
    if (direction.lengthSq() > 1e-6) {
      mesh.quaternion.setFromUnitVectors(UP, direction.normalize())
    }
    mesh.position.copy(from)
    scene.add(mesh)
    projectiles.push({ mesh, from, to, start: performance.now(), duration: 120, onImpact })
  }

  function spawnFlash(target) {
    if (!target.mesh.material?.emissive) return
    flashes.push({ unit: target, until: performance.now() + 120 })
  }

  // Wando's rocket (see ai.js's fireRocket): travels forward from her
  // position to the impact point at ROCKET_SPEED (so, unlike a bullet, it's
  // slow enough to actually see in flight), then calls onImpact (AoE
  // damage) and shows a brief expanding/fading burst.
  function fireRocket(attacker, impactPoint, onImpact) {
    const from = new THREE.Vector3(attacker.position.x, attacker.mesh.position.y, attacker.position.z)
    const mesh = new THREE.Mesh(ROCKET_GEOMETRY, ROCKET_MATERIAL)
    mesh.position.copy(from)
    const direction = impactPoint.clone().sub(from).normalize()
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction)
    scene.add(mesh)
    const distance = from.distanceTo(impactPoint)
    const duration = Math.max(120, (distance / ROCKET_SPEED) * 1000)
    rockets.push({ mesh, from, to: impactPoint.clone(), start: performance.now(), duration, onImpact })
  }

  function spawnExplosion(point) {
    const geometry = new THREE.SphereGeometry(0.6, 8, 6)
    const material = new THREE.MeshBasicMaterial({ color: 0xffa03c, transparent: true, opacity: 0.9 })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.copy(point)
    scene.add(mesh)
    explosions.push({ mesh, start: performance.now(), duration: 320 })
  }

  // Tower telegraph line (see ai.js's towerStep) — one persistent line per
  // tower, stored on the tower itself since there are only ever a handful.
  function startAimLine(tower, target) {
    const from = new THREE.Vector3(tower.position.x, tower.position.y + 3, tower.position.z)
    const geometry = new THREE.BufferGeometry().setFromPoints([from, target.position])
    tower._aimLine = new THREE.Line(geometry, AIM_LINE_MATERIAL)
    scene.add(tower._aimLine)
  }

  function updateAimLine(tower, target) {
    if (!tower._aimLine) return
    const positions = tower._aimLine.geometry.attributes.position
    positions.setXYZ(0, tower.position.x, tower.position.y + 3, tower.position.z)
    positions.setXYZ(1, target.position.x, target.position.y, target.position.z)
    positions.needsUpdate = true
  }

  function cancelAimLine(tower) {
    if (!tower._aimLine) return
    scene.remove(tower._aimLine)
    tower._aimLine.geometry.dispose()
    tower._aimLine = null
  }

  function update(now) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i]
      const t = Math.min(1, (now - p.start) / p.duration)
      p.mesh.position.lerpVectors(p.from, p.to, t)
      if (t >= 1) {
        scene.remove(p.mesh)
        // Geometry/material are shared module-level singletons — never
        // dispose them here, only the per-shot mesh goes away.
        projectiles.splice(i, 1)
        p.onImpact?.()
      }
    }

    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i]
      if (!f.unit.alive || now >= f.until) {
        f.unit.mesh.material.emissive.setHex(0x000000)
        flashes.splice(i, 1)
      } else {
        f.unit.mesh.material.emissive.setHex(0xffffff)
      }
    }

    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i]
      const t = Math.min(1, (now - r.start) / r.duration)
      r.mesh.position.lerpVectors(r.from, r.to, t)
      if (t >= 1) {
        scene.remove(r.mesh)
        // ROCKET_GEOMETRY/ROCKET_MATERIAL are shared singletons, like the
        // projectile ones — never dispose them here.
        spawnExplosion(r.to)
        r.onImpact()
        rockets.splice(i, 1)
      }
    }

    for (let i = explosions.length - 1; i >= 0; i--) {
      const ex = explosions[i]
      const t = Math.min(1, (now - ex.start) / ex.duration)
      const scale = 1 + t * 6
      ex.mesh.scale.set(scale, scale, scale)
      ex.mesh.material.opacity = 0.9 * (1 - t)
      if (t >= 1) {
        scene.remove(ex.mesh)
        ex.mesh.geometry.dispose()
        ex.mesh.material.dispose()
        explosions.splice(i, 1)
      }
    }

    // A slow shimmer rather than a static bubble — every currently-visible
    // shield mesh pulses independently since each has its own cloned
    // material (see setShieldActive).
    for (const mesh of shields) {
      mesh.material.opacity = 0.22 + 0.12 * Math.sin(now / 150)
    }

    for (const [hero, lastSpawn] of boosting) {
      if (now - lastSpawn >= BOOST_FLAME_INTERVAL_MS) {
        spawnBoostFlame(hero)
        boosting.set(hero, now)
      }
    }
    for (let i = boostParticles.length - 1; i >= 0; i--) {
      const p = boostParticles[i]
      const t = Math.min(1, (now - p.start) / BOOST_FLAME_DURATION_MS)
      p.mesh.scale.setScalar(1 - t * 0.6)
      p.mesh.material.opacity = 0.85 * (1 - t)
      if (t >= 1) {
        scene.remove(p.mesh)
        p.mesh.material.dispose() // cloned per-particle, unlike the shared geometry
        boostParticles.splice(i, 1)
      }
    }
  }

  return {
    triggerAttackEffect,
    triggerStraightShot,
    fireRocket,
    setShieldActive,
    setBoosting,
    startAimLine,
    updateAimLine,
    cancelAimLine,
    update,
  }
}
