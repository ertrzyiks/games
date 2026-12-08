import * as THREE from 'three'
import { materials, mesh, extrudedHull, extrudedPlate, lathe } from '../common.js'

// Hero ship — "Hornet Carrier": the Wingman Hornets escort leader. A broad,
// straight-winged hex fuselage whose wings carry four open docking cradles
// (two per wing, on TOP so they read from the game's high camera) for the
// small Hornet drones (`hornet` below) that fly in formation beside it.

export const id = 'wingman'
export const name = 'Hornet Carrier'
export const archetype = 'escort carrier'
export const shipBlurb = 'Escort carrier — broad hex fuselage, four drone cradles along straight wings.'

// Centers of the four docking cradles in the fighter's local space (before
// its group's y = 1 lift) — handy for docking/launch animations.
export const HORNET_DOCKS = [
  [-1.0, 0.06, 0.2],
  [-0.58, 0.06, 0.2],
  [0.58, 0.06, 0.2],
  [1.0, 0.06, 0.2],
]

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Hex fuselage (front-view cross-section extruded along Z).
  const fuselage = extrudedHull(
    [[-0.24, -0.14], [0.24, -0.14], [0.32, 0.02], [0.2, 0.2], [-0.2, 0.2], [-0.32, 0.02]],
    1.7,
    0.05,
  )
  g.add(mesh(fuselage, m.hull, { pos: [0, 0, 0.1] }))
  g.add(mesh(new THREE.ConeGeometry(0.28, 0.6, 6), m.trim, { pos: [0, 0.02, -1.08], rot: [-Math.PI / 2, 0, 0], scale: [1, 1, 0.7] }))
  g.add(mesh(new THREE.SphereGeometry(0.16, 10, 8), m.glass, { pos: [0, 0.2, -0.5], scale: [1, 0.7, 1.8] }))
  // Dorsal spine and command light.
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.08, 0.9), m.dark, { pos: [0, 0.24, 0.3] }))
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.03, 0.05), m.glow, { pos: [0, 0.29, -0.15] }))
  // Straight, slightly tapered wings (footprint with +y = forward).
  const wing = extrudedPlate(
    [[-1.3, 0.08], [-0.25, 0.38], [0.25, 0.38], [1.3, 0.08], [1.3, -0.3], [0.25, -0.38], [-0.25, -0.38], [-1.3, -0.3]],
    0.07,
  )
  g.add(mesh(wing, m.hull, { pos: [0, -0.02, 0.15] }))
  // Docking cradles: an open saddle (two side rails + a rear clamp) around a
  // glowing pad. Empty cradles still read as "something launches from here".
  const rail = new THREE.BoxGeometry(0.05, 0.08, 0.5)
  const clamp = new THREE.BoxGeometry(0.28, 0.1, 0.06)
  const pad = new THREE.BoxGeometry(0.16, 0.02, 0.36)
  for (const [x, y, z] of HORNET_DOCKS) {
    for (const s of [-1, 1]) g.add(mesh(rail, m.dark, { pos: [x + s * 0.13, y, z] }))
    g.add(mesh(clamp, m.dark, { pos: [x, y + 0.01, z + 0.25] }))
    g.add(mesh(pad, m.glow, { pos: [x, y - 0.02, z] }))
  }
  // Wingtip lights + wingtip trim fences.
  for (const x of [-1.3, 1.3]) {
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.16, 0.42), m.trim, { pos: [x, 0.04, 0.05] }))
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.04, 0.1), m.glow, { pos: [x, 0.13, -0.14] }))
  }
  // Twin outward-canted tails at the wing root.
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.05, 0.42, 0.4), m.hull, { pos: [x * 0.3, 0.3, 0.78], rot: [0.4, 0, x * -0.35] }))
  }
  // One big central engine.
  g.add(mesh(lathe([[0.18, -0.25], [0.27, -0.1], [0.27, 0.15], [0.22, 0.25]], 10), m.dark, { pos: [0, 0, 1.08], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 10), m.glow, { pos: [0, 0, 1.33], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 10), m.hot, { pos: [0, 0, 1.35], rot: [Math.PI / 2, 0, 0] }))
  g.position.y = 1
  return g
}

// Hornet: the carrier's escort drone, ~0.4x its length. A dart body with the
// carrier's trim nose, stubby team-coloured wings with glowing tips, a
// single glowing sensor eye and a bright engine — so a pack of them reads
// at a distance as "four small lights around the carrier".
export function hornet(team) {
  const m = materials(team)
  const g = new THREE.Group()
  const body = lathe([[0, -0.42], [0.09, -0.4], [0.12, -0.12], [0.11, 0.18], [0.06, 0.36], [0, 0.42]], 8)
  body.rotateX(-Math.PI / 2) // profile's +y (nose) → forward (-Z)
  g.add(mesh(body, m.hull))
  g.add(mesh(new THREE.ConeGeometry(0.075, 0.16, 6), m.trim, { pos: [0, 0, -0.46], rot: [-Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.SphereGeometry(0.055, 8, 6), m.glow, { pos: [0, 0.07, -0.26] })) // sensor eye
  const wing = extrudedPlate([[-0.36, -0.06], [-0.1, 0.12], [0.1, 0.12], [0.36, -0.06], [0.36, -0.16], [-0.36, -0.16]], 0.035, 0.015)
  g.add(mesh(wing, m.hull, { pos: [0, -0.02, 0.08] }))
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.04, 0.14), m.glow, { pos: [x * 0.36, -0.01, 0.13] }))
    g.add(mesh(new THREE.BoxGeometry(0.025, 0.16, 0.14), m.dark, { pos: [x * 0.08, 0.1, 0.3], rot: [0.4, 0, x * -0.5] }))
  }
  g.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 8), m.glow, { pos: [0, 0, 0.42], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 8), m.hot, { pos: [0, 0, 0.43], rot: [Math.PI / 2, 0, 0] }))
  g.position.y = 1
  return g
}
