import * as THREE from 'three'
import { World } from './World.js'
import { Hero } from './entities/Hero.js'
import { Tower } from './entities/Tower.js'
import { Stronghold } from './entities/Stronghold.js'
import { createGround, createPlayerShipMesh, SHIP_CHOICES } from './visuals.js'
import { pickShip } from './shipPicker.js'
import { createSteeringController } from './input.js'
import { manualAttack, fireRocket, activateTurbo } from './ai.js'
import { updateHealthBars } from './healthbar.js'
import { createHud } from './hud.js'
import {
  TEAM,
  TOWER_Z,
  BASE_Z,
  LANE_LENGTH,
  LANE_WIDTH,
  HERO_ROLES,
  PITCH_LIMIT,
  CRASH_FALL_MS,
  RESPAWN_MS,
  ROCKET_COOLDOWN_MS,
  TURBO_COOLDOWN_MS,
  ROCKET_UNLOCK_LEVEL,
  TURBO_UNLOCK_LEVEL,
  MAX_LEVEL,
  xpForLevel,
  MODULE_CATALOG,
  SCANNER_RANGE,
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

const ground = createGround(LANE_LENGTH, LANE_WIDTH)
scene.add(ground)

const world = new World(scene)

world.addStronghold(TEAM.ALLY, new Stronghold(TEAM.ALLY))
world.addStronghold(TEAM.ENEMY, new Stronghold(TEAM.ENEMY))

for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
  for (const z of TOWER_Z[team]) {
    world.addTower(new Tower(team, 0, z))
  }
}

// Just the player on the ally side for now, instead of a 5-hero squadron —
// mirrors the enemy side already being just one hero (the ace). No other
// ally bot heroes exist; only creeps fight alongside her.
const allyBaseZ = BASE_Z[TEAM.ALLY]
const wando = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, allyBaseZ - Math.sign(allyBaseZ) * 6, {
  isPlayer: true,
})
world.addHero(wando)

// Just one enemy hero — a single aggressive "ace" instead of a mirrored
// 5-hero squadron, with its own distinct AI (a decision tree, see aiTrees/) rather than
// the generic bot-hero chase loop every creep still uses.
// Spawns (and respawns) exactly at its own base, not offset forward like
// Wando.
world.addHero(new Hero(HERO_ROLES.VANGUARD, TEAM.ENEMY, 0, BASE_Z[TEAM.ENEMY], { isAce: true }))

// Exposed for debugging/automated smoke tests only.
window.__debug = { world, wando, camera, ground, scene }

const hud = createHud(container)
window.__debug.hud = hud // debugging/automated smoke tests only

const steering = createSteeringController(renderer)

hud.abilityButton.addEventListener('pointerdown', () => {
  const now = performance.now()
  if (wando.alive && wando.canUseAbility(now)) {
    wando.useAbility(null, world, now)
  }
})

// The fire button is an auto-shoot TOGGLE: tap once and the gun fires
// continuously (gated by Wando's own fire-rate cooldown below) until tapped
// again — no need to keep a thumb on it while steering. F toggles it too.
// Space/Enter still work as a hold-to-fire trigger for desktop dev/testing.
let autoFire = false
let keyFiring = false
let firing = false
function setAutoFire(on) {
  autoFire = on
  hud.setAutoFire(on)
}
hud.fireButton.addEventListener('pointerdown', () => setAutoFire(!autoFire))

window.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault() // space otherwise scrolls the page
    keyFiring = true
  }
  if (e.key.toLowerCase() === 'f' && !e.repeat) setAutoFire(!autoFire)
})
window.addEventListener('keyup', (e) => {
  if (e.key === ' ' || e.key === 'Enter') keyFiring = false
})

// The camera's own view ray — see ai.js's manualAttack for why the player's
// shots are deliberately raycast from here instead of Wando's own nose.
function getAimRay() {
  const direction = new THREE.Vector3()
  camera.getWorldDirection(direction)
  return { origin: camera.position.clone(), direction }
}

// Effective cooldowns factor in the player's cooldownReduction stat (see
// Hero.recomputeStats, fed by level growth and the Cooldown Coil utility
// module) — both the gating check and the HUD's clock-wipe need to agree
// on the same reduced value, not the raw constant.
function effectiveRocketCooldown() {
  return ROCKET_COOLDOWN_MS * (1 - wando.cooldownReduction)
}
function effectiveTurboCooldown() {
  return TURBO_COOLDOWN_MS * (1 - wando.cooldownReduction)
}

