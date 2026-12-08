import * as THREE from 'three'
import { BASE_Z, otherTeam } from './config.js'
import { bakeUnit } from './models/common.js'
import { HILLS, terrainHeightAt } from './terrain.js'
import * as armor from './models/armor.js'
import * as sleek from './models/sleek.js'
import * as drone from './models/drone.js'
import * as wedge from './models/wedge.js'
import * as spidr from './models/spidr.js'
import * as brute from './models/brute.js'
import * as wingmanShip from './models/ships/wingman.js'
import * as stealthShip from './models/ships/stealth.js'
import * as bomberShip from './models/ships/bomber.js'
import * as tractorShip from './models/ships/tractor.js'
import modelAssignments from './modelAssignments.json' with { type: 'json' }

// Unit meshes come from the active model theme (src/models/*). Each family
// builds a detailed Group; bakeUnit turns it into a game-ready unit mesh —
// see src/models/common.js for the details (own root hull material for hit
// flashes, merged shared parts, origin heights matching the old primitive
// meshes so health bars/aim lines/targeting stay put). Which family is
// "effective" for each unit type is data, not a hardcoded constant — see
// src/modelAssignments.json (editable via editor.html's Model profile
// screen, same idea as src/aiTrees/assignments.json for AI trees, just
// for visuals instead of behavior) and gallery.html for browsing/comparing
// every family side by side.
const FAMILIES_BY_ID = { armor, sleek, drone, wedge, spidr, brute }
function familyFor(unitType) {
  return FAMILIES_BY_ID[modelAssignments[unitType]] ?? armor
}

// Dev-only live refetch (the dev menu's "Refresh Game Data" button, via
// World.reloadModels) — modelAssignments.json's writes are deliberately
// excluded from Vite's watcher (see vite.config.js), so this tab's own
// static import of it never updates on its own. Mutates the existing
// object in place rather than reassigning — an import binding can't be
// reassigned, and every createXMesh above reads modelAssignments fresh on
// each call anyway, so this alone is enough for every *future* mesh
// (World.reloadModels also rebuilds whichever are already on screen).
export function reloadModelAssignments(fresh) {
  for (const key of Object.keys(modelAssignments)) delete modelAssignments[key]
  Object.assign(modelAssignments, fresh)
}

// The player picks her ship from these at the start of a match (see
// shipPicker.js) — her own choice always overrides modelAssignments's
// 'fighter' entry, which only governs the *default* (her ship before she
// picks, and every enemy-team hero, which never gets a choice at all).
// Wingman Hornets' carrier (specials/wingman.js), on the Hornet Carrier
// model; the picker blurb describes how it plays rather than how it looks.
const wingman = {
  id: 'wingman',
  name: 'Wingman Carrier',
  shipBlurb: 'Escort leader — flies with a wing of four hornet drones that take your orders.',
  fighter: wingmanShip.fighter,
}
// The round-3 heroes, each on one of the new hero ship models.
const siphon = {
  id: 'siphon',
  name: 'Siphon Reactor',
  shipBlurb: 'Duelist — burns its own HP to hit harder, drains enemies to refill, dumps it all in a burst.',
  fighter: stealthShip.fighter,
}
const bomber = {
  id: 'bomber',
  name: 'Strato Bomber',
  shipBlurb: 'Bomber — carpets the lane, busts towers, climbs out of reach. Its bombs never hit heroes.',
  fighter: bomberShip.fighter,
}
const arc = {
  id: 'arc',
  name: 'Arc Conductor',
  shipBlurb: 'Skirmisher — builds static flying through crowds, then chains lightning between them.',
  fighter: tractorShip.fighter,
}
export const SHIP_CHOICES = [armor, sleek, drone, wingman, siphon, bomber, arc]

// Origin heights of the original primitive meshes (their centers) — the
// game positions health bars etc. relative to these.
const LIFT = { mob: 0.45, fighter: 1, tower: 3, base: 2.5 }

