import * as THREE from 'three'
import { materials, mesh, extrudedHull } from './common.js'

// Variant of "Hover Armor" (armor.js) that only reimagines the Mob — fighter/
// tower/base are the exact same meshes, re-exported below. Direction: an
// aerodynamic wedge, but with real height/volume instead of a flat slab —
// a raised dorsal spine carries the cannon up high, angled side intake
// blocks give the flanks bulk, and swept-up rear stabilizer fins add
// height at the back.

export const id = 'wedge'
export const name = 'Wedge Runner'
export const blurb = 'Hover Armor, with a raked wedge mob — raised dorsal spine, side intakes, swept tail fins.'

export { fighter, tower, base, shipBlurb } from './armor.js'

export function mob(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Wedge hull — a taller ridge than a flat deck, so the silhouette already
  // rises toward the middle before anything else is added on top.
  const hull = extrudedHull(
    [[-0.46, 0], [0.46, 0], [0.46, 0.16], [0.14, 0.46], [-0.14, 0.46], [-0.46, 0.16]],
    1.3,
    0.04,
  )
  g.add(mesh(hull, m.hull, { pos: [0, 0.4, 0] }))
  g.add(mesh(new THREE.BoxGeometry(0.86, 0.1, 1.3), m.dark, { pos: [0, 0.2, 0] })) // skirt
  // Raised dorsal spine running most of the hull's length — breaks up the
  // flat top and gives the cannon somewhere to sit up high.
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.24, 0.9), m.dark, { pos: [0, 0.74, -0.05] }))
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.05, 0.86), m.glow, { pos: [0, 0.87, -0.05] }))
  // Sharp raked nose spike.
  g.add(mesh(new THREE.ConeGeometry(0.12, 0.6, 4), m.dark, { pos: [0, 0.46, -0.95], rot: [Math.PI / 2, Math.PI / 4, 0], scale: [1, 1, 0.6] }))
  // Spinal cannon, mounted up on the raised deck instead of floating low.
  g.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.75, 6), m.dark, { pos: [0, 0.85, -0.25], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.BoxGeometry(0.12, 0.12, 0.06), m.glow, { pos: [0, 0.85, -0.64] }))
  // Angled side intake blocks — volume on the flanks instead of a flat slab.
  for (const x of [-0.4, 0.4]) {
    const sign = Math.sign(x)
    g.add(mesh(new THREE.BoxGeometry(0.14, 0.2, 0.5), m.dark, { pos: [x, 0.42, 0.15], rot: [0, 0, sign * 0.12] }))
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.42), m.glow, { pos: [x, 0.5, 0.15] }))
  }
  // Swept-up rear stabilizer fins — adds height at the back, breaking the
  // flat tail.
  for (const x of [-0.3, 0.3]) {
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.3, 0.3), m.hull, { pos: [x, 0.6, 0.55], rot: [0.2, 0, Math.sign(x) * -0.3] }))
  }
  // Two big inboard hover pads, front and back, instead of four corner pads.
  const pad = new THREE.CylinderGeometry(0.17, 0.21, 0.08, 8)
  const emitter = new THREE.CylinderGeometry(0.14, 0.14, 0.02, 8)
  for (const z of [-0.45, 0.45]) {
    g.add(mesh(pad, m.dark, { pos: [0, 0.14, z] }))
    g.add(mesh(emitter, m.glow, { pos: [0, 0.09, z] }))
  }
  // Rear thrusters.
  const thruster = new THREE.BoxGeometry(0.14, 0.08, 0.04)
  for (const x of [-0.22, 0.22]) g.add(mesh(thruster, m.glow, { pos: [x, 0.38, 0.64] }))
  return g
}
