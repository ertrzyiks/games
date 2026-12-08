import * as THREE from 'three'
import { materials, mesh, beam, lathe, extrudedPlate } from '../common.js'

// Hero ship — "Tractor Claw": a compact faceted body pushing a big
// three-pronged claw ahead of it, the prongs wound with field coils and
// converging on a glowing focus sphere — a trident from above. Two
// generator spheres sit on the flanks.

export const id = 'tractor'
export const name = 'Tractor Claw'
export const archetype = 'gravity / tractor-beam controller'
export const shipBlurb = 'Tractor claw — three coil-wound prongs around a glowing focus, flank generator spheres.'

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Body of revolution, nose (+y in the profile) turned forward (-Z).
  const body = lathe([[0, -0.55], [0.22, -0.5], [0.32, -0.2], [0.34, 0.2], [0.24, 0.5], [0.14, 0.6]], 8)
  body.rotateX(-Math.PI / 2)
  g.add(mesh(body, m.hull, { pos: [0, 0, 0.35] }))
  g.add(mesh(new THREE.SphereGeometry(0.15, 8, 6), m.glass, { pos: [0, 0.26, 0.15], scale: [1, 0.7, 1.7] }))
  // Claw: three prongs at 0° (top), 120° and 240° around the Z axis.
  const coil = new THREE.TorusGeometry(0.075, 0.025, 4, 8)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    const at = (r, z) => [Math.sin(a) * r, Math.cos(a) * r, z]
    const root = at(0.2, -0.1)
    const knee = at(0.55, -0.7)
    const tip = at(0.26, -1.3)
    g.add(beam(root, knee, 0.075, 0.06, m.dark))
    g.add(beam(knee, tip, 0.06, 0.025, m.hull))
    g.add(mesh(new THREE.SphereGeometry(0.06, 6, 4), m.trim, { pos: knee }))
    g.add(mesh(new THREE.SphereGeometry(0.045, 6, 4), m.glow, { pos: tip }))
    // Field coils around the inner prong segment.
    for (const t of [0.35, 0.6]) {
      const c = root.map((v, k) => v + (knee[k] - v) * t)
      const ring = mesh(coil, m.glow, { pos: c })
      ring.lookAt(new THREE.Vector3(...knee))
      g.add(ring)
    }
  }
  // Focus sphere the prongs converge on.
  g.add(mesh(new THREE.SphereGeometry(0.15, 10, 6), m.glow, { pos: [0, 0, -1.0] }))
  g.add(mesh(new THREE.SphereGeometry(0.07, 6, 4), m.hot, { pos: [0, 0, -1.0] }))
  g.add(mesh(new THREE.TorusGeometry(0.24, 0.015, 4, 16), m.trim, { pos: [0, 0, -1.0] }))
  // Flank generator spheres on short pylons, banded with glow.
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.06, 0.2), m.dark, { pos: [x * 0.45, -0.02, 0.4] }))
    g.add(mesh(new THREE.SphereGeometry(0.2, 8, 6), m.trim, { pos: [x * 0.72, -0.02, 0.4] }))
    g.add(mesh(new THREE.TorusGeometry(0.205, 0.02, 4, 16), m.glow, { pos: [x * 0.72, -0.02, 0.4], rot: [0, Math.PI / 2, 0] }))
  }
  // Swept rear fins + ring engine.
  const fins = extrudedPlate([[-0.95, -0.25], [-0.2, 0.25], [0.2, 0.25], [0.95, -0.25], [0.9, -0.38], [-0.9, -0.38]], 0.05, 0.02)
  g.add(mesh(fins, m.hull, { pos: [0, -0.05, 0.75] }))
  for (const x of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.035, 0.035, 0.16), m.glow, { pos: [x * 0.92, -0.04, 1.06] }))
  g.add(mesh(new THREE.BoxGeometry(0.04, 0.34, 0.34), m.hull, { pos: [0, 0.3, 0.8], rot: [0.5, 0, 0] }))
  g.add(mesh(new THREE.TorusGeometry(0.13, 0.035, 4, 12), m.glow, { pos: [0, 0, 0.96] }))
  g.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 10), m.hot, { pos: [0, 0, 0.97], rot: [Math.PI / 2, 0, 0] }))
  g.position.y = 1
  return g
}
