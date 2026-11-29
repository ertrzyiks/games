import * as THREE from 'three'
import { HERO_ROLES, TEAM_COLOR, BASE_Z, otherTeam } from './config.js'
import { bakeUnit } from './models/common.js'
import * as armor from './models/armor.js'
import * as sleek from './models/sleek.js'
import * as drone from './models/drone.js'

// Procedural primitive meshes only — no textures/models, per
// .scratch/wando-gogu-arts/issues/07-visual-style.md. Each hero role gets a
// distinct simple shape/size so silhouettes read even without detail.
export function createHeroMesh(role, team) {
  const color = TEAM_COLOR[team]
  const material = new THREE.MeshStandardMaterial({ color })
  let geometry

  switch (role) {
    case HERO_ROLES.VANGUARD:
      geometry = new THREE.BoxGeometry(1.4, 1.8, 1.4)
      break
    case HERO_ROLES.MYSTIC:
      geometry = new THREE.SphereGeometry(0.9, 12, 10)
      break
    case HERO_ROLES.MARKSMAN:
      geometry = new THREE.CylinderGeometry(0.4, 0.6, 2.2, 8)
      break
    case HERO_ROLES.SKIRMISHER:
      geometry = new THREE.ConeGeometry(0.8, 1.8, 6)
      break
    case HERO_ROLES.SENTINEL:
    default:
      geometry = new THREE.BoxGeometry(2, 2, 2)
      break
  }

  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.y = role === HERO_ROLES.MYSTIC ? 2.2 : 1 // Mystic hovers higher — flavor only.
  return mesh
}

// Unit meshes come from the active model theme (src/models/*). Each family
// builds a detailed Group; bakeUnit turns it into a game-ready unit mesh —
// see src/models/common.js for the details (own root hull material for hit
// flashes, merged shared parts, origin heights matching the old primitive
// meshes so health bars/aim lines/targeting stay put). Swap THEME to any
// family (armor, sleek, drone) to restyle every unit at once.
const THEME = armor

// The player picks her ship from these at the start of a match (see
// shipPicker.js). The enemy ace always flies the FIRST one — which is also
// what createPlayerShipMesh builds by default.
export const SHIP_CHOICES = [armor, sleek, drone]

// Origin heights of the original primitive meshes (their centers) — the
// game positions health bars etc. relative to these.
const LIFT = { creep: 0.45, fighter: 1, tower: 3, base: 2.5 }

function themed(type, team, family = THEME) {
  return bakeUnit(`${family.id}:${type}`, family[type], team, LIFT[type])
}

// Wando's ship and the enemy ace — built along local -Z (the shared forward
// convention, see Hero.getForwardVector/mesh.lookAt). `family` is one of
// SHIP_CHOICES; Hero.js calls this without one, which gives SHIP_CHOICES[0]
// (main.js swaps the player's mesh after she picks).
export function createPlayerShipMesh(team, family = SHIP_CHOICES[0]) {
  return themed('fighter', team, family)
}

export function createCreepMesh(team) {
  return themed('creep', team)
}

// Static structures never turn, so point them at the opposing base once —
// models are built facing -Z, which only suits the ally side (ally base is
// at +Z); without this, enemy towers aim their cannons away from the
// player's base.
function faceEnemyBase(mesh, team) {
  const towardEnemy = Math.sign(BASE_Z[otherTeam(team)] - BASE_Z[team])
  mesh.rotation.y = Math.atan2(0, -towardEnemy)
  return mesh
}

export function createTowerMesh(team) {
  return faceEnemyBase(themed('tower', team), team)
}

export function createBaseMesh(team) {
  return faceEnemyBase(themed('base', team), team)
}

const RUBBLE_COLORS = [0x6b5d52, 0x554940, 0x7a6a5c, 0x4a4039]

// A destroyed tower's replacement visual — a scattered pile of chunks
// instead of a clean geometric shape, so "destroyed" reads unmistakably
// different from "damaged." Built fresh per call (towers are few — at most
// 4 in a match — so this doesn't need the shared-geometry treatment the
// much-more-numerous projectiles and health bars get).
export function createRubbleMesh() {
  const group = new THREE.Group()
  for (let i = 0; i < 5; i++) {
    const size = 0.5 + Math.random() * 0.7
    const geometry = new THREE.BoxGeometry(size, size * 0.6, size)
    const material = new THREE.MeshStandardMaterial({
      color: RUBBLE_COLORS[i % RUBBLE_COLORS.length],
    })
    const chunk = new THREE.Mesh(geometry, material)
    chunk.position.set((Math.random() - 0.5) * 2.2, size * 0.3, (Math.random() - 0.5) * 2.2)
    chunk.rotation.y = Math.random() * Math.PI
    group.add(chunk)
  }
  return group
}

