import * as THREE from 'three'
import { materials, mesh, extrudedHull, extrudedPlate } from '../common.js'

// Hero ship — "Railgun Lancer": the longest, narrowest silhouette. Twin
// accelerator rails run most of the ship's length past a short crew spine,
// banded by capacitor collars, with a glowing charge channel between them;
// small wings sit far back.

export const id = 'railgun'
export const name = 'Railgun Lancer'
export const archetype = 'long-range sniper'
export const shipBlurb = 'Railgun lancer — twin accelerator rails as long as the ship, capacitor collars, tail wings.'

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Crew spine (cross-section extruded along Z), at the back.
  const spine = extrudedHull([[-0.17, -0.12], [0.17, -0.12], [0.2, 0.04], [0.1, 0.16], [-0.1, 0.16], [-0.2, 0.04]], 1.15, 0.04)
  g.add(mesh(spine, m.hull, { pos: [0, 0, 0.55] }))
  g.add(mesh(new THREE.SphereGeometry(0.13, 10, 8), m.glass, { pos: [0, 0.15, 0.2], scale: [1, 0.7, 2] }))
  // Twin rails + the glowing charge channel between them.
  const rail = new THREE.BoxGeometry(0.07, 0.14, 2.1)
  for (const x of [-0.1, 0.1]) g.add(mesh(rail, m.dark, { pos: [x, 0.02, -0.75] }))
  g.add(mesh(new THREE.BoxGeometry(0.04, 0.04, 2.0), m.glow, { pos: [0, 0.02, -0.75] }))
  // Muzzle brace with glowing focus.
  g.add(mesh(new THREE.BoxGeometry(0.34, 0.08, 0.1), m.trim, { pos: [0, 0.1, -1.78] }))
  g.add(mesh(new THREE.BoxGeometry(0.34, 0.08, 0.1), m.trim, { pos: [0, -0.06, -1.78] }))
  g.add(mesh(new THREE.TorusGeometry(0.07, 0.025, 6, 12), m.glow, { pos: [0, 0.02, -1.84] }))
  // Capacitor collars banding the rails, each with a glow strip.
  const collar = new THREE.BoxGeometry(0.36, 0.26, 0.1)
  const band = new THREE.BoxGeometry(0.38, 0.03, 0.05)
  for (const z of [-0.4, -0.85, -1.3]) {
    g.add(mesh(collar, m.hull, { pos: [0, 0.02, z] }))
    g.add(mesh(band, m.glow, { pos: [0, 0.16, z] }))
  }
  // Side capacitor drums along the spine.
  const drum = new THREE.CylinderGeometry(0.09, 0.09, 0.7, 8)
  for (const x of [-1, 1]) {
    g.add(mesh(drum, m.trim, { pos: [x * 0.27, -0.02, 0.35], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.05, 8), m.glow, { pos: [x * 0.27, -0.02, 0.2], rot: [Math.PI / 2, 0, 0] }))
  }
  // Small canards forward of the spine, narrow swept wings at the tail.
  const canard = extrudedPlate([[-0.45, -0.05], [-0.15, 0.08], [0.15, 0.08], [0.45, -0.05], [0.45, -0.12], [-0.45, -0.12]], 0.03, 0.015)
  g.add(mesh(canard, m.hull, { pos: [0, -0.04, -0.05] }))
  const wing = extrudedPlate([[-0.95, -0.35], [-0.2, 0.2], [0.2, 0.2], [0.95, -0.35], [0.95, -0.45], [-0.95, -0.45]], 0.05, 0.02)
  g.add(mesh(wing, m.hull, { pos: [0, -0.04, 0.85] }))
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.035, 0.035, 0.18), m.glow, { pos: [x * 0.93, -0.03, 1.12] }))
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.3, 0.3), m.dark, { pos: [x * 0.12, 0.2, 1.0], rot: [0.5, 0, 0] }))
  }
  // Twin small engines.
  for (const x of [-0.08, 0.08]) {
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 8), m.glow, { pos: [x, 0, 1.16], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 8), m.hot, { pos: [x, 0, 1.17], rot: [Math.PI / 2, 0, 0] }))
  }
  g.position.y = 1
  return g
}
