import * as THREE from 'three'
import { materials, mesh, beam } from './common.js'

// Prototype family C — "Swarm Drone": insectoid/robotic. Rounded pods on
// dark spindly frames, ducted rotors, ring wings, tripod legs — and a single
// glowing "eye" on every unit, which reads instantly as "machine that's
// looking at you". Low-segment geometry keeps it faceted.

export const id = 'drone'
export const name = 'Swarm Drone'
export const blurb = 'Insectoid machines — ducted rotors, ring wings, tripods, one glowing eye.'
// Shown on the start-of-match ship picker (shipPicker.js) — describes this
// family's fighter specifically.
export const shipBlurb = 'Ring-wing drone — a pod inside a hoop wing, forward mandible guns.'

// Mob: a quad-rotor drone with a sensor eye and landing struts.
export function creep(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(new THREE.SphereGeometry(0.32, 10, 8), m.hull, { pos: [0, 0.58, 0], scale: [1, 0.7, 1.3] }))
  g.add(mesh(new THREE.SphereGeometry(0.2, 8, 6), m.dark, { pos: [0, 0.48, 0.18], scale: [1.2, 0.7, 1.2] }))
  g.add(mesh(new THREE.SphereGeometry(0.1, 10, 8), m.glow, { pos: [0, 0.6, -0.38] }))
  g.add(mesh(new THREE.TorusGeometry(0.12, 0.025, 6, 12), m.dark, { pos: [0, 0.6, -0.36] }))
  // X-frame arms with ducted rotors at the ends.
  const arm = new THREE.BoxGeometry(1.15, 0.05, 0.08)
  for (const a of [Math.PI / 4, -Math.PI / 4]) g.add(mesh(arm, m.dark, { pos: [0, 0.6, 0], rot: [0, a, 0] }))
  const duct = new THREE.TorusGeometry(0.19, 0.04, 6, 16)
  const rotor = new THREE.CylinderGeometry(0.16, 0.16, 0.012, 12)
  const hub = new THREE.CylinderGeometry(0.04, 0.04, 0.06, 6)
  const strut = new THREE.CylinderGeometry(0.018, 0.018, 0.42, 4)
  for (const x of [-0.4, 0.4]) {
    for (const z of [-0.4, 0.4]) {
      g.add(mesh(duct, m.hull, { pos: [x, 0.64, z], rot: [Math.PI / 2, 0, 0] }))
      g.add(mesh(rotor, m.dark, { pos: [x, 0.64, z] }))
      g.add(mesh(hub, m.glow, { pos: [x, 0.66, z] }))
      g.add(mesh(strut, m.dark, { pos: [x * 1.1, 0.4, z * 1.1], rot: [z * 0.4, 0, -x * 0.4] }))
    }
  }
  return g
}

// Fighter: a ring-wing drone — a pod inside a circular wing, with forward
// mandible guns and a glowing core at the back.
export function fighter(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(new THREE.SphereGeometry(0.34, 12, 10), m.hull, { scale: [0.95, 0.8, 2.3] }))
  g.add(mesh(new THREE.SphereGeometry(0.13, 10, 8), m.glow, { pos: [0, 0.05, -0.74] }))
  g.add(mesh(new THREE.SphereGeometry(0.16, 10, 8), m.hot, { pos: [0, 0, 0.74] }))
  // Ring wing (in the XY plane, so it's a hoop seen head-on) + 4 struts.
  g.add(mesh(new THREE.TorusGeometry(0.95, 0.07, 8, 36), m.trim, { pos: [0, 0, 0.3], scale: [1.15, 1, 1] }))
  g.add(mesh(new THREE.TorusGeometry(0.95, 0.025, 6, 36), m.glow, { pos: [0, 0, 0.42], scale: [1.15, 1, 1] }))
  const strutGeo = new THREE.BoxGeometry(0.9, 0.06, 0.18)
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * Math.PI * 2
    g.add(mesh(strutGeo, m.dark, { pos: [Math.cos(a) * 0.62, Math.sin(a) * 0.55, 0.3], rot: [0, 0, a] }))
  }
  // Mandibles: forward-curving gun prongs with glowing tips — also where
  // the twin-stream gun fires from.
  for (const x of [-1, 1]) {
    g.add(mesh(new THREE.ConeGeometry(0.07, 0.9, 6), m.dark, { pos: [x * 0.24, -0.08, -0.85], rot: [-Math.PI / 2, 0, x * 0.25] }))
    g.add(mesh(new THREE.SphereGeometry(0.045, 6, 4), m.glow, { pos: [x * 0.13, -0.08, -1.28] }))
    // Side wingtip pods on the ring.
    g.add(mesh(new THREE.CapsuleGeometry(0.06, 0.3, 3, 6), m.dark, { pos: [x * 1.1, 0, 0.3], rot: [Math.PI / 2, 0, 0] }))
  }
  g.position.y = 1
  return g
}

