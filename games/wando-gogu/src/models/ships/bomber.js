import * as THREE from 'three'
import { materials, mesh, extrudedPlate } from '../common.js'

// Hero ship — "Flying-Wing Bomber": the widest, flattest silhouette in the
// roster. A tailless chevron wing with a sawtooth trailing edge, four
// engine humps on its back and a belly rack of heavy ordnance.

export const id = 'bomber'
export const name = 'Flying-Wing Bomber'
export const archetype = 'siege bomber'
export const shipBlurb = 'Siege bomber — tailless sawtooth flying wing, four engine humps, belly ordnance rack.'

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Chevron wing (footprint with +y = forward), sawtooth trailing edge.
  const wing = extrudedPlate(
    [
      [0, 0.95], [1.45, -0.3], [1.3, -0.55], [0.8, -0.3], [0.45, -0.62], [0, -0.38],
      [-0.45, -0.62], [-0.8, -0.3], [-1.3, -0.55], [-1.45, -0.3],
    ],
    0.12,
    0.05,
  )
  // extrudedPlate re-centers the footprint; these offsets put footprint y at
  // z = 0.1 - y for both plates.
  g.add(mesh(wing, m.hull, { pos: [0, 0, -0.065] }))
  // Dark underside layer peeking out below (makes the wing read thick).
  const belly = extrudedPlate([[0, 0.75], [1.15, -0.22], [0, -0.3], [-1.15, -0.22]], 0.08, 0.03)
  g.add(mesh(belly, m.dark, { pos: [0, -0.1, -0.125] }))
  // Central crew blister + slit canopy.
  g.add(mesh(new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.hull, { pos: [0, 0.06, -0.15], scale: [0.85, 0.42, 1.6] }))
  g.add(mesh(new THREE.BoxGeometry(0.34, 0.05, 0.14), m.glass, { pos: [0, 0.21, -0.62], rot: [-0.35, 0, 0] }))
  // Four engine humps on the back, exhausting over the trailing edge.
  const hump = new THREE.BoxGeometry(0.22, 0.14, 0.6)
  const intake = new THREE.BoxGeometry(0.2, 0.04, 0.05)
  const exhaust = new THREE.BoxGeometry(0.18, 0.07, 0.03)
  for (const x of [-0.72, -0.34, 0.34, 0.72]) {
    const z = Math.abs(x) > 0.5 ? 0.0 : 0.12
    g.add(mesh(hump, m.dark, { pos: [x, 0.1, z] }))
    g.add(mesh(intake, m.trim, { pos: [x, 0.16, z - 0.3] }))
    g.add(mesh(exhaust, m.glow, { pos: [x, 0.1, z + 0.31] }))
    g.add(mesh(new THREE.BoxGeometry(0.1, 0.035, 0.035), m.hot, { pos: [x, 0.1, z + 0.32] }))
  }
  // Bomb bay doors outline on top (glow strips) — the "payload" tell.
  for (const x of [-0.12, 0.12]) g.add(mesh(new THREE.BoxGeometry(0.025, 0.02, 0.5), m.glow, { pos: [x, 0.12, 0.3] }))
  // Belly rack: four heavy bombs on dark pylons.
  const bomb = new THREE.CapsuleGeometry(0.075, 0.38, 3, 8)
  const fin = new THREE.BoxGeometry(0.2, 0.02, 0.08)
  for (const x of [-0.5, -0.22, 0.22, 0.5]) {
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.08, 0.3), m.dark, { pos: [x, -0.16, -0.05] }))
    g.add(mesh(bomb, m.trim, { pos: [x, -0.27, -0.05], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(fin, m.dark, { pos: [x, -0.27, 0.22] }))
    g.add(mesh(new THREE.BoxGeometry(0.16, 0.02, 0.03), m.glow, { pos: [x, -0.27, -0.16] }))
  }
  // Wingtip navigation lights.
  for (const x of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.12, 0.04, 0.06), m.glow, { pos: [x * 1.36, 0.02, 0.38] }))
  g.position.y = 1
  return g
}
