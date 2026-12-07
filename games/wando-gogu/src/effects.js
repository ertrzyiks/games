import * as THREE from 'three'
import { TEAM } from './config.js'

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
// slower than the gun's bolts (ROCKET_SPEED vs. PROJECTILE.*.speed), so
// it's clearly a heavier single shot.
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

// Visual feedback for attacks. Projectiles themselves are gameplay objects
// owned by projectiles.js (world.projectiles) — this only draws them: each
// one is handed over via trackProjectile at launch, and update() syncs a
// mesh to its live position until it's done. A melee hit (the only attack
// that's still instant) gets a brief emissive flash on its target instead.
const VISUAL_OFFSET_EASE_S = 0.15 // see trackProjectile

export function createEffectsSystem(scene) {
  const projectiles = [] // { proj, mesh }
  const flashes = []
  const explosions = []
  const shields = new Set() // meshes currently visible, pulsed every update()
  const boosting = new Map() // hero -> timestamp of its last boost-flame spawn
  const boostParticles = []
  const _dir = new THREE.Vector3()

  function triggerAttackEffect(attacker, target) {
    spawnFlash(target)
  }

  // Starts drawing a projectiles.js projectile. Its `visualOffset` (e.g. the
  // player's wingtip vs. the crosshair-aligned line the bolt really flies
  // along — see ai.js's playerFireLine) is eased to zero over the first
  // VISUAL_OFFSET_EASE_S of flight, so a bolt visibly leaves the ship yet is
  // drawn exactly on its true path by the time it could hit anything.
  function trackProjectile(proj) {
    const rocket = proj.kind === 'rocket'
    const mesh = rocket
      ? new THREE.Mesh(ROCKET_GEOMETRY, ROCKET_MATERIAL)
      : new THREE.Mesh(PROJECTILE_GEOMETRY[proj.team], PROJECTILE_MATERIAL[proj.team])
    _dir.copy(proj.velocity).normalize()
    mesh.quaternion.setFromUnitVectors(UP, _dir)
    placeProjectileMesh(proj, mesh)
    scene.add(mesh)
    projectiles.push({ proj, mesh })
  }

  function placeProjectileMesh(proj, mesh) {
    mesh.position.copy(proj.position)
    if (proj.visualOffset) {
      const k = 1 - Math.min(1, proj.age / VISUAL_OFFSET_EASE_S)
      if (k > 0) mesh.position.addScaledVector(proj.visualOffset, k * k)
    }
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

  function spawnFlash(target) {
    if (!target.mesh.material?.emissive) return
    flashes.push({ unit: target, until: performance.now() + 120 })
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
      const { proj, mesh } = projectiles[i]
      if (proj.done) {
        // Geometry/material are shared module-level singletons — never
        // dispose them here, only the per-shot mesh goes away. (A rocket's
        // blast visual is spawned by its own onImpact — see ai.js.)
        scene.remove(mesh)
        projectiles.splice(i, 1)
      } else {
        placeProjectileMesh(proj, mesh)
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
    trackProjectile,
    spawnExplosion,
    setShieldActive,
    setBoosting,
    startAimLine,
    updateAimLine,
    cancelAimLine,
    update,
  }
}