function themed(type, team, family) {
  return bakeUnit(`${family.id}:${type}`, family[type], team, LIFT[type])
}

// Wando's ship and the enemy ace — built along local -Z (the shared forward
// convention, see Hero.getForwardVector/mesh.lookAt). `family` is one of
// SHIP_CHOICES; Hero.js calls this without one for every hero but the
// player's own post-pick mesh (main.js swaps that in once shipPicker.js
// resolves), which is why the default here is modelAssignments-driven
// rather than always SHIP_CHOICES[0].
export function createPlayerShipMesh(team, family = familyFor('fighter')) {
  return themed('fighter', team, family)
}

export function createMobMesh(team) {
  return themed('mob', team, familyFor('mob'))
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
  return faceEnemyBase(themed('tower', team, familyFor('tower')), team)
}

export function createBaseMesh(team) {
  return faceEnemyBase(themed('base', team, familyFor('base')), team)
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
// Subdivided and displaced by terrain.js's terrainHeightAt so the bases'
// and towers' hills are real geometry, not just flat ground beneath a
// floating model — a ~6-unit grid is coarse enough to stay cheap (this is
// built once, not per frame) while still reading as smooth hills rather
// than a faceted mess at the touch-screen viewing distance this needs to
// render well at.
export function createGround(laneLength, arenaWidth) {
  const width = arenaWidth * 1.6
  const depth = laneLength * 1.8
  const segmentsX = Math.ceil(width / 6)
  const segmentsZ = Math.ceil(depth / 6)
  const geometry = new THREE.PlaneGeometry(width, depth, segmentsX, segmentsZ)
  const pos = geometry.attributes.position
  // Built flat in the XY plane before the rotation below sends it to XZ:
  // a vertex's local (x, y) here is its world (x, -z) once rotated, so the
  // local "height" axis (z, pre-rotation) needs world (x, -localY).
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, terrainHeightAt(pos.getX(i), -pos.getY(i)))
  }
  geometry.computeVertexNormals()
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
// Mob.getAdvanceTarget), and the short stretch from each base to it.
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
  // Subdivided and displaced the same way as createGround, offset by its
  // own `path` material.polygonOffset plus a small +0.05 baked into every
  // vertex's height (rather than a flat mesh.position.y, which only
  // avoided z-fighting back when the ground was flat) — otherwise a strip
  // crossing a base's or tower's hill would float above it on the way up
  // and clip through it on the way down instead of hugging the slope.
  const strip = (x, z, w, d) => {
    const segmentsW = Math.max(1, Math.round(w / 6))
    const segmentsD = Math.max(1, Math.round(d / 6))
    const geometry = new THREE.PlaneGeometry(w, d, segmentsW, segmentsD)
    const pos = geometry.attributes.position
    for (let i = 0; i < pos.count; i++) {
      pos.setZ(i, terrainHeightAt(x + pos.getX(i), z - pos.getY(i)) + 0.05)
    }
    geometry.computeVertexNormals()
    const m = new THREE.Mesh(geometry, material)
    m.rotation.x = -Math.PI / 2
    m.position.set(x, 0, z)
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

// --- background scenery -------------------------------------------------
//
// Purely cosmetic dressing for the margins beyond the flyable arena (see
// createGround's comment: the ground plane is already sized well past
// ARENA_HALF_WIDTH/LANE_HALF specifically to leave room for this) — a
// forest running both long edges, a mountain range beyond each base, and a
// couple of small villages, so the battlefield reads as a place instead of
// an empty green rectangle. Never touched by gameplay (no collision, not
// tracked by World), built once at scene setup.

const SCENERY_MATERIAL = {
  trunk: new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1, flatShading: true }),
  foliage: new THREE.MeshStandardMaterial({ color: 0x2f5c33, roughness: 0.9, flatShading: true }),
  rock: new THREE.MeshStandardMaterial({ color: 0x5b5a66, roughness: 1, flatShading: true }),
  snowCap: new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.8, flatShading: true }),
  wall: new THREE.MeshStandardMaterial({ color: 0xcdbb94, roughness: 0.9, flatShading: true }),
  roof: new THREE.MeshStandardMaterial({ color: 0x8a4a3a, roughness: 0.85, flatShading: true }),
}

