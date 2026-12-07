import * as THREE from 'three'
import { materials, mesh, extrudedHull, beam } from './common.js'

// Variant of "Hover Armor" (armor.js) that only reimagines the Mob — fighter/
// tower/base are the exact same meshes, re-exported below. Direction: drop
// the hover pads entirely for four splayed jointed legs (a small walking
// scout rather than a hovercraft), a raised sensor stalk with one glowing
// eye instead of a turret dome, and twin low light cannons.

export const id = 'spidr'
export const name = 'Stalker Scout'
export const blurb = 'Hover Armor, with a walking mob — four jointed legs, a raised sensor eye, no turret.'

export { fighter, tower, base, shipBlurb } from './armor.js'

export function mob(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Small angular carapace.
  const hull = extrudedHull([[-0.26, 0], [0.26, 0], [0.32, 0.22], [-0.32, 0.22]], 0.6, 0.03)
  g.add(mesh(hull, m.hull, { pos: [0, 0.46, 0] }))
  // Raised sensor stalk with a single glowing eye.
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.22, 6), m.dark, { pos: [0, 0.68, -0.1] }))
  g.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), m.glow, { pos: [0, 0.8, -0.1] }))
  // Four splayed jointed legs (hip -> knee -> foot), angled outward like a
  // tabletop miniature's walker rather than hover pads.
  for (const [x, z] of [
    [-0.25, -0.2],
    [0.25, -0.2],
    [-0.25, 0.2],
    [0.25, 0.2],
  ]) {
    const sign = Math.sign(x)
    const hip = [x, 0.42, z]
    const knee = [x + sign * 0.3, 0.34, z]
    const foot = [x + sign * 0.42, 0.04, z * 1.6]
    g.add(beam(hip, knee, 0.06, 0.045, m.dark))
    g.add(beam(knee, foot, 0.045, 0.03, m.dark))
    g.add(mesh(new THREE.SphereGeometry(0.05, 6, 4), m.glow, { pos: foot }))
  }
  // Twin low-mounted light cannons.
  const barrel = new THREE.CylinderGeometry(0.025, 0.025, 0.4, 6)
  for (const x of [-0.1, 0.1]) g.add(mesh(barrel, m.dark, { pos: [x, 0.4, -0.45], rot: [Math.PI / 2, 0, 0] }))
  return g
}