// Special attacks unlock with level (see config.js's ROCKET_UNLOCK_LEVEL/
// TURBO_UNLOCK_LEVEL) rather than being available from the start.
function tryFireRocket() {
  const now = performance.now()
  if (wando.alive && world.level >= ROCKET_UNLOCK_LEVEL && now >= wando.actionLockedUntil) {
    fireRocket(wando, world, now, getAimRay(), effectiveRocketCooldown())
  }
}
hud.rocketButton.addEventListener('pointerdown', tryFireRocket)

function tryActivateTurbo() {
  if (wando.alive && world.level >= TURBO_UNLOCK_LEVEL) {
    activateTurbo(wando, performance.now(), effectiveTurboCooldown())
  }
}
hud.turboButton.addEventListener('pointerdown', tryActivateTurbo)

window.addEventListener('keydown', (e) => {
  if (e.key === '1') tryFireRocket()
  if (e.key === '2' || e.key.toLowerCase() === 't') tryActivateTurbo()
  if (e.key.toLowerCase() === 'b') hud.toggleShop()
})

// Shop — buying a module equips it immediately (World.buyModule handles
// the gold check and slot assignment); the HUD only opens near the ally
// base (main.js's per-frame setShopAvailable call below).
for (const mod of MODULE_CATALOG) {
  hud.moduleBuyButtons[mod.id].addEventListener('pointerdown', () => {
    world.buyModule(mod.id)
  })
}

const clock = new THREE.Clock()
let matchOverShown = false
let lastGold = 0
let loggedEventVersion = 0
let lastWandoHp = wando.hp

// Third-person chase camera offsets (2026-11-25 — see
// .scratch/wando-gogu-arts/issues/06-controls-camera.md): behind and above
// Wando so the whole ship is visible, replacing the earlier cockpit view.
const CHASE_DISTANCE = 7
const CHASE_HEIGHT = 3

// Wando's death sequence (2026-11-25): fall to the ground, camera cuts to
// an external crash-site view on impact, count down, respawn. Driven here
// rather than through Hero's generic respawn timer because it needs the
// camera and HUD, which only main.js has — see
// .scratch/wando-gogu-arts/issues/06-controls-camera.md. `crash` is null
// outside of this sequence.
let crash = null
let wasAlive = true

function startCrash(now) {
  wando.mesh.visible = true
  // Same nose-along-heading convention as Hero.faceForward, level; YXZ so
  // the nose-dive below pitches about the ship's own wing axis.
  wando.mesh.rotation.set(0, -wando.yaw, 0, 'YXZ')
  crash = { phase: 'falling', fallStart: now, startY: wando.position.y }
}

function updateCrash(now, dt) {
  if (crash.phase === 'falling') {
    const t = Math.min(1, (now - crash.fallStart) / CRASH_FALL_MS)
    const eased = t * t
    const forward = wando.getForwardVector()
    wando.mesh.position.x += forward.x * wando.speed * (1 - t) * dt
    wando.mesh.position.z += forward.z * wando.speed * (1 - t) * dt
    wando.mesh.position.y = crash.startY * (1 - eased)
    wando.mesh.rotation.x = -eased * 1.1
    if (t >= 1) {
      wando.mesh.position.y = 0.3
      crash.phase = 'grounded'
      crash.crashPoint = wando.mesh.position.clone()
      crash.countdownStart = now
    }
  } else if (now - crash.countdownStart >= RESPAWN_MS) {
    wando.respawn(now)
    wando.mesh.rotation.set(0, 0, 0)
    crash = null
  }
}

// Start of match: the player picks her ship (see shipPicker.js). Until she
// does, the whole simulation is paused — wave timers etc. advance by dt
// inside world.update, so skipping it freezes everything cleanly. The enemy
// ace keeps the default ship (SHIP_CHOICES[0]) Hero.js built it with.
let shipChosen = false
pickShip(container, SHIP_CHOICES, TEAM.ALLY).then((family) => {
  const old = wando.mesh
  const mesh = createPlayerShipMesh(TEAM.ALLY, family)
  mesh.position.copy(old.position)
  mesh.rotation.copy(old.rotation)
  scene.remove(old)
  old.geometry.dispose() // the root hull's geometry/material are per-unit
  old.material.dispose()
  wando.mesh = mesh
  scene.add(mesh)
  shipChosen = true
})

