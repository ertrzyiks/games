import * as THREE from 'three'
import { TEAM } from './config.js'
import { hornet as buildHornet } from './models/ships/wingman.js'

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

// Special-attack projectiles (specials/): homing missiles (small team-
// coloured cones), cluster bomblets and scatter pellets.
const MISSILE_GEOMETRY = new THREE.ConeGeometry(0.16, 0.7, 6)
const MISSILE_MATERIAL = {
  [TEAM.ALLY]: new THREE.MeshBasicMaterial({ color: 0xff5a7a }),
  [TEAM.ENEMY]: new THREE.MeshBasicMaterial({ color: 0xff9a3c }),
}
const BOMBLET_GEOMETRY = new THREE.SphereGeometry(0.22, 6, 4)
const BOMBLET_MATERIAL = new THREE.MeshBasicMaterial({ color: 0xffb347 })
const PELLET_GEOMETRY = new THREE.SphereGeometry(0.14, 6, 4)
const PELLET_MATERIAL = new THREE.MeshBasicMaterial({ color: 0x7cffb2 })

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

// `clock()` is the time update(now) is called with — the live game's
// clock (World.time), so a visual started mid-tick and the update that ages
// it measure time the same way.
export function createEffectsSystem(scene, clock = () => performance.now()) {
  const projectiles = [] // { proj, mesh }
  const flashes = []
  const explosions = []
  const shields = new Set() // meshes currently visible, pulsed every update()
  const boosting = new Map() // hero -> timestamp of its last boost-flame spawn
  const boostParticles = []
  const _dir = new THREE.Vector3()
  const visuals = [] // { obj, mesh, update(now) } — see trackVisual
  const blasts = []

  function triggerAttackEffect(attacker, target) {
    spawnFlash(target)
  }

  // Starts drawing a projectiles.js projectile. Its `visualOffset` (e.g. the
  // player's wingtip vs. the crosshair-aligned line the bolt really flies
  // along — see ai.js's playerFireLine) is eased to zero over the first
  // VISUAL_OFFSET_EASE_S of flight, so a bolt visibly leaves the ship yet is
  // drawn exactly on its true path by the time it could hit anything.
  function trackProjectile(proj) {
    let mesh
    if (proj.kind === 'rocket') mesh = new THREE.Mesh(ROCKET_GEOMETRY, ROCKET_MATERIAL)
    else if (proj.kind === 'missile') mesh = new THREE.Mesh(MISSILE_GEOMETRY, MISSILE_MATERIAL[proj.team])
    else if (proj.kind === 'bomblet') mesh = new THREE.Mesh(BOMBLET_GEOMETRY, BOMBLET_MATERIAL)
    else if (proj.kind === 'pellet') mesh = new THREE.Mesh(PELLET_GEOMETRY, PELLET_MATERIAL)
    else mesh = new THREE.Mesh(PROJECTILE_GEOMETRY[proj.team], PROJECTILE_MATERIAL[proj.team])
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
      boostParticles.push({ mesh, start: clock() })
    }
  }

  function spawnFlash(target) {
    if (!target.mesh.material?.emissive) return
    flashes.push({ unit: target, until: clock() + 120 })
  }

  function spawnExplosion(point) {
    const geometry = new THREE.SphereGeometry(0.6, 8, 6)
    const material = new THREE.MeshBasicMaterial({ color: 0xffa03c, transparent: true, opacity: 0.9 })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.copy(point)
    scene.add(mesh)
    explosions.push({ mesh, start: clock(), duration: 320 })
  }

  // An expanding, fading sphere out to `radius` — a nova or shrapnel burst.
  function spawnBlast(point, radius, color = 0xffa03c) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 20, 12),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false })
    )
    mesh.position.copy(point)
    scene.add(mesh)
    blasts.push({ mesh, start: clock() })
  }

  // Draws a special-attack object (specials/) until it's `done` or its
  // `until` passes. Kinds: 'bubble' (a shield around obj.unit, dimming
  // with hp), 'pylon' (a beacon with its taunt radius),
  // 'trail' (a burning line a→b), 'lock' (a marker over a painted unit,
  // one pip per lock), 'flares' (decoy sparks at position), 'hornet'
  // (a Wingman drone), 'beam' (a tether from obj.from to obj.to), 'aura'
  // (a glowing ring around obj.unit), 'bomb' (a falling bomb at
  // obj.position) and 'arc' (a jagged lightning bolt through obj.points).
  function trackVisual(obj) {
    const build = VISUAL_BUILDERS[obj.kind]
    if (!build) return
    const { mesh, update, shared } = build(obj)
    scene.add(mesh)
    visuals.push({ obj, mesh, shared, update: update ?? (() => {}) })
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
        // Homing projectiles turn in flight — keep the nose on the velocity.
        if (proj.homing) mesh.quaternion.setFromUnitVectors(UP, _dir.copy(proj.velocity).normalize())
      }
    }

    for (let i = visuals.length - 1; i >= 0; i--) {
      const v = visuals[i]
      if (v.obj.done || (v.obj.until !== undefined && now >= v.obj.until)) {
        scene.remove(v.mesh)
        // Model-built visuals share cached geometry/materials — keep them.
        if (!v.shared) {
          v.mesh.traverse((o) => {
            o.geometry?.dispose()
            o.material?.dispose()
          })
        }
        visuals.splice(i, 1)
      } else {
        v.update(now)
      }
    }

    for (let i = blasts.length - 1; i >= 0; i--) {
      const b = blasts[i]
      const t = Math.min(1, (now - b.start) / 450)
      b.mesh.scale.setScalar(0.15 + t * 0.85)
      b.mesh.material.opacity = 0.55 * (1 - t)
      if (t >= 1) {
        scene.remove(b.mesh)
        b.mesh.geometry.dispose()
        b.mesh.material.dispose()
        blasts.splice(i, 1)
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
    spawnBlast,
    trackVisual,
    setShieldActive,
    setBoosting,
    startAimLine,
    updateAimLine,
    cancelAimLine,
    update,
  }
}

