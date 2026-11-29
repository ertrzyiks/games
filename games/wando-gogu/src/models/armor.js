import * as THREE from 'three'
import { materials, mesh, extrudedHull, extrudedPlate } from './common.js'

// Prototype family A — "Hover Armor": chunky, angular, faceted plating over a
// dark gunmetal frame; heavy hovercraft rather than wheels or legs. Reads as
// tough and military from a distance thanks to big flat facets.

export const id = 'armor'
export const name = 'Hover Armor'
export const blurb = 'Chunky angular hovercraft — faceted plating, hover pads, heavy turrets.'
// Shown on the start-of-match ship picker (shipPicker.js) — describes this
// family's fighter specifically.
export const shipBlurb = 'Heavy gunship — armored hex fuselage, twin engine pods, wingtip cannons.'

// Mob: a small hover tank with a twin-barrel turret on four glowing pads.
export function creep(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Cross-section (front view) extruded along Z = hull length.
  const hull = extrudedHull(
    [[-0.42, 0], [0.42, 0], [0.52, 0.16], [0.36, 0.32], [-0.36, 0.32], [-0.52, 0.16]],
    1.1,
    0.05,
  )
  g.add(mesh(hull, m.hull, { pos: [0, 0.5, 0] }))
  g.add(mesh(new THREE.BoxGeometry(1.0, 0.1, 1.18), m.dark, { pos: [0, 0.3, 0] })) // skirt
  // Sloped front glacis plate.
  g.add(mesh(new THREE.BoxGeometry(0.78, 0.05, 0.34), m.dark, { pos: [0, 0.6, -0.56], rot: [0.55, 0, 0] }))
  // Turret + twin barrels.
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.18, 6), m.hull, { pos: [0, 0.75, 0.08] }))
  const barrel = new THREE.CylinderGeometry(0.035, 0.035, 0.6, 6)
  for (const x of [-0.07, 0.07]) {
    g.add(mesh(barrel, m.dark, { pos: [x, 0.77, -0.3], rot: [Math.PI / 2, 0, 0] }))
  }
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.05, 0.03), m.glow, { pos: [0, 0.82, -0.12] })) // gunner sight
  // Four hover pads with glowing emitters underneath.
  const pad = new THREE.CylinderGeometry(0.15, 0.19, 0.09, 8)
  const emitter = new THREE.CylinderGeometry(0.12, 0.12, 0.02, 8)
  for (const x of [-0.42, 0.42]) {
    for (const z of [-0.42, 0.42]) {
      g.add(mesh(pad, m.dark, { pos: [x, 0.21, z] }))
      g.add(mesh(emitter, m.glow, { pos: [x, 0.16, z] }))
    }
  }
  // Rear thrusters + front headlight bar.
  const thruster = new THREE.BoxGeometry(0.16, 0.1, 0.04)
  for (const x of [-0.2, 0.2]) g.add(mesh(thruster, m.glow, { pos: [x, 0.5, 0.63] }))
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.035, 0.03), m.glow, { pos: [0, 0.48, -0.64] }))
  return g
}

// Fighter: a heavy gunship — hex-section fuselage, two big engine pods,
// short swept wings with wingtip cannons (where the twin-stream gun fires).
export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  const fuselage = extrudedHull(
    [[-0.3, -0.12], [0.3, -0.12], [0.36, 0.05], [0.18, 0.22], [-0.18, 0.22], [-0.36, 0.05]],
    1.7,
    0.05,
  )
  g.add(mesh(fuselage, m.hull))
  g.add(mesh(new THREE.ConeGeometry(0.33, 0.7, 4), m.trim, { pos: [0, 0.02, -1.2], rot: [-Math.PI / 2, Math.PI / 4, 0], scale: [1, 1, 0.55] }))
  g.add(mesh(new THREE.SphereGeometry(0.17, 10, 8), m.glass, { pos: [0, 0.2, -0.45], scale: [1, 0.7, 1.9] }))
  // Engine pods with glowing exhausts.
  const pod = new THREE.CylinderGeometry(0.19, 0.22, 1.1, 8)
  const exhaust = new THREE.CylinderGeometry(0.15, 0.15, 0.04, 8)
  for (const x of [-0.6, 0.6]) {
    g.add(mesh(pod, m.dark, { pos: [x, 0, 0.25], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(exhaust, m.glow, { pos: [x, 0, 0.82], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 8), m.hot, { pos: [x, 0, 0.84], rot: [Math.PI / 2, 0, 0] }))
  }
  // Swept wings (footprint drawn with +y = forward).
  const wing = extrudedPlate(
    [[-1.15, -0.5], [-1.15, -0.25], [-0.3, 0.2], [0.3, 0.2], [1.15, -0.25], [1.15, -0.5], [0.3, -0.42], [-0.3, -0.42]],
    0.06,
  )
  g.add(mesh(wing, m.hull, { pos: [0, -0.02, 0.3] }))
  // Wingtip cannons + glow strips.
  const cannon = new THREE.CylinderGeometry(0.04, 0.04, 0.75, 6)
  for (const x of [-1.15, 1.15]) {
    g.add(mesh(cannon, m.dark, { pos: [x, 0, -0.05], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.BoxGeometry(0.03, 0.03, 0.22), m.glow, { pos: [x, 0.05, 0.38] }))
  }
  // Dorsal fin.
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.38, 0.5), m.hull, { pos: [0, 0.33, 0.6], rot: [0.45, 0, 0] }))
  g.position.y = 1 // same as visuals.js's createPlayerShipMesh
  return g
}