// Threat Scanner: project every living enemy within SCANNER_RANGE into
// screen space and size its [ ] bracket from the unit's bounding sphere
// (cached per unit — meshes never change shape) at its view depth.
const _scanBox = new THREE.Box3()
const _scanSphere = new THREE.Sphere()
const _scanCamDir = new THREE.Vector3()
const _scanProj = new THREE.Vector3()
const _scanToUnit = new THREE.Vector3()
const SCANNER_COLOR = { hero: '#ff9a2e', base: '#ff3b6b' }
function computeScannerMarks() {
  if (!wando.alive || !wando.hasScanner) return []
  const w = window.innerWidth
  const h = window.innerHeight
  const focalPx = h / 2 / Math.tan((camera.fov * Math.PI) / 360)
  camera.getWorldDirection(_scanCamDir)
  const marks = []
  for (const unit of world.allAlive()) {
    if (unit.team !== TEAM.ENEMY) continue
    const pos = unit.mesh.position
    if (pos.distanceTo(wando.mesh.position) > SCANNER_RANGE) continue
    const depth = _scanToUnit.subVectors(pos, camera.position).dot(_scanCamDir)
    if (depth <= camera.near) continue // behind the camera
    _scanProj.copy(pos).project(camera)
    if (Math.abs(_scanProj.x) > 1.1 || Math.abs(_scanProj.y) > 1.1) continue
    if (unit._scanRadius === undefined) {
      _scanBox.setFromObject(unit.mesh).getBoundingSphere(_scanSphere)
      unit._scanRadius = _scanSphere.radius || 1
    }
    const size = Math.max(18, Math.min(h * 0.6, (2.2 * unit._scanRadius * focalPx) / depth))
    marks.push({
      x: (_scanProj.x * 0.5 + 0.5) * w,
      y: (-_scanProj.y * 0.5 + 0.5) * h,
      size,
      color: SCANNER_COLOR[unit.kind] ?? '#ff4a4a',
      label: unit.kind === 'hero' ? `${unit.isAce ? 'ACE ' : ''}${Math.round(pos.distanceTo(wando.mesh.position))}m` : '',
    })
  }
  return marks
}

