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

export function createGround(laneLength, laneWidth) {
  // Generous margin beyond Hero.flyForward's movement clamp (±laneWidth*3,
  // ±laneHalf*1.1) so the camera — offset slightly ahead of the player's
  // hero — never pokes past the ground's edge into empty background.
  const geometry = new THREE.PlaneGeometry(laneWidth * 10, laneLength * 1.8)
  const material = new THREE.MeshStandardMaterial({ color: 0x3f6b3a })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.rotation.x = -Math.PI / 2
  return mesh
}