// One instanced draw call per part (trunk/foliage) no matter how many trees,
// so a forest of hundreds costs about as much as a handful — matters on the
// touch/mobile targets this game needs to run well on.
function createForest(positions) {
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 2.2, 6)
  trunkGeo.translate(0, 1.1, 0)
  const foliageGeo = new THREE.ConeGeometry(1.6, 3.4, 7)
  foliageGeo.translate(0, 2.2 + 1.7, 0) // stacked on top of the trunk
  const trunks = new THREE.InstancedMesh(trunkGeo, SCENERY_MATERIAL.trunk, positions.length)
  const foliage = new THREE.InstancedMesh(foliageGeo, SCENERY_MATERIAL.foliage, positions.length)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const scaleV = new THREE.Vector3()
  positions.forEach(({ x, z, scale, rot }, i) => {
    q.setFromAxisAngle(up, rot)
    scaleV.set(scale, scale, scale)
    m.compose(new THREE.Vector3(x, 0, z), q, scaleV)
    trunks.setMatrixAt(i, m)
    foliage.setMatrixAt(i, m)
  })
  trunks.instanceMatrix.needsUpdate = true
  foliage.instanceMatrix.needsUpdate = true
  // Each InstancedMesh's own bounding sphere defaults to its (tiny,
  // origin-centered) geometry — without recomputing it to actually
  // encompass every placed instance, the renderer's frustum check can cull
  // the whole forest as soon as that one small sphere falls offscreen.
  trunks.computeBoundingSphere()
  foliage.computeBoundingSphere()
  const group = new THREE.Group()
  group.add(trunks, foliage)
  return group
}

// A single craggy peak (low-poly cone, radial segment count varied for a
// less uniform silhouette) with a lighter cap near the top.
function createMountain(x, z) {
  const height = 36 + Math.random() * 40
  const radius = height * (0.55 + Math.random() * 0.25)
  const segments = 5 + Math.floor(Math.random() * 3)
  const rock = new THREE.Mesh(new THREE.ConeGeometry(radius, height, segments), SCENERY_MATERIAL.rock)
  rock.position.y = height / 2
  const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.35, height * 0.3, segments), SCENERY_MATERIAL.snowCap)
  cap.position.y = height * 0.9
  const group = new THREE.Group()
  group.add(rock, cap)
  group.position.set(x, 0, z)
  group.rotation.y = Math.random() * Math.PI * 2
  return group
}

// A single small house — a box body under a pyramidal roof.
function createBuilding(x, z) {
  const w = 3 + Math.random() * 3
  const d = 3 + Math.random() * 3
  const h = 3 + Math.random() * 4
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), SCENERY_MATERIAL.wall)
  body.position.y = h / 2
  const roofHeight = h * 0.55
  const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, roofHeight, 4), SCENERY_MATERIAL.roof)
  roof.position.y = h + roofHeight / 2
  roof.rotation.y = Math.PI / 4
  const group = new THREE.Group()
  group.add(body, roof)
  group.position.set(x, 0, z)
  group.rotation.y = Math.random() * Math.PI * 2
  return group
}