// Tower: an armored hex bunker column with a rotating heavy-cannon turret.
export function tower(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(new THREE.CylinderGeometry(1.7, 1.9, 0.6, 6), m.dark, { pos: [0, 0.3, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(1.05, 1.45, 3.6, 6), m.hull, { pos: [0, 2.4, 0] }))
  // Corner armor ribs.
  const rib = new THREE.BoxGeometry(0.22, 3.2, 0.22)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    const r = 1.28
    g.add(mesh(rib, m.dark, { pos: [Math.sin(a) * r, 2.2, Math.cos(a) * r], rot: [Math.cos(a) * 0.1, 0, -Math.sin(a) * 0.1] }))
  }
  const ring = new THREE.TorusGeometry(1.16, 0.07, 6, 24)
  g.add(mesh(ring, m.glow, { pos: [0, 3.7, 0], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(ring, m.glow, { pos: [0, 1.5, 0], rot: [Math.PI / 2, 0, 0], scale: [1.2, 1.2, 1] }))
  // Turret head.
  const head = new THREE.Group()
  head.position.y = 4.65
  head.add(mesh(new THREE.CylinderGeometry(0.95, 1.1, 0.9, 6), m.hull))
  head.add(mesh(new THREE.BoxGeometry(0.9, 0.5, 0.9), m.dark, { pos: [0, 0.55, 0.1] }))
  head.add(mesh(new THREE.CylinderGeometry(0.14, 0.2, 2.0, 8), m.dark, { pos: [0, 0.1, -1.4], rot: [Math.PI / 2, 0, 0] }))
  head.add(mesh(new THREE.TorusGeometry(0.2, 0.06, 6, 12), m.glow, { pos: [0, 0.1, -2.4] }))
  head.add(mesh(new THREE.BoxGeometry(0.5, 0.1, 0.04), m.glow, { pos: [0, 0.55, -0.37] }))
  head.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 4), m.dark, { pos: [0.35, 1.3, 0.3] }))
  head.add(mesh(new THREE.SphereGeometry(0.07, 6, 4), m.glow, { pos: [0.35, 1.87, 0.3] }))
  g.add(head)
  return g
}

// Base: a stepped hex fortress with buttresses, lit hangar doors and a beacon.
export function base(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(new THREE.CylinderGeometry(3.6, 3.9, 0.8, 6), m.dark, { pos: [0, 0.4, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(2.9, 3.3, 1.4, 6), m.hull, { pos: [0, 1.5, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(1.4, 2.0, 2.6, 6), m.hull, { pos: [0, 3.5, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(1.6, 1.4, 0.4, 6), m.dark, { pos: [0, 5.0, 0] }))
  g.add(mesh(new THREE.TorusGeometry(1.55, 0.08, 6, 24), m.glow, { pos: [0, 4.75, 0], rot: [Math.PI / 2, 0, 0] }))
  // Hangar doors on each face of the lower tier, buttresses on each corner.
  for (let i = 0; i < 6; i++) {
    const face = (i / 6) * Math.PI * 2 + Math.PI / 6
    g.add(mesh(new THREE.BoxGeometry(1.3, 0.6, 0.05), m.glow, { pos: [Math.sin(face) * 2.72, 1.35, Math.cos(face) * 2.72], rot: [0, face, 0] }))
    const corner = (i / 6) * Math.PI * 2
    const b = mesh(new THREE.BoxGeometry(0.55, 2.4, 1.1), m.dark, { pos: [Math.sin(corner) * 2.4, 2.4, Math.cos(corner) * 2.4] })
    b.rotation.order = 'YXZ'
    b.rotation.set(-0.35, corner, 0)
    g.add(b)
  }
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.12, 2.0, 6), m.dark, { pos: [0, 6.1, 0] }))
  g.add(mesh(new THREE.SphereGeometry(0.2, 8, 6), m.glow, { pos: [0, 7.15, 0] }))
  return g
}
