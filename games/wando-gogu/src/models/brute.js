import * as THREE from 'three'
import { materials, mesh, extrudedHull } from './common.js'

// Variant of "Hover Armor" (armor.js) that only reimagines the Mob — fighter/
// tower/base are the exact same meshes, re-exported below. Direction: make
// it heavier and slower-looking — a wider/taller hull, add-on side armor
// skirts, and a raised twin-mortar platform instead of a single turret.

export const id = 'brute'
export const name = 'Siege Brute'
export const blurb = 'Hover Armor, with a heavier mob — wide hull, side armor skirts, raised twin mortars.'

export { fighter, tower, base, shipBlurb } from './armor.js'

export function mob(team) {
  const m = materials(team)
  const g = new THREE.Group()
  const hull = extrudedHull(
    [[-0.5, 0], [0.5, 0], [0.58, 0.2], [0.42, 0.4], [-0.42, 0.4], [-0.58, 0.2]],
    1.3,
    0.06,
  )
  g.add(mesh(hull, m.hull, { pos: [0, 0.5, 0] }))
  g.add(mesh(new THREE.BoxGeometry(1.18, 0.12, 1.4), m.dark, { pos: [0, 0.28, 0] })) // wide skirt
  // Bolt-on side armor plates — the extra bulk that reads as "heavy".
  for (const x of [-0.56, 0.56]) g.add(mesh(new THREE.BoxGeometry(0.08, 0.5, 1.1), m.dark, { pos: [x, 0.5, 0] }))
  // Raised platform + twin heavy mortar barrels instead of a single turret.
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.14, 0.5), m.dark, { pos: [0, 0.78, 0.05] }))
  const mortar = new THREE.CylinderGeometry(0.1, 0.08, 0.5, 8)
  for (const x of [-0.14, 0.14]) g.add(mesh(mortar, m.hull, { pos: [x, 0.95, -0.15], rot: [1.0, 0, 0] }))
  g.add(mesh(new THREE.BoxGeometry(0.18, 0.05, 0.03), m.glow, { pos: [0, 0.95, -0.02] }))
  // Four bigger hover pads, same layout as armor but scaled up for the
  // wider hull.
  const pad = new THREE.CylinderGeometry(0.18, 0.23, 0.1, 8)
  const emitter = new THREE.CylinderGeometry(0.15, 0.15, 0.02, 8)
  for (const x of [-0.48, 0.48]) {
    for (const z of [-0.5, 0.5]) {
      g.add(mesh(pad, m.dark, { pos: [x, 0.19, z] }))
      g.add(mesh(emitter, m.glow, { pos: [x, 0.14, z] }))
    }
  }
  const thruster = new THREE.BoxGeometry(0.2, 0.12, 0.05)
  for (const x of [-0.24, 0.24]) g.add(mesh(thruster, m.glow, { pos: [x, 0.5, 0.74] }))
  return g
}
