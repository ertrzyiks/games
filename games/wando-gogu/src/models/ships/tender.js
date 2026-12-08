import * as THREE from 'three'
import { materials, mesh, extrudedHull, beam, lathe } from '../common.js'

// Hero ship — "Twin-Hull Tender": a catamaran of two pontoon hulls bridged
// by a work deck — an "H" from above, unlike any other ship. Two forward
// manipulator arms end in glowing tool heads, and a dish projector on the
// cabin roof points up.

export const id = 'tender'
export const name = 'Twin-Hull Tender'
export const archetype = 'support / repair'
export const shipBlurb = 'Repair tender — twin pontoon hulls, forward manipulator arms, roof dish projector.'

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Two pontoon hulls (octagonal cross-section extruded along Z).
  const pontoon = extrudedHull(
    [[-0.1, -0.15], [0.1, -0.15], [0.17, -0.07], [0.17, 0.07], [0.1, 0.15], [-0.1, 0.15], [-0.17, 0.07], [-0.17, -0.07]],
    1.8,
    0.04,
  )
  const noseCap = new THREE.SphereGeometry(0.19, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2)
  for (const x of [-1, 1]) {
    const px = x * 0.66
    g.add(mesh(pontoon, m.hull, { pos: [px, 0, 0.05] }))
    g.add(mesh(noseCap, m.trim, { pos: [px, 0, -0.88], rot: [-Math.PI / 2, 0, 0], scale: [1, 1.3, 1] }))
    g.add(mesh(new THREE.BoxGeometry(0.36, 0.03, 0.06), m.glow, { pos: [px, 0.04, -0.4] }))
    g.add(mesh(new THREE.BoxGeometry(0.36, 0.03, 0.06), m.glow, { pos: [px, 0.04, 0.3] }))
    // Rear engine.
    g.add(mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 8), m.glow, { pos: [px, 0, 0.99], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8), m.hot, { pos: [px, 0, 1.01], rot: [Math.PI / 2, 0, 0] }))
    // Manipulator arm: shoulder → elbow → tool head, reaching ahead.
    const shoulder = [px - x * 0.1, 0.05, -0.7]
    const elbow = [x * 0.5, 0.25, -1.1]
    const wrist = [x * 0.22, 0.05, -1.35]
    g.add(beam(shoulder, elbow, 0.05, 0.04, m.dark))
    g.add(beam(elbow, wrist, 0.04, 0.03, m.dark))
    g.add(mesh(new THREE.SphereGeometry(0.06, 6, 4), m.trim, { pos: elbow }))
    g.add(mesh(new THREE.ConeGeometry(0.06, 0.14, 6), m.trim, { pos: [wrist[0], wrist[1], wrist[2] - 0.05], rot: [-Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.SphereGeometry(0.045, 6, 4), m.glow, { pos: [wrist[0], wrist[1], wrist[2] - 0.13] }))
  }
  // Work deck bridging the hulls + cargo canisters.
  g.add(mesh(new THREE.BoxGeometry(1.2, 0.07, 1.0), m.dark, { pos: [0, -0.02, 0.15] }))
  const canister = new THREE.CylinderGeometry(0.08, 0.08, 0.3, 8)
  for (const x of [-0.3, 0.3]) {
    g.add(mesh(canister, m.trim, { pos: [x, 0.08, 0.5], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.04, 8), m.glow, { pos: [x, 0.08, 0.5], rot: [Math.PI / 2, 0, 0] }))
  }
  // Cabin with a wide front window.
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.26, 0.6), m.hull, { pos: [0, 0.14, -0.05] }))
  g.add(mesh(new THREE.BoxGeometry(0.42, 0.1, 0.05), m.glass, { pos: [0, 0.2, -0.35], rot: [-0.3, 0, 0] }))
  // Roof dish projector, facing up.
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.12, 6), m.dark, { pos: [0, 0.33, 0.05] }))
  g.add(mesh(lathe([[0.04, 0], [0.24, 0.07], [0.28, 0.12], [0.26, 0.13], [0.04, 0.04]], 14), m.trim, { pos: [0, 0.38, 0.05] }))
  g.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), m.glow, { pos: [0, 0.48, 0.05] }))
  g.add(mesh(new THREE.TorusGeometry(0.2, 0.015, 4, 20), m.glow, { pos: [0, 0.45, 0.05], rot: [Math.PI / 2, 0, 0] }))
  g.position.y = 1
  return g
}
