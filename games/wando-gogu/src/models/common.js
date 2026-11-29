import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { TEAM, TEAM_COLOR } from '../config.js'

// Shared building blocks for the prototype vehicle/structure models shown in
// gallery.html. Texture-free on purpose: the "fancier" look comes from
// metal/roughness PBR materials, flat-shaded facets, a dark secondary
// material for panel contrast, and emissive team-colored accents that read
// as glowing lights even without a bloom pass.
//
// Conventions (same as the game's current meshes in visuals.js):
//  - forward = local -Z (ai.js turns units with rotation.y = atan2(dx, -dz))
//  - the returned Group's origin sits on the ground (y = 0); parts are
//    lifted inside the group, so placing a unit is just position.set(x, 0, z)
//    for ground units (fighters get their own altitude in-game).

// Lighter, saturated versions of TEAM_COLOR for glowing bits — the base team
// colors are fairly dark and look muddy as emissive.
const TEAM_GLOW = {
  [TEAM.ALLY]: 0x59b8ff,
  [TEAM.ENEMY]: 0xff5a44,
}

// Materials are cached per (team, kind) so every unit of a team shares them —
// matters for mobs, which come in waves of 10+.
const cache = new Map()
function cached(key, make) {
  if (!cache.has(key)) cache.set(key, make())
  return cache.get(key)
}

export function materials(team) {
  return {
    // Team-colored armor plating.
    hull: cached(`hull:${team}`, () =>
      new THREE.MeshStandardMaterial({ color: TEAM_COLOR[team], metalness: 0.3, roughness: 0.45, flatShading: true }),
    ),
    // Same, but smooth-shaded — for the curved "aero" family.
    hullSmooth: cached(`hullSmooth:${team}`, () =>
      new THREE.MeshStandardMaterial({ color: TEAM_COLOR[team], metalness: 0.25, roughness: 0.35 }),
    ),
    // Dark gunmetal for frames, joints, undersides.
    dark: cached('dark', () =>
      new THREE.MeshStandardMaterial({ color: 0x2a303b, metalness: 0.45, roughness: 0.5, flatShading: true }),
    ),
    // Pale ceramic/white trim.
    trim: cached('trim', () =>
      new THREE.MeshStandardMaterial({ color: 0xd9e0e8, metalness: 0.2, roughness: 0.35, flatShading: true }),
    ),
    trimSmooth: cached('trimSmooth', () =>
      new THREE.MeshStandardMaterial({ color: 0xe6ebf0, metalness: 0.15, roughness: 0.25 }),
    ),
    // Tinted glass canopies.
    glass: cached('glass', () =>
      new THREE.MeshStandardMaterial({ color: 0x16283a, metalness: 0.6, roughness: 0.12 }),
    ),
    // Self-lit team-colored lights/thrusters.
    glow: cached(`glow:${team}`, () =>
      new THREE.MeshStandardMaterial({
        color: TEAM_GLOW[team],
        emissive: TEAM_GLOW[team],
        emissiveIntensity: 1.6,
        roughness: 0.6,
      }),
    ),
    // Neutral hot-white engine cores.
    hot: cached('hot', () =>
      new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffe2a8, emissiveIntensity: 1.8 }),
    ),
  }
}

export function mesh(geometry, material, { pos, rot, scale } = {}) {
  const m = new THREE.Mesh(geometry, material)
  if (pos) m.position.set(...pos)
  if (rot) m.rotation.set(...rot)
  if (scale) m.scale.set(...scale)
  return m
}

// A cylinder spanning exactly from point `from` to point `to` ([x, y, z]),
// e.g. a leg segment or strut. rTo/rFrom are the radii at each end.
const UP = new THREE.Vector3(0, 1, 0)
export function beam(from, to, rFrom, rTo, material, radialSegments = 6) {
  const a = new THREE.Vector3(...from)
  const b = new THREE.Vector3(...to)
  const dir = b.clone().sub(a)
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTo, rFrom, dir.length(), radialSegments), material)
  m.position.copy(a).add(b).multiplyScalar(0.5)
  m.quaternion.setFromUnitVectors(UP, dir.normalize())
  return m
}

// A beveled slab extruded along Z from a 2D outline in the XY plane, then
// centered — the workhorse for angular armored hulls.
export function extrudedHull(points, depth, bevel = 0.06) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  })
  geometry.center()
  return geometry
}

// Same, but the outline is drawn in the XZ plane (a top-down footprint) and
// extruded upward — for wings and flat plates.
export function extrudedPlate(points, thickness, bevel = 0.03) {
  const geometry = extrudedHull(points, thickness, bevel)
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

// Body of revolution around Y from a [radius, y] profile.
export function lathe(profile, segments = 16) {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  )
}

export function triangleCount(object) {
  let tris = 0
  object.traverse((o) => {
    if (!o.isMesh) return
    const g = o.geometry
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3
  })
  return Math.round(tris)
}

// --- in-game unit meshes ------------------------------------------------------
//
// Turns a family's builder (a Group of many small parts) into what the game
// needs for a unit's `mesh`:
//  - a ROOT THREE.Mesh — the unit's team-colored hull — with its OWN
//    geometry and material instance. The game treats unit.mesh as a single
//    Mesh: effects.js flashes `mesh.material.emissive` on hits (a shared
//    material would flash every unit of the team), and World.js disposes
//    `mesh.geometry`/`mesh.material` when a mob is removed.
//  - every other part merged into ONE child mesh per material, with the
//    merged geometry + material shared by all units of that team/type —
//    a mob is ~5 draw calls instead of ~25 separate parts.
//  - the root sits `lift` above the model's ground origin, matching the old
//    primitive meshes' origin heights, so everything positioned relative to
//    mesh.position (health bars, aim lines, projectile targets, rubble) is
//    unchanged.
const KEEP_ATTRIBUTES = ['position', 'normal', 'uv']
const bakedCache = new Map()

function bake(build, team, lift) {
  const group = build(team)
  group.updateMatrixWorld(true)
  const { hull, hullSmooth } = materials(team)
  const buckets = new Map()
  group.traverse((o) => {
    if (!o.isMesh) return
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()
    g.clearGroups()
    for (const name of Object.keys(g.attributes)) if (!KEEP_ATTRIBUTES.includes(name)) g.deleteAttribute(name)
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2))
    g.applyMatrix4(o.matrixWorld)
    g.translate(0, -lift, 0)
    if (!buckets.has(o.material)) buckets.set(o.material, [])
    buckets.get(o.material).push(g)
  })
  let root = null
  const parts = []
  for (const [material, geometries] of buckets) {
    const geometry = mergeGeometries(geometries)
    for (const g of geometries) g.dispose()
    if (!root && (material === hull || material === hullSmooth)) root = { material, geometry }
    else parts.push({ material, geometry })
  }
  return { root, parts }
}

export function bakeUnit(cacheKey, build, team, lift) {
  const key = `${cacheKey}:${team}`
  if (!bakedCache.has(key)) bakedCache.set(key, bake(build, team, lift))
  const { root, parts } = bakedCache.get(key)
  const mesh = new THREE.Mesh(root.geometry.clone(), root.material.clone())
  for (const p of parts) mesh.add(new THREE.Mesh(p.geometry, p.material))
  mesh.position.y = lift
  return mesh
}