// The hornet model is ~0.85 u long; scaled so it reads beside the carrier.
const HORNET_SCALE = 1.5
const hornetTemplates = new Map()
function hornetTemplate(team) {
  if (!hornetTemplates.has(team)) {
    const g = buildHornet(team)
    g.position.y = 0 // the model lifts itself for the gallery; we place it ourselves
    g.scale.setScalar(HORNET_SCALE)
    hornetTemplates.set(team, g)
  }
  return hornetTemplates.get(team)
}

// One builder per trackVisual kind: returns the mesh (meshes own their
// geometry/materials, disposed on removal) and an optional per-frame update.
const VISUAL_BUILDERS = {
  // The Bastion's Hardlight Shield: a translucent bubble with a hardlight
  // lattice that follows its unit, fading as it loses HP and flashing
  // white when it soaks a hit.
  bubble(obj) {
    const mesh = new THREE.Group()
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(obj.radius, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x6fd3ff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })
    )
    const lattice = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(obj.radius * 1.01, 1)),
      new THREE.LineBasicMaterial({ color: 0xbdefff, transparent: true, opacity: 0.8, depthWrite: false })
    )
    mesh.add(shell, lattice)
    const color = new THREE.Color()
    const base = new THREE.Color(0x6fd3ff)
    const white = new THREE.Color(0xffffff)
    const place = () => mesh.position.copy(obj.unit.position)
    place()
    return {
      mesh,
      update(now) {
        place()
        const health = Math.max(0, obj.hp / obj.maxHp)
        const flash = Math.max(0, 1 - (now - obj.hitAt) / 180)
        shell.material.color.copy(color.copy(base).lerp(white, flash * 0.7))
        shell.material.opacity = 0.1 + 0.22 * health + 0.04 * Math.sin(now / 110) + 0.25 * flash
        lattice.material.opacity = 0.3 + 0.5 * health
        lattice.rotation.y = now / 1400
        lattice.rotation.x = now / 2300
      },
    }
  },
  // A Wingman hornet drone (specials/wingman.js): the carrier's escort
  // model (models/ships/wingman.js), following obj.position / obj.heading.
  // Every hornet clones one cached template per team, so geometry and
  // materials are shared and never disposed.
  hornet(obj) {
    const mesh = new THREE.Group()
    const body = hornetTemplate(obj.team).clone()
    mesh.add(body)
    const target = new THREE.Vector3()
    const place = () => {
      mesh.position.copy(obj.position)
      mesh.lookAt(target.copy(obj.position).sub(obj.heading)) // lookAt aims +Z; the nose is -Z
    }
    place()
    return {
      mesh,
      shared: true,
      update(now) {
        place()
        // Diving hornets swell; screening ones pulse.
        const s = obj.mode === 'dive' ? 1.2 : obj.mode === 'screen' ? 1.08 + 0.06 * Math.sin(now / 60) : 1
        body.scale.setScalar(HORNET_SCALE * s)
      },
    }
  },
  pylon(obj) {
    const mesh = new THREE.Group()
    mesh.position.copy(obj.position)
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.9),
      new THREE.MeshBasicMaterial({ color: 0xffcc33 })
    )
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(obj.radius, 0.12, 6, 64),
      new THREE.MeshBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.6 })
    )
    ring.rotation.x = Math.PI / 2
    mesh.add(core, ring)
    return {
      mesh,
      update(now) {
        core.rotation.y = now / 300
        ring.material.opacity = 0.35 + 0.25 * Math.sin(now / 120)
      },
    }
  },
  trail(obj) {
    const length = obj.a.distanceTo(obj.b)
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.5, Math.max(length, 0.1), 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xff7a2a, transparent: true, opacity: 0.6, depthWrite: false })
    )
    mesh.position.copy(obj.a).add(obj.b).multiplyScalar(0.5)
    if (length > 1e-6) mesh.quaternion.setFromUnitVectors(UP, obj.b.clone().sub(obj.a).normalize())
    return {
      mesh,
      update(now) {
        mesh.material.opacity = 0.4 + 0.25 * Math.sin(now / 50)
      },
    }
  },
  lock(obj) {
    const mesh = new THREE.Group()
    const pips = []
    for (let i = 0; i < 6; i++) {
      const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.28), new THREE.MeshBasicMaterial({ color: 0xff3355 }))
      pip.visible = false
      mesh.add(pip)
      pips.push(pip)
    }
    return {
      mesh,
      update(now) {
        const u = obj.unit
        mesh.position.set(u.position.x, u.position.y + (u.hitCenterY ?? 0) + (u.kind === 'tower' ? 7 : 2.6), u.position.z)
        pips.forEach((pip, i) => {
          pip.visible = i < obj.count
          pip.position.x = (i - (obj.count - 1) / 2) * 0.7
          pip.rotation.y = now / 200
        })
      },
    }
  },
  flares(obj) {
    const mesh = new THREE.Group()
    mesh.position.copy(obj.position)
    const sparks = []
    for (let i = 0; i < 5; i++) {
      const spark = new THREE.Mesh(new THREE.SphereGeometry(0.35, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffe27a }))
      mesh.add(spark)
      sparks.push({ spark, angle: (i / 5) * Math.PI * 2 })
    }
    return {
      mesh,
      update(now) {
        for (const { spark, angle } of sparks) {
          const a = angle + now / 250
          spark.position.set(Math.cos(a) * 1.6, Math.sin(now / 90 + angle) * 0.6, Math.sin(a) * 1.6)
        }
      },
    }
  },
  // Siphon's Drain Beam: a pulsing tether between two units' hit centres.
  beam(obj) {
    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
    const mesh = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: obj.color ?? 0xff4d6d, transparent: true }))
    mesh.frustumCulled = false
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 1, 6, 1, true),
      new THREE.MeshBasicMaterial({ color: obj.color ?? 0xff4d6d, transparent: true, opacity: 0.55, depthWrite: false })
    )
    mesh.add(core)
    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    const place = () => {
      a.copy(obj.from.position).setY(obj.from.position.y + (obj.from.hitCenterY ?? 0))
      b.copy(obj.to.position).setY(obj.to.position.y + (obj.to.hitCenterY ?? 0))
      geometry.attributes.position.setXYZ(0, a.x, a.y, a.z)
      geometry.attributes.position.setXYZ(1, b.x, b.y, b.z)
      geometry.attributes.position.needsUpdate = true
      const length = a.distanceTo(b)
      core.position.copy(a).add(b).multiplyScalar(0.5)
      core.scale.set(1, Math.max(length, 0.01), 1)
      if (length > 1e-6) core.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize())
    }
    place()
    return {
      mesh,
      update(now) {
        place()
        core.material.opacity = 0.35 + 0.3 * Math.sin(now / 45)
      },
    }
  },
  // A glowing ring (plus a faint dome) that rides with obj.unit: Siphon's
  // Overcharge, Arc Conductor's Static Field.
  aura(obj) {
    const color = obj.color ?? 0x5ad1ff
    const mesh = new THREE.Group()
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(obj.radius, 0.1, 6, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false })
    )
    ring.rotation.x = Math.PI / 2
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(obj.radius, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false })
    )
    mesh.add(ring, dome)
    return {
      mesh,
      update(now) {
        mesh.position.copy(obj.unit.position)
        ring.material.opacity = 0.45 + 0.3 * Math.sin(now / 70)
        ring.rotation.z = now / 400
        dome.material.opacity = 0.06 + 0.04 * Math.sin(now / 90)
      },
    }
  },
  // Strato Bomber's bombs: a finned capsule, bigger for the Bunker Buster,
  // whose light blinks while its fuse burns on the ground.
  bomb(obj) {
    const size = obj.heavy ? 1.8 : 1
    const mesh = new THREE.Group()
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.22 * size, 0.5 * size, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.5, metalness: 0.4 })
    )
    const fins = new THREE.Mesh(
      new THREE.BoxGeometry(0.7 * size, 0.2 * size, 0.06 * size),
      new THREE.MeshStandardMaterial({ color: 0x252a33 })
    )
    fins.position.y = 0.42 * size
    const fins2 = fins.clone()
    fins2.rotation.y = Math.PI / 2
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.1 * size, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffd24a }))
    light.position.y = -0.1 * size
    light.position.z = 0.22 * size
    mesh.add(body, fins, fins2, light)
    return {
      mesh,
      update(now) {
        mesh.position.copy(obj.position)
        mesh.position.y += 0.5 * size
        light.visible = obj.landedAt === null || Math.floor(now / 90) % 2 === 0
      },
    }
  },
  // Arc Conductor's lightning: a jagged chain of glowing tube segments
  // through obj.points, re-jagged every few frames so it crackles, fading
  // out by obj.until.
  arc(obj) {
    const segs = 5
    const width = obj.width ?? 1
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xeaffff, transparent: true })
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x5ad1ff, transparent: true, opacity: 0.45, depthWrite: false })
    const coreGeo = new THREE.CylinderGeometry(0.07 * width, 0.07 * width, 1, 5, 1, true)
    const glowGeo = new THREE.CylinderGeometry(0.22 * width, 0.22 * width, 1, 6, 1, true)
    const mesh = new THREE.Group()
    const pieces = []
    const count = (obj.points.length - 1) * segs
    for (let i = 0; i < count; i++) {
      const core = new THREE.Mesh(coreGeo, coreMat)
      const glow = new THREE.Mesh(glowGeo, glowMat)
      mesh.add(core, glow)
      pieces.push([core, glow])
    }
    const nodes = Array.from({ length: count + 1 }, () => new THREE.Vector3())
    const jag = 0.9 * width
    const dir = new THREE.Vector3()
    const crackle = () => {
      let k = 0
      for (let i = 0; i < obj.points.length - 1; i++) {
        for (let j = 0; j < segs; j++) {
          nodes[k].lerpVectors(obj.points[i], obj.points[i + 1], j / segs)
          if (j > 0) nodes[k].add(dir.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(jag))
          k++
        }
      }
      nodes[k].copy(obj.points[obj.points.length - 1])
      pieces.forEach(([core, glow], i) => {
        const a = nodes[i]
        const b = nodes[i + 1]
        dir.subVectors(b, a)
        const length = dir.length()
        for (const m of [core, glow]) {
          m.position.copy(a).add(b).multiplyScalar(0.5)
          m.scale.set(1, Math.max(length, 0.01), 1)
          if (length > 1e-6) m.quaternion.setFromUnitVectors(UP, dir.normalize())
        }
      })
    }
    crackle()
    const start = obj.startedAt ?? obj.until - 300
    let frame = 0
    return {
      mesh,
      update(now) {
        if (++frame % 3 === 0) crackle()
        const t = Math.max(0, Math.min(1, (obj.until - now) / Math.max(1, obj.until - start)))
        coreMat.opacity = t
        glowMat.opacity = 0.45 * t
      },
    }
  },
}