function animate() {
  requestAnimationFrame(animate)
  const dt = Math.min(clock.getDelta(), 0.1)
  const now = performance.now()
  if (!shipChosen) {
    renderer.render(scene, camera)
    return
  }

  wando.steer = steering.getSteer()
  firing = autoFire || keyFiring
  if (firing && wando.alive && now >= wando.actionLockedUntil) {
    const hit = manualAttack(wando, world, now, getAimRay())
    if (hit) hud.showHitMarker()
  }

  if (!world.matchOver) {
    world.update(dt, now)
  } else if (!matchOverShown) {
    matchOverShown = true
    hud.showMatchOver(world.winner === TEAM.ALLY)
  }

  if (wasAlive && !wando.alive) startCrash(now)
  wasAlive = wando.alive
  if (crash) updateCrash(now, dt)

  if (wando.alive) {
    // Visible third-person ship: orient it to face its actual travel
    // direction, not just translate, so it reads as flying rather than
    // sliding — see .scratch/wando-gogu-arts/issues/06-controls-camera.md.
    wando.faceForward() // nose along the flight direction (see Hero.js)
  }

  if (wando.alive || crash?.phase === 'falling') {
    // Third-person chase camera, positioned behind and above Wando so the
    // whole ship stays in view. Looking past her rather than at her is what
    // puts the ship low in frame instead of dead center. Shot accuracy no
    // longer depends on exactly where this looks — manualAttack/fireRocket
    // raycast from the camera's own view ray now, which is accurate to the
    // crosshair by construction — see
    // .scratch/wando-gogu-arts/issues/06-controls-camera.md.
    const forward = wando.getForwardVector()
    const camPos = wando.position.clone().addScaledVector(forward, -CHASE_DISTANCE)
    camPos.y += CHASE_HEIGHT
    camera.position.copy(camPos)
    camera.lookAt(camPos.clone().add(forward))
  } else if (crash?.phase === 'grounded') {
    const viewPos = crash.crashPoint.clone().add(new THREE.Vector3(6, 9, 9))
    camera.position.copy(viewPos)
    camera.lookAt(crash.crashPoint)
  }

  // Damage direction indicator: whoever most recently hit her (set on every
  // takeDamage call, regardless of source) gives the attacker to point
  // toward — relative to her current heading, not world space, so it reads
  // correctly from the chase camera no matter which way she's facing. A
  // fully shield-absorbed hit doesn't change hp, so it doesn't trigger this
  // — "taking damage" here means actually losing HP.
  if (wando.hp < lastWandoHp && wando.lastDamagedBy) {
    const attacker = wando.lastDamagedBy
    const dx = attacker.position.x - wando.position.x
    const dz = attacker.position.z - wando.position.z
    const bearing = Math.atan2(dx, -dz)
    const relative = Math.atan2(Math.sin(bearing - wando.yaw), Math.cos(bearing - wando.yaw))
    hud.setDamageDirection((relative * 180) / Math.PI)
  }
  lastWandoHp = wando.hp

  hud.setWandoHp(wando.hp, wando.maxHp)
  hud.setAllyBaseHp(world.strongholds[TEAM.ALLY].hp / world.strongholds[TEAM.ALLY].maxHp)
  hud.setEnemyBaseHp(world.strongholds[TEAM.ENEMY].hp / world.strongholds[TEAM.ENEMY].maxHp)
  const abilityElapsed = now - wando.lastAbilityAt
  hud.setAbilityCooldown(Math.max(0, 1 - abilityElapsed / wando.ability.cooldownMs))
  // A collision bounce also reads as "fully on cooldown" on the gun/rocket
  // buttons (not a new visual state — just folded into the existing
  // cooldown-wipe fraction) for the duration of the attack lockout.
  const collisionLockFrac = now < wando.actionLockedUntil ? 1 : 0
  const fireElapsed = now - wando.lastAttackAt
  hud.setFireCooldown(Math.max(collisionLockFrac, 1 - fireElapsed / wando.attackIntervalMs))
  hud.setRocketLocked(world.level < ROCKET_UNLOCK_LEVEL, ROCKET_UNLOCK_LEVEL)
  hud.setTurboLocked(world.level < TURBO_UNLOCK_LEVEL, TURBO_UNLOCK_LEVEL)
  const rocketElapsed = now - wando.lastRocketAt
  hud.setRocketCooldown(Math.max(collisionLockFrac, 1 - rocketElapsed / effectiveRocketCooldown()))
  const turboElapsed = now - wando.lastTurboAt
  hud.setTurboCooldown(Math.max(0, 1 - turboElapsed / effectiveTurboCooldown()))
  hud.setGyro(wando.yaw, wando.pitch / PITCH_LIMIT)
  hud.setGold(world.gold)
  if (world.gold > lastGold) hud.spawnGoldGain(world.gold - lastGold)
  lastGold = world.gold
  hud.setLevel(world.level, world.level >= MAX_LEVEL ? 1 : world.xp / xpForLevel(world.level))
  // The shop is open near the ally base, and also on the death screen
  // (the whole crash + respawn countdown) so dead time can be spent
  // gearing up. Purchases equip immediately, so they're active on respawn.
  const shopAvailable = world.isNearAllyBase(wando) || !wando.alive
  hud.setShopAvailable(shopAvailable)
  if (shopAvailable) hud.updateShop(world.gold, world.equippedModules)
  // Only touch the log DOM when something changed (a new entry or a
  // counter bump on the latest one) — see World.js's _pushLog.
  if (world.eventLogVersion !== loggedEventVersion) {
    hud.syncLog(world.eventLog)
    loggedEventVersion = world.eventLogVersion
  }
  // TOWER_Z lists each side [nearBase, nearMid], and towers are created in
  // that same order, so the filtered arrays already come out [nearBase,
  // nearMid] for ally. Enemy is displayed mid-first (mirroring ally outward
  // from the shared midpoint), hence the reverse.
  const allyTowers = world.towers.filter((t) => t.team === TEAM.ALLY)
  const enemyTowers = world.towers.filter((t) => t.team === TEAM.ENEMY)
  hud.setTowerStates(
    allyTowers.map((t) => (t.alive ? t.hp / t.maxHp : 0)),
    [...enemyTowers].reverse().map((t) => (t.alive ? t.hp / t.maxHp : 0))
  )
  hud.setCrosshairVisible(!crash)
  hud.setTargetedWarning(world.towers.some((t) => t.alive && t.aimTarget === wando))
  hud.setRespawnCountdown(
    crash?.phase === 'grounded' ? Math.ceil((RESPAWN_MS - (now - crash.countdownStart)) / 1000) : null
  )

  hud.setScannerMarks(crash ? [] : computeScannerMarks())

  updateHealthBars([...world.towers, ...world.creeps, ...world.heroes.filter((h) => !h.isPlayer)], camera)

  renderer.render(scene, camera)
}

animate()

hud.restartButton.addEventListener('pointerdown', () => {
  window.location.reload()
})
