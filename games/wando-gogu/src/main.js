import * as THREE from 'three'
import { World } from './World.js'
import { Simulation } from './sim/Simulation.js'
import { getTreesForUnitType } from './aiTrees/registry.js'
import { Hero } from './entities/Hero.js'
import {
  createGround,
  createLanePaths,
  createPlayerShipMesh,
  createScenery,
  createShopZoneDome,
  createValleyDecor,
  SHIP_CHOICES,
} from './visuals.js'
import { pickShip } from './shipPicker.js'
import { createSteeringController } from './input.js'
import { updateHealthBars } from './healthbar.js'
import { createHud, buildHudModel } from './hud/index.js'
import { createPilotCamera } from './game/pilotCamera.js'
import { createPlayerControls } from './game/playerControls.js'
import { createAiDebugMode } from './game/aiDebugMode.js'
import { computeScannerMarks, computeLeadIndicator } from './game/targeting.js'
import { createLockOn } from './game/lockOn.js'
import { createBombSight } from './game/bombSight.js'
import {
  TEAM,
  BASE_Z,
  LANE_LENGTH,
  LANE_HALF,
  LANE_WIDTH,
  LANE_X,
  ARENA_HALF_WIDTH,
  LANE_BRANCH_DIST,
  SHOP_RADIUS,
  HERO_ROLES,
  randomHeroSpawn,
} from './config.js'

const container = document.getElementById('game-container')

const scene = new THREE.Scene()
// Deep twilight navy — much darker than the old daytime sky-blue (0x87ceeb)
// so ships, shots and the HUD pop against it.
scene.background = new THREE.Color(0x141d33)

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 500)

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
container.appendChild(renderer.domElement)

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

scene.add(new THREE.AmbientLight(0xffffff, 0.7))
const sun = new THREE.DirectionalLight(0xffffff, 0.8)
sun.position.set(20, 40, 10)
scene.add(sun)

const ground = createGround(LANE_LENGTH, ARENA_HALF_WIDTH * 2)
scene.add(ground)
scene.add(createLanePaths(LANE_X, LANE_LENGTH, LANE_WIDTH, LANE_BRANCH_DIST))
scene.add(createScenery(ARENA_HALF_WIDTH, LANE_HALF))
scene.add(createValleyDecor(LANE_X, LANE_WIDTH, ARENA_HALF_WIDTH, LANE_HALF))

// Every enabled AI tree (aiTrees/assignments.json), the same for both teams.
const trees = Simulation.sameTreesForBothTeams({
  mob: getTreesForUnitType('mob'),
  tower: getTreesForUnitType('tower'),
  hero: getTreesForUnitType('hero'),
})
const world = new World(scene, { trees })

// Strongholds and two guarded towers per lane per side, then each side's
// three heroes (sim/Simulation.js — the same setup the headless match
// simulator uses). Wando takes the ally roamer's slot.
world.buildMap()
const initialSpawn = randomHeroSpawn(TEAM.ALLY)
const wando = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, initialSpawn.x, initialSpawn.z, {
  isPlayer: true,
})
world.spawnHeroes({ player: wando })
// The player's gold, XP, level, modules and ability tiers (sim/Loadout.js).
const loadout = wando.loadout

// Dev-only cheat mode — ?cheat=gold in the URL starts the match with a big
// gold stockpile, for testing shop modules without grinding kills first.
// import.meta.env.DEV is a literal `false` in the production build, so
// players can never reach this.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('cheat') === 'gold') {
  loadout.gold = 10000
}

// Marks the shop's availability radius around the player's own base (see
// Simulation.canShop/SHOP_RADIUS) so it's visible at a glance where to
// fly. Only the ally side — the shop is only ever the player's own.
const shopZoneDome = createShopZoneDome(SHOP_RADIUS)
shopZoneDome.position.set(0, 0, BASE_Z[TEAM.ALLY])
scene.add(shopZoneDome)

