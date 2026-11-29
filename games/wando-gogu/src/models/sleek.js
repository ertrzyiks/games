import * as THREE from 'three'
import { materials, mesh, extrudedPlate, lathe } from './common.js'

// Prototype family B — "Aero Sleek": smooth bodies of revolution and swept
// surfaces, pale ceramic trim with team-colored panels and glowing strips.
// Clean "hi-tech utopia" look; smooth shading instead of facets.

export const id = 'sleek'
export const name = 'Aero Sleek'
export const blurb = 'Smooth swept shapes — ceramic trim, delta wings, floating rings.'
// Shown on the start-of-match ship picker (shipPicker.js) — describes this
// family's fighter specifically.
export const shipBlurb = 'Delta-wing interceptor — smooth ceramic fuselage, twin canted tails.'

// A lathe profile drawn around Y with +y = nose, turned so the nose points
// forward (-Z).
function noseForward(geometry) {
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

// Mob: a hover speeder — capsule body, side pods, twin fins, underglow.
export function creep(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(new THREE.CapsuleGeometry(0.26, 0.7, 4, 12), m.hullSmooth, { pos: [0, 0.52, 0], rot: [Math.PI / 2, 0, 0], scale: [1.35, 1, 0.72] }))
  g.add(mesh(new THREE.SphereGeometry(0.19, 14, 10), m.glass, { pos: [0, 0.68, -0.12], scale: [1, 0.6, 1.7] }))
  const sidePod = new THREE.CapsuleGeometry(0.09, 0.55, 4, 8)
  for (const x of [-0.43, 0.43]) {
    g.add(mesh(sidePod, m.trimSmooth, { pos: [x, 0.42, 0.08], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.03, 10), m.glow, { pos: [x, 0.42, 0.45], rot: [Math.PI / 2, 0, 0] }))
    g.add(mesh(new THREE.BoxGeometry(0.025, 0.2, 0.22), m.hullSmooth, { pos: [x * 0.62, 0.62, 0.38], rot: [0.7, 0, x > 0 ? -0.5 : 0.5] }))
  }
  g.add(mesh(new THREE.BoxGeometry(0.42, 0.02, 0.85), m.glow, { pos: [0, 0.3, 0] })) // underglow
  g.add(mesh(new THREE.TorusGeometry(0.1, 0.03, 6, 16), m.glow, { pos: [0, 0.52, 0.63] }))
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 12), m.hot, { pos: [0, 0.52, 0.63], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.BoxGeometry(0.62, 0.025, 0.04), m.glow, { pos: [0, 0.58, -0.5] }))
  return g
}

// Fighter: a delta-wing interceptor with twin canted tails.
export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  const fuselage = noseForward(
    lathe([[0, -1.0], [0.17, -1.0], [0.25, -0.6], [0.27, 0], [0.2, 0.6], [0.08, 1.1], [0, 1.25]], 16),
  )
  g.add(mesh(fuselage, m.trimSmooth))
  g.add(mesh(new THREE.SphereGeometry(0.15, 14, 10), m.glass, { pos: [0, 0.19, -0.35], scale: [1, 0.7, 2.4] }))
  // Delta wing (footprint with +y = forward) + a team-colored inner panel.
  const delta = extrudedPlate(
    [[-1.2, -0.55], [-0.22, 0.5], [0.22, 0.5], [1.2, -0.55], [0.95, -0.72], [-0.95, -0.72]],
    0.05,
    0.02,
  )
  g.add(mesh(delta, m.hullSmooth, { pos: [0, -0.04, 0.35] }))
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.03, 0.03, 0.32), m.glow, { pos: [x * 1.12, -0.02, 0.62] }))
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.48, 0.42), m.hullSmooth, { pos: [x * 0.3, 0.3, 0.72], rot: [0.4, 0, x * -0.3] }))
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 8), m.trimSmooth, { pos: [x * 0.55, -0.06, -0.15], rot: [Math.PI / 2, 0, 0] }))
  }
  g.add(mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 16), m.glow, { pos: [0, 0, 1.02], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 12), m.hot, { pos: [0, 0, 1.05], rot: [Math.PI / 2, 0, 0] }))
  g.position.y = 1
  return g
}

// Tower: a slender spire with floating rings and a glowing emitter orb.
export function tower(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(lathe([[0, 0], [1.6, 0], [1.6, 0.25], [1.15, 0.5], [0.75, 1.2], [0.5, 3.8], [0.7, 4.3], [0, 4.4]], 24), m.trimSmooth))
  g.add(mesh(lathe([[0.79, 0.9], [0.62, 2.6], [0.54, 3.6], [0, 3.6]], 24), m.hullSmooth))
  g.add(mesh(new THREE.TorusGeometry(1.05, 0.06, 8, 40), m.glow, { pos: [0, 2.6, 0], rot: [Math.PI / 2 + 0.15, 0, 0] }))
  g.add(mesh(new THREE.TorusGeometry(1.3, 0.045, 8, 40), m.trimSmooth, { pos: [0, 3.3, 0], rot: [Math.PI / 2 - 0.2, 0.1, 0] }))
  g.add(mesh(new THREE.TorusGeometry(1.6, 0.06, 8, 40), m.glow, { pos: [0, 0.3, 0], rot: [Math.PI / 2, 0, 0] }))
  // Emitter orb held by three prongs.
  g.add(mesh(new THREE.SphereGeometry(0.5, 20, 14), m.glow, { pos: [0, 5.0, 0] }))
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    g.add(mesh(new THREE.BoxGeometry(0.08, 0.9, 0.16), m.trimSmooth, { pos: [Math.sin(a) * 0.55, 4.85, Math.cos(a) * 0.55], rot: [Math.cos(a) * 0.3, 0, -Math.sin(a) * 0.3] }))
  }
  return g
}

// Base: a domed arcology under three sweeping arches, with a lit spire.
export function base(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(lathe([[0, 0], [3.8, 0], [3.8, 0.4], [3.3, 0.8], [0, 0.8]], 32), m.trimSmooth))
  g.add(mesh(new THREE.SphereGeometry(2.8, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.hullSmooth, { pos: [0, 0.8, 0], scale: [1, 0.9, 1] }))
  g.add(mesh(new THREE.TorusGeometry(2.82, 0.08, 8, 48), m.glow, { pos: [0, 0.92, 0], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.TorusGeometry(1.6, 0.05, 8, 40), m.glow, { pos: [0, 2.95, 0], rot: [Math.PI / 2, 0, 0] }))
  // Three arches (half tori) over the dome.
  const arch = new THREE.TorusGeometry(3.15, 0.13, 8, 32, Math.PI)
  for (let i = 0; i < 3; i++) g.add(mesh(arch, m.trimSmooth, { pos: [0, 0.8, 0], rot: [0, (i / 3) * Math.PI, 0] }))
  g.add(mesh(new THREE.ConeGeometry(0.28, 1.6, 16), m.trimSmooth, { pos: [0, 4.6, 0] }))
  g.add(mesh(new THREE.SphereGeometry(0.22, 12, 8), m.glow, { pos: [0, 5.5, 0] }))
  // Entrance arch at the front.
  g.add(mesh(new THREE.BoxGeometry(1.3, 0.9, 0.06), m.glow, { pos: [0, 1.3, -2.68] }))
  return g
}