// `arenaWidth` = the playfield's full width (2 x ARENA_HALF_WIDTH). Generous
// margin beyond Hero.flyForward's movement clamp (±ARENA_HALF_WIDTH,
// ±laneHalf*1.1) so the camera — offset slightly ahead of the player's
// hero — never pokes past the ground's edge into empty background.
export function createGround(laneLength, arenaWidth) {
  const geometry = new THREE.PlaneGeometry(arenaWidth * 1.6, laneLength * 1.8)
  const material = new THREE.MeshStandardMaterial({ color: 0x3f6b3a })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.rotation.x = -Math.PI / 2
  return mesh
}

// A canvas-drawn pointy-top hex-grid of lines, tiled across the dome's UVs
// (see createShopZoneDome) via RepeatWrapping — cheaper and simpler than
// actually building a geodesic (icosahedron-dual) mesh of discrete hex
// panels, and reads the same from the distance this is ever seen at.
function createHexGridTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.lineWidth = 2
  const r = 24 // hex circumradius
  const hexPath = (cx, cy) => {
    ctx.beginPath()
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 3) * i + Math.PI / 6 // pointy-top
      const x = cx + r * Math.cos(angle)
      const y = cy + r * Math.sin(angle)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.stroke()
  }
  // One full tile is 2 columns x 2 rows of this offset hex grid — drawing
  // a couple of extra rings around it means a hex that's cut off at one
  // tile edge still has its other half drawn from the next copy over, so
  // the repeat looks continuous instead of seamed.
  const colStep = r * 1.5
  const rowStep = r * Math.sqrt(3)
  for (let row = -1; row <= 3; row++) {
    for (let col = -1; col <= 3; col++) {
      hexPath(col * colStep, row * rowStep + (col % 2 !== 0 ? rowStep / 2 : 0))
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(10, 4)
  return texture
}

// Marks the shop's availability radius (config.js's SHOP_RADIUS, around a
// team's own base — see World.isNearAllyBase) as a semi-transparent,
// hex-patterned dome, so the player can see at a glance where to fly
// instead of having to remember or guess the zone. thetaLength=PI/2 takes
// just the sphere's upper half, so its flat circular rim sits at y=0 when
// the mesh is positioned at the base.
export function createShopZoneDome(radius) {
  const geometry = new THREE.SphereGeometry(radius, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  const material = new THREE.MeshBasicMaterial({
    map: createHexGridTexture(),
    color: 0x5ad1ff,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    depthWrite: false, // a solid dome would otherwise occlude whatever's inside it, not just tint it
  })
  return new THREE.Mesh(geometry, material)
}

// Dirt paths marking the lanes on the grass: one strip per lane (LANE_X)
// running between the two branch points, plus a crossroad in front of each
// base where the side lanes branch off / rejoin (see
// Creep.getAdvanceTarget), and the short stretch from each base to it.
// Purely visual; drawn just above the ground (with polygonOffset) to avoid
// z-fighting.
export function createLanePaths(laneXs, laneLength, laneWidth, branchDist) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x6b6046,
    roughness: 1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const group = new THREE.Group()
  const half = laneLength / 2
  const strip = (x, z, w, d) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material)
    m.rotation.x = -Math.PI / 2
    m.position.set(x, 0.02, z)
    group.add(m)
  }
  const branchZ = half - branchDist
  for (const x of laneXs) strip(x, 0, laneWidth, branchZ * 2 + laneWidth)
  const spanX = Math.max(...laneXs) - Math.min(...laneXs) + laneWidth
  const midX = (Math.max(...laneXs) + Math.min(...laneXs)) / 2
  for (const side of [-1, 1]) {
    strip(midX, side * branchZ, spanX, laneWidth) // crossroad
    strip(0, side * (branchZ + branchDist / 2), laneWidth, branchDist) // base -> crossroad
  }
  return group
}