// Exposed for debugging/automated smoke tests only.
window.__debug = { world, wando, camera, ground, scene }


const hud = createHud(container)
window.__debug.hud = hud // debugging/automated smoke tests only

const steering = createSteeringController(renderer)
const pilotCamera = createPilotCamera(camera, wando)
const aiDebug = createAiDebugMode({ world, hero: wando, hud, camera, canvas: renderer.domElement })
// The player holds still while the shop panel or the AI debug view is up.
const isFrozen = () => hud.isShopOpen() || aiDebug.active
const controls = createPlayerControls({ world, hero: wando, hud, camera, isFrozen })
// Enemy-hero lock-on: steers the ship to hold the crosshair on a locked
// hero's lead point until it out-turns her or the player steers away hard.
const lockOn = createLockOn({ world, hero: wando, camera })
// Held bomb specials: ground marker + downward view (playerControls.aimPreview).
const bombSight = createBombSight(scene)
hud.restartButton.addEventListener('pointerdown', () => window.location.reload())

// Start of match: the player picks her ship (see shipPicker.js). Until she
// does, the whole simulation is paused — wave timers etc. advance by dt
// inside world.update, so skipping it freezes everything cleanly. The enemy
// ace keeps the default ship (SHIP_CHOICES[0]) Hero.js built it with, and
// (deliberately) its default stats too — only the player's pick applies an
// archetype.
let shipChosen = false
pickShip(container, SHIP_CHOICES, TEAM.ALLY).then((family) => {
  const old = wando.mesh
  const mesh = createPlayerShipMesh(TEAM.ALLY, family)
  mesh.position.copy(wando.position)
  mesh.rotation.copy(old.rotation)
  scene.remove(old)
  old.geometry.dispose() // the root hull's geometry/material are per-unit
  old.material.dispose()
  wando.mesh = mesh
  scene.add(mesh)
  // Fast-but-fragile / slow-and-bulky / mid-speed-high-damage — see
  // config.js's SHIP_ARCHETYPES, keyed by the same family.id the visual
  // choice already uses.
  wando.applyShipArchetype(family.id)
  shipChosen = true
})

const clock = new THREE.Clock()
const showHitMarker = () => hud.showHitMarker()

function animate() {
  requestAnimationFrame(animate)
  const dt = Math.min(clock.getDelta(), 0.1)
  if (!shipChosen) {
    renderer.render(scene, camera)
    return
  }
  // The match clock (World.time), not performance.now() — every timer in
  // the game is a timestamp on this clock.
  const now = world.advanceClock(dt)

  wando.steer = isFrozen() ? steering.getSteer() : lockOn.update(steering.getSteer(), now)
  controls.update(now, showHitMarker)
  if (!world.matchOver) world.update(dt, now, { playerFrozen: isFrozen() })
  aiDebug.update()
  const bombAim = controls.aimPreview(now)
  bombSight.update(bombAim, now)
  pilotCamera.setBombSight(bombAim?.start ?? null)
  pilotCamera.update(now, dt)

  const crashed = pilotCamera.crashed
  hud.render({
    ...buildHudModel(world, wando, now),
    crosshairVisible: !crashed && !bombAim,
    respawnSeconds: pilotCamera.respawnSeconds(now),
    scannerMarks: crashed ? [] : computeScannerMarks(world, wando, camera, lockOn.target),
    lead: crashed ? null : computeLeadIndicator(world, wando, camera, lockOn.target),
  })
  updateHealthBars(world.allAlive(), camera) // units without a bar are skipped
  // The dome glows green and pulses while it's repairing the player.
  const dome = shopZoneDome.material
  if (wando.repairing) {
    dome.color.setHex(0x5affa0)
    dome.opacity = 0.4 + 0.12 * Math.sin(now / 160)
  } else {
    dome.color.setHex(0x5ad1ff)
    dome.opacity = 0.35
  }

  renderer.render(scene, camera)
}

animate()