// Tower: a tripod sentinel — three splayed legs carrying an armored head
// with one big eye and a cannon slung underneath.
export function tower(team) {
  const m = materials(team)
  const g = new THREE.Group()
  // Hub (0, 4, 0) -> knee (1.45 out, 2.5 up) -> foot (1.72 out, ground).
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 3
    const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a))
    const knee = dir.clone().multiplyScalar(1.45).setY(2.5)
    const foot = dir.clone().multiplyScalar(1.72).setY(0.1)
    g.add(beam([dir.x * 0.3, 3.95, dir.z * 0.3], knee.toArray(), 0.13, 0.2, m.hull))
    g.add(beam(knee.toArray(), foot.toArray(), 0.2, 0.1, m.dark))
    g.add(mesh(new THREE.SphereGeometry(0.24, 8, 6), m.dark, { pos: [knee.x, knee.y, knee.z] }))
    g.add(mesh(new THREE.SphereGeometry(0.08, 6, 4), m.glow, { pos: [knee.x * 1.12, knee.y + 0.1, knee.z * 1.12] }))
    g.add(mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.14, 8), m.dark, { pos: [dir.x * 1.72, 0.07, dir.z * 1.72] }))
  }
  g.add(mesh(new THREE.TorusGeometry(0.62, 0.14, 6, 16), m.dark, { pos: [0, 3.95, 0], rot: [Math.PI / 2, 0, 0] }))
  g.add(mesh(new THREE.SphereGeometry(0.85, 12, 10), m.hull, { pos: [0, 4.55, 0], scale: [1, 0.82, 1.1] }))
  g.add(mesh(new THREE.SphereGeometry(0.3, 12, 10), m.glow, { pos: [0, 4.65, -0.84] }))
  g.add(mesh(new THREE.TorusGeometry(0.34, 0.06, 6, 16), m.dark, { pos: [0, 4.65, -0.86] }))
  g.add(mesh(new THREE.CylinderGeometry(0.1, 0.15, 1.5, 8), m.dark, { pos: [0, 4.05, -0.95], rot: [Math.PI / 2, 0, 0] }))
  for (const x of [-0.35, 0.35]) {
    g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 4), m.dark, { pos: [x, 5.45, 0.25], rot: [-0.3, 0, -x] }))
    g.add(mesh(new THREE.SphereGeometry(0.05, 6, 4), m.glow, { pos: [x * 1.42, 5.86, 0.38] }))
  }
  return g
}

// Base: a hive spire — stacked rings around a glowing core column, braced by
// six arched legs, with a watching eye on top.
export function base(team) {
  const m = materials(team)
  const g = new THREE.Group()
  g.add(mesh(new THREE.CylinderGeometry(0.75, 0.9, 4.4, 10), m.glow, { pos: [0, 2.2, 0] }))
  const tiers = [
    [2.8, 0.55, 0.55],
    [2.2, 0.5, 1.5],
    [1.6, 0.45, 2.4],
    [1.05, 0.38, 3.2],
  ]
  for (const [R, r, y] of tiers) {
    g.add(mesh(new THREE.TorusGeometry(R, r, 6, 14), m.hull, { pos: [0, y, 0], rot: [Math.PI / 2, 0, 0] }))
  }
  // Glow nodes around the bottom tier.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2
    g.add(mesh(new THREE.SphereGeometry(0.16, 6, 4), m.glow, { pos: [Math.sin(a) * 2.8, 1.05, Math.cos(a) * 2.8] }))
  }
  // Arched legs: an outer brace leaning in toward the core.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6
    const s = Math.sin(a)
    const c = Math.cos(a)
    g.add(beam([s * 3.5, 0, c * 3.5], [s * 2.0, 2.3, c * 2.0], 0.24, 0.12, m.dark, 5))
  }
  g.add(mesh(new THREE.SphereGeometry(0.75, 12, 10), m.hull, { pos: [0, 4.15, 0] }))
  g.add(mesh(new THREE.SphereGeometry(0.28, 10, 8), m.glow, { pos: [0, 4.2, -0.62] }))
  g.add(mesh(new THREE.TorusGeometry(0.75, 0.06, 6, 24), m.dark, { pos: [0, 4.15, 0], rot: [Math.PI / 2, 0, 0] }))
  return g
}
