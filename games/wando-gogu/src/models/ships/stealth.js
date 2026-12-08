import * as THREE from 'three'
import { materials, mesh, extrudedPlate } from '../common.js'

// Hero ship — "Shard Stealth": a low, faceted arrowhead in mostly dark
// radar-absorbent plating — the only ship that is dark first and
// team-coloured second. Thin glowing edge lines trace the leading edges, a
// pyramid spine runs down the middle and the engines hide behind slits.

export const id = 'stealth'
export const name = 'Shard Stealth'
export const archetype = 'stealth / phase'
export const shipBlurb = 'Stealth shard — faceted dark arrowhead, glowing edge lines, slit exhausts, inward V-tails.'

export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Arrowhead planform (footprint with +y = forward), notched trailing edge.
  const hullPlate = extrudedPlate(
    [
      [0, 1.2], [1.1, -0.55], [0.55, -0.45], [0.3, -0.8], [0, -0.55],
      [-0.3, -0.8], [-0.55, -0.45], [-1.1, -0.55],
    ],
    0.07,
    0.03,
  )
  g.add(mesh(hullPlate, m.dark))
  // (extrudedPlate re-centers its footprint: the planform spans y 1.2 → -0.8,
  // so footprint y maps to z = 0.2 - y below.)
  // Team-coloured inset panels on each wing (mirrored outlines rather than a
  // negative scale, which would flip face winding once baked).
  for (const x of [-1, 1]) {
    const panel = extrudedPlate([[x * 0.32, 0.0], [x * 0.82, -0.42], [x * 0.42, -0.36]], 0.02, 0)
    g.add(mesh(panel, m.hull, { pos: [x * 0.57, 0.08, 0.41] }))
  }
  // Faceted diamond spine (4-sided cone pointing forward, flattened).
  g.add(mesh(new THREE.ConeGeometry(0.34, 1.9, 4), m.hull, { pos: [0, 0.06, -0.05], rot: [-Math.PI / 2, 0, 0], scale: [1, 1, 0.45] }))
  g.add(mesh(new THREE.ConeGeometry(0.12, 0.5, 4), m.glass, { pos: [0, 0.15, -0.35], rot: [-Math.PI / 2, 0, 0], scale: [1, 1, 0.5] }))
  // Glowing leading-edge lines (thin beams along nose → wingtip).
  const edgeLen = Math.hypot(1.1, 1.75)
  const edgeYaw = Math.atan2(1.1, 1.75)
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.025, 0.025, edgeLen), m.glow, { pos: [x * 0.55, 0.04, -0.125], rot: [0, x * edgeYaw, 0] }))
    // Phase emitter studs along the wing.
    for (const t of [0.35, 0.6]) {
      g.add(mesh(new THREE.OctahedronGeometry(0.04, 0), m.glow, { pos: [x * (0.2 + t * 0.85), 0.06, 0.1 + t * 0.4] }))
    }
    // Inward-canted V tails.
    g.add(mesh(new THREE.BoxGeometry(0.03, 0.32, 0.36), m.dark, { pos: [x * 0.36, 0.16, 0.55], rot: [0.5, 0, x * 0.45] }))
    // Slit exhausts set into the notches.
    g.add(mesh(new THREE.BoxGeometry(0.3, 0.025, 0.03), m.glow, { pos: [x * 0.24, 0.02, 0.72] }))
  }
  g.position.y = 1
  return g
}