// `arenaHalfWidth`/`laneHalf` are config.js's ARENA_HALF_WIDTH/LANE_HALF —
// the same playfield half-extents createGround sizes itself from, so this
// scatters scenery in the margin just past them without ever encroaching on
// the flyable area.
export function createScenery(arenaHalfWidth, laneHalf) {
  const group = new THREE.Group()
  const forestInner = arenaHalfWidth + 6
  const forestOuter = arenaHalfWidth * 1.5

  const treePositions = []
  for (const side of [-1, 1]) {
    for (let i = 0; i < 90; i++) {
      treePositions.push({
        x: side * (forestInner + Math.random() * (forestOuter - forestInner)),
        z: -laneHalf * 1.1 + Math.random() * laneHalf * 2.2,
        scale: 0.8 + Math.random() * 0.9,
        rot: Math.random() * Math.PI * 2,
      })
    }
  }
  group.add(createForest(treePositions))

  // Beyond both bases — a backdrop the player never flies far enough to
  // reach, taller than ALTITUDE_MAX so it reads as a skyline, not terrain.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const x = -arenaHalfWidth * 1.4 + Math.random() * arenaHalfWidth * 2.8
      const z = side * (laneHalf * 1.25 + Math.random() * laneHalf * 0.55)
      group.add(createMountain(x, z))
    }
  }

  // A small village tucked into each side's tree line, roughly level with
  // the map's midpoint — the only sign of life that isn't one of the two
  // armies.
  for (const side of [-1, 1]) {
    const clusterX = side * (forestInner + 14)
    for (let i = 0; i < 10; i++) {
      const x = clusterX + (Math.random() - 0.5) * 26
      const z = (Math.random() - 0.5) * 70
      group.add(createBuilding(x, z))
    }
  }

  return group
}

// A cluster of a few angular boulders — unlike createMountain's background
// peaks, these sit inside the flyable arena, so low-poly and small enough
// not to read as another hill.
function createObstacle(x, z) {
  const group = new THREE.Group()
  const rockCount = 2 + Math.floor(Math.random() * 2)
  for (let i = 0; i < rockCount; i++) {
    const size = 1.1 + Math.random() * 1.5
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(size, 0), SCENERY_MATERIAL.rock)
    rock.position.set((Math.random() - 0.5) * 2.4, size * 0.5, (Math.random() - 0.5) * 2.4)
    rock.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI)
    group.add(rock)
  }
  group.position.set(x, terrainHeightAt(x, z), z)
  return group
}

// Reuses createBuilding's house, just sat at the valley floor's own height
// instead of createScenery's fixed-y village backdrop.
function createHome(x, z) {
  const home = createBuilding(x, z)
  home.position.y = terrainHeightAt(x, z)
  return home
}

// Obstacles and homes scattered across the open valley floor *inside* the
// arena — between the lanes and clear of every hill (HILLS, from
// terrain.js) — so the ground the match is actually fought over has
// texture too, not just the unreachable backdrop beyond it. Purely
// cosmetic like createScenery's trees/mountains/village: no collision, so
// a flying hero can pass over one without anything special happening.
// `laneXs`/`laneWidth`/`arenaHalfWidth`/`laneHalf` are config.js's
// LANE_X/LANE_WIDTH/ARENA_HALF_WIDTH/LANE_HALF.
export function createValleyDecor(laneXs, laneWidth, arenaHalfWidth, laneHalf) {
  const group = new THREE.Group()
  const laneClearance = laneWidth * 1.3
  const hillClearance = 6
  const placed = []

  const isClear = (x, z, spacing) => {
    if (laneXs.some((laneX) => Math.abs(x - laneX) < laneClearance)) return false
    if (HILLS.some((hill) => Math.hypot(x - hill.x, z - hill.z) < hill.radius + hillClearance)) return false
    return placed.every((p) => Math.hypot(x - p.x, z - p.z) >= spacing)
  }

  const scatter = (count, spacing, build) => {
    let attempts = 0
    let added = 0
    // Capped attempts (not just a while(added < count)) since a dense
    // isClear + a bad draw could otherwise loop indefinitely instead of
    // just placing fewer than `count`.
    while (added < count && attempts < count * 40) {
      attempts++
      const x = (Math.random() - 0.5) * arenaHalfWidth * 1.8
      const z = (Math.random() - 0.5) * laneHalf * 1.8
      if (!isClear(x, z, spacing)) continue
      group.add(build(x, z))
      placed.push({ x, z })
      added++
    }
  }

  scatter(14, 16, createObstacle)
  scatter(8, 20, createHome)
  return group
}
