import * as THREE from 'three'
import { materials, mesh, extrudedHull, extrudedPlate } from '../common.js'

// Hero ship — "Drum Minelayer": a boxy hauler built around a big revolver
// magazine drum at the stern, its chambers glowing, with more spiked mines
// clipped along side rails. Blunt nose, stubby wings — the opposite of
// sleek.

export const id = 'minelayer'
export const name = 'Drum Minelayer'
export const archetype = 'minelayer / trapper'
export const shipBlurb = 'Minelayer — boxy hauler, stern revolver drum magazine, spiked mines on side rails.'

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Boxy hull (front-view cross-section extruded along Z), blunt wedge nose.
  const hull = extrudedHull([[-0.3, -0.18], [0.3, -0.18], [0.36, 0.0], [0.3, 0.2], [-0.3, 0.2], [-0.36, 0.0]], 1.3, 0.05)
  g.add(mesh(hull, m.hull, { pos: [0, 0, -0.2] }))
  g.add(mesh(new THREE.BoxGeometry(0.62, 0.22, 0.3), m.trim, { pos: [0, -0.03, -0.92], rot: [0.5, 0, 0] }))
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.08, 0.04), m.glow, { pos: [0, 0.05, -1.03], rot: [0.5, 0, 0] }))
  g.add(mesh(new THREE.BoxGeometry(0.4, 0.1, 0.2), m.glass, { pos: [0, 0.22, -0.6], rot: [-0.3, 0, 0] }))
  // Stern revolver drum (axis along Z) with six glowing chambers.
  g.add(mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.55, 12), m.dark, { pos: [0, 0.02, 0.72], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.TorusGeometry(0.46, 0.04, 4, 12), m.hull, { pos: [0, 0.02, 0.5] }))
  g.add(mesh(new THREE.TorusGeometry(0.46, 0.04, 4, 12), m.hull, { pos: [0, 0.02, 0.95] }))
  const chamber = new THREE.CylinderGeometry(0.09, 0.09, 0.04, 8)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    g.add(mesh(chamber, m.glow, { pos: [Math.sin(a) * 0.29, 0.02 + Math.cos(a) * 0.29, 1.0], rot: [Math.PI / 2, 0, 0] }))
  }
  g.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 8), m.hot, { pos: [0, 0.02, 1.0], rot: [Math.PI / 2, 0, 0] }))
  // Stubby wings with side thruster pods.
  const wing = extrudedPlate([[-0.95, -0.05], [-0.3, 0.25], [0.3, 0.25], [0.95, -0.05], [0.95, -0.25], [-0.95, -0.25]], 0.06)
  g.add(mesh(wing, m.hull, { pos: [0, -0.06, -0.05] }))
  // Side rails with three spiked mines each.
  const mine = new THREE.IcosahedronGeometry(0.1, 0)
  const spike = new THREE.OctahedronGeometry(0.15, 0)
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.05, 0.9), m.dark, { pos: [x * 0.82, 0.02, -0.1] }))
    for (const z of [-0.42, -0.1, 0.22]) {
      g.add(mesh(spike, m.dark, { pos: [x * 0.82, 0.12, z], scale: [0.7, 1, 0.7] }))
      g.add(mesh(mine, m.hull, { pos: [x * 0.82, 0.12, z] }))
      g.add(mesh(new THREE.SphereGeometry(0.035, 6, 4), m.glow, { pos: [x * 0.82, 0.22, z] }))
    }
    g.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.45, 8), m.dark, { pos: [x * 1.0, -0.06, 0.05], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.03, 8), m.glow, { pos: [x * 1.0, -0.06, 0.28], rot: [Math.PI / 2, 0, 0] }))
  }
  g.position.y = 1
  return g
}
