import * as THREE from 'three'
import { World } from './World.js'
import { Hero } from './entities/Hero.js'
import { Tower } from './entities/Tower.js'
import { Stronghold } from './entities/Stronghold.js'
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
import { manualAttack, fireRocket, activateTurbo, activateShield } from './ai.js'
import { leadPoint, hitCenterOf, effectiveHitRadius } from './projectiles.js'
import { updateHealthBars } from './healthbar.js'
import { createHud } from './hud.js'
import {
  TEAM,
  PROJECTILE,
  TOWER_Z,
  BASE_Z,
  LANE_LENGTH,
  LANE_HALF,
  LANE_WIDTH,
  LANE_X,
  ARENA_HALF_WIDTH,
  LANE_BRANCH_DIST,
  SHOP_RADIUS,
  HERO_ROLES,
  PITCH_LIMIT,
  CRASH_FALL_MS,
  RESPAWN_MS,
  ROCKET_COOLDOWN_MS,
  TURBO_COOLDOWN_MS,
  SHIELD_COOLDOWN_MS,
  ABILITY_TIER_COOLDOWN_MULT,
  ABILITY_MAX_TIER,
  MAX_LEVEL,
  xpForLevel,
  MODULE_CATALOG,
  SCANNER_RANGE,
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

const world = new World(scene)

// Dev-only cheat mode — ?cheat=gold in the URL starts the match with a big
// gold stockpile, for testing shop modules without grinding kills first.
// Same import.meta.env.DEV gating as the AI editor/debug tools: Vite
// replaces it with a literal `false` in the production build, so this is
// dead code there and never reachable by players regardless of the URL.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('cheat') === 'gold') {
  world.gold = 10000
}

world.addStronghold(TEAM.ALLY, new Stronghold(TEAM.ALLY))
world.addStronghold(TEAM.ENEMY, new Stronghold(TEAM.ENEMY))

// Marks the shop's availability radius around the player's own base (see
// World.isNearAllyBase/SHOP_RADIUS) so it's visible at a glance where to
// fly, instead of having to guess. Only the ally side — the shop is only
// ever the player's own.
const shopZoneDome = createShopZoneDome(SHOP_RADIUS)
shopZoneDome.position.set(0, 0, BASE_Z[TEAM.ALLY])
scene.add(shopZoneDome)

// Two towers per lane per side (TOWER_Z = [nearBase, nearMid]); `lane`
// is the index into LANE_X, used by the HUD's per-lane tower icons.
// nearMid is *constructed* first so nearBase can reference it as its
// guardedBy (see Tower.js/Unit.takeDamage — the base tower takes much
// less damage while the mid one in the same lane still stands, same as a
// real backdoor-protected inner turret), but still added to world.towers
// in [nearBase, nearMid] order — main.js's towerStates HUD helper below
// relies on that insertion order matching TOWER_Z's.
for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
  LANE_X.forEach((x, lane) => {
    const [nearBaseZ, nearMidZ] = TOWER_Z[team]
    const nearMidTower = new Tower(team, x, nearMidZ)
    const nearBaseTower = new Tower(team, x, nearBaseZ, { guardedBy: nearMidTower })
    nearBaseTower.lane = lane
    nearMidTower.lane = lane
    world.addTower(nearBaseTower)
    world.addTower(nearMidTower)
  })
}

// Randomized (see config.js's randomHeroSpawn) so she doesn't always
// start dead-center on the lane, directly in front of her own tower.
const initialSpawn = randomHeroSpawn(TEAM.ALLY)
const wando = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, initialSpawn.x, initialSpawn.z, {
  isPlayer: true,
})
world.addHero(wando)

// The enemy's roaming hero — an ordinary hero like any other (see
// Hero.js's header comment: no "ace" unit kind exists); aiTreeKey: 'ace'
// here is just a reward/display label (bigger gold/xp payout on death,
// the HUD's "ACE" tag — see World.js's addHero, hud.js). She draws her AI
// tree from the same assignments.json 'hero' pool as every other
// non-player hero (World.js's _pickTree), not a separate Ace-only one.
// Spawn randomized the same way as Wando's (randomHeroSpawn) — same rule
// for every hero, not a player-only perk.
const enemyRoamerSpawn = randomHeroSpawn(TEAM.ENEMY)
world.addHero(new Hero(HERO_ROLES.VANGUARD, TEAM.ENEMY, enemyRoamerSpawn.x, enemyRoamerSpawn.z, { aiTreeKey: 'ace' }))

// 2 bot heroes per side, alongside the player/roamer — a ranged Marksman
// and a tanky Sentinel, one pair patrolling each outer lane (LANE_X's
// first and last entries; the player/roamer roam freely and the center
// lane is mob-only). Tree-driven like every other AI unit (see World.js's
// treeFor/aiTrees/trees/bot-hero-default.json), just more bodies in the
// fight — no special-cased behavior of their own.
const BOT_HERO_ROLES = [HERO_ROLES.MARKSMAN, HERO_ROLES.SENTINEL]
const OUTER_LANE_X = [LANE_X[0], LANE_X[LANE_X.length - 1]]
for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
  const baseZ = BASE_Z[team]
  BOT_HERO_ROLES.forEach((role, i) => {
    world.addHero(new Hero(role, team, OUTER_LANE_X[i], baseZ - Math.sign(baseZ) * 6))
  })
}

// Exposed for debugging/automated smoke tests only.
window.__debug = { world, wando, camera, ground, scene }

const hud = createHud(container)
window.__debug.hud = hud // debugging/automated smoke tests only

const steering = createSteeringController(renderer)

// Dev-only in-game AI debug mode (hud.js's "🔍 AI Debug" button, DEV-gated
// there) — spectate instead of piloting Wando: she holds still (reuses the
// same playerFrozen the shop panel already uses — see isPlayerFrozen below)
// and her gun/rocket/turbo are locked out, while clicking any mob/tower/
// hero watches that unit's decision tree evaluate live in hud.js's panel,
// against the real running match (editor.html's Simulate mode covers
// testing a tree in a sandbox; this is for a bug that only shows up with
// the real spawner/wave timing/every-other-unit-acting-at-once).
let debugMode = false
const debugRaycaster = new THREE.Raycaster()

function isPlayerFrozen() {
  return hud.isShopOpen() || debugMode
}

if (hud.debugButton) {
  hud.debugButton.addEventListener('pointerdown', () => {
    debugMode = !debugMode
    hud.setDebugPanelVisible(debugMode)
    hud.setDevItemActive(hud.debugButton, debugMode)
    world.setDebugUnit(null)
    // She's frozen and can't bounce/dodge while spectating (see
    // isPlayerFrozen above) — without this she'd just stand there and get
    // farmed by whatever's still fighting nearby.
    wando.invulnerable = debugMode
    if (debugMode) hud.renderDebugUnit(null, null, {})
  })

  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (!debugMode) return
    const rect = renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    )
    debugRaycaster.setFromCamera(ndc, camera)
    let closest = null
    let closestDist = Infinity
    for (const unit of world.allAlive()) {
      if (unit.isPlayer) continue // nothing to observe — she's piloted, not tree-driven
      const hits = debugRaycaster.intersectObject(unit.mesh, true)
      if (hits.length && hits[0].distance < closestDist) {
        closestDist = hits[0].distance
        closest = unit
      }
    }
    world.setDebugUnit(closest)
    hud.renderDebugUnit(closest, closest ? world.treeFor(closest) : null, world.debugTrace)
  })
}

if (hud.refreshDataButton) {
  hud.refreshDataButton.addEventListener('pointerdown', async () => {
    const label = hud.refreshDataButton.textContent
    await world.reloadGameData()
    // Re-render the debug panel too, in case the unit being watched (or
    // its tree's shape) changed as part of the reload.
    if (debugMode && world.debugUnit) {
      hud.renderDebugUnit(world.debugUnit, world.treeFor(world.debugUnit), world.debugTrace)
    }
    hud.refreshDataButton.textContent = '✓ Refreshed'
    setTimeout(() => {
      hud.refreshDataButton.textContent = label
    }, 800)
  })
}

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
setAutoFire(true) // on by default — tap the fire button or press F to turn it off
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
// module) *and* the ability's own tier (see config.js's
// ABILITY_TIER_COOLDOWN_MULT — tier 2/3 cut it further on top of that) —
// both the gating check and the HUD's clock-wipe need to agree on the same
// reduced value, not the raw constant.
function effectiveRocketCooldown() {
  return ROCKET_COOLDOWN_MS * (1 - wando.cooldownReduction) * ABILITY_TIER_COOLDOWN_MULT[world.abilityTiers.rocket]
}
function effectiveTurboCooldown() {
  return TURBO_COOLDOWN_MS * (1 - wando.cooldownReduction) * ABILITY_TIER_COOLDOWN_MULT[world.abilityTiers.turbo]
}
function effectiveShieldCooldown() {
  return SHIELD_COOLDOWN_MS * (1 - wando.cooldownReduction) * ABILITY_TIER_COOLDOWN_MULT[world.abilityTiers.shield]
}

// Special attacks no longer unlock with level directly — see World.addXp
// (grants an ability point every level) and the shop's Abilities tab
// (spends one to raise an ability from locked (tier 0) up through
// ABILITY_MAX_TIER).
function tryFireRocket() {
  const now = performance.now()
  if (wando.alive && !isPlayerFrozen() && world.abilityTiers.rocket >= 1 && now >= wando.actionLockedUntil) {
    fireRocket(wando, world, now, getAimRay(), effectiveRocketCooldown())
  }
}
hud.rocketButton.addEventListener('pointerdown', tryFireRocket)

function tryActivateTurbo() {
  if (wando.alive && !isPlayerFrozen() && world.abilityTiers.turbo >= 1) {
    activateTurbo(wando, performance.now(), effectiveTurboCooldown())
  }
}
hud.turboButton.addEventListener('pointerdown', tryActivateTurbo)

function tryActivateShield() {
  if (wando.alive && !isPlayerFrozen() && world.abilityTiers.shield >= 1) {
    activateShield(wando, performance.now(), effectiveShieldCooldown())
  }
}
hud.shieldButton.addEventListener('pointerdown', tryActivateShield)

window.addEventListener('keydown', (e) => {
  if (e.key === '1') tryFireRocket()
  if (e.key === '2' || e.key.toLowerCase() === 't') tryActivateTurbo()
  // Just '3', not an 's' mirror like turbo's 't' — 's' is already WASD
  // pitch-down (see input.js's keyboardSteer) and would fire every time
  // the player pitches down with the keyboard.
  if (e.key === '3') tryActivateShield()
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

// Abilities tab — spends a level-up point to raise one special attack's
// tier (see config.js's ABILITY_IDS/World.spendAbilityPoint).
for (const id of Object.keys(hud.abilityUpgradeButtons)) {
  hud.abilityUpgradeButtons[id].addEventListener('pointerdown', () => {
    world.spendAbilityPoint(id)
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
// ace keeps the default ship (SHIP_CHOICES[0]) Hero.js built it with, and
// (deliberately) its default stats too — only the player's pick applies an
// archetype.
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
  // Fast-but-fragile / slow-and-bulky / mid-speed-high-damage — see
  // config.js's SHIP_ARCHETYPES, keyed by the same family.id the visual
  // choice already uses.
  wando.applyShipArchetype(family.id)
  wando.recomputeStats(world.level, world.equippedModules)
  shipChosen = true
})

// Threat Scanner: a default feature of every aircraft (not a shop module) —
// project every living enemy hero within SCANNER_RANGE into screen space and
// size its [ ] bracket from the unit's bounding sphere (cached per unit —
// meshes never change shape) at its view depth.
const _scanBox = new THREE.Box3()
const _scanSphere = new THREE.Sphere()
const _scanCamDir = new THREE.Vector3()
const _scanProj = new THREE.Vector3()
const _scanToUnit = new THREE.Vector3()
const SCANNER_COLOR = '#ff9a2e'
function computeScannerMarks() {
  if (!wando.alive) return []
  const w = window.innerWidth
  const h = window.innerHeight
  const focalPx = h / 2 / Math.tan((camera.fov * Math.PI) / 360)
  camera.getWorldDirection(_scanCamDir)
  const marks = []
  for (const unit of world.allAlive()) {
    if (unit.team !== TEAM.ENEMY || unit.kind !== 'hero') continue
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
      color: SCANNER_COLOR,
      label: `${unit.aiTreeKey === 'ace' ? 'ACE ' : ''}${Math.round(pos.distanceTo(wando.mesh.position))}m`,
    })
  }
  return marks
}

const showHitMarker = () => hud.showHitMarker()

// Lead indicator: the player's bolts take real time to arrive
// (PROJECTILE.player.speed — see projectiles.js), so a moving target has to
// be led. For the one moving enemy (hero or mob) nearest the crosshair,
// this projects where to aim — its intercept point for a bolt fired from
// the crosshair line right now, assuming it holds course — and hud.js draws
// a small pip there, tethered to the target. The pip turns solid when the
// crosshair line actually passes through the target's hit sphere at that
// point, i.e. "fire now and it lands if they don't turn". Purely a hint:
// nothing about the shot itself bends toward it.
const LEAD_MAX_SCREEN_FRAC = 0.28 // only targets near the crosshair (fraction of the shorter screen side)
const LEAD_MIN_SPEED = 0.5 // a parked/static target needs no lead
const _leadAim = new THREE.Vector3()
const _leadFrom = new THREE.Vector3()
const _leadPt = new THREE.Vector3()
const _leadCenter = new THREE.Vector3()
const _leadTmp = new THREE.Vector3()
const _leadProjA = new THREE.Vector3()
const _leadProjB = new THREE.Vector3()
function computeLeadIndicator() {
  if (!wando.alive || crash) return null
  const w = window.innerWidth
  const h = window.innerHeight
  const maxPx = Math.min(w, h) * LEAD_MAX_SCREEN_FRAC
  camera.getWorldDirection(_leadAim)
  // Same launch point manualAttack uses: the crosshair line at Wando's depth.
  const depth = _leadTmp.subVectors(wando.position, camera.position).dot(_leadAim)
  _leadFrom.copy(camera.position).addScaledVector(_leadAim, Math.max(0, depth))
  const speed = PROJECTILE.player.speed
  let best = null
  for (const unit of world.allAlive()) {
    if (unit.team !== TEAM.ENEMY || (unit.kind !== 'hero' && unit.kind !== 'mob')) continue
    if (!unit.velocity || unit.velocity.length() < LEAD_MIN_SPEED) continue
    hitCenterOf(unit, _leadCenter)
    if (_leadCenter.distanceTo(_leadFrom) > wando.attackRange) continue
    leadPoint(_leadFrom, unit, speed, _leadPt)
    if (_leadTmp.subVectors(_leadPt, camera.position).dot(_leadAim) <= camera.near) continue
    _leadProjB.copy(_leadPt).project(camera)
    const lx = (_leadProjB.x * 0.5 + 0.5) * w
    const ly = (-_leadProjB.y * 0.5 + 0.5) * h
    const offPx = Math.hypot(lx - w / 2, ly - h / 2)
    if (offPx > maxPx || (best && offPx >= best.offPx)) continue
    _leadProjA.copy(_leadCenter).project(camera)
    // Distance from the lead point to the crosshair line, vs. the target's
    // hit radius — "would a shot fired right now connect?"
    const along = _leadTmp.subVectors(_leadPt, _leadFrom).dot(_leadAim)
    const lateral = _leadTmp.addScaledVector(_leadAim, -along).length()
    best = {
      offPx,
      tx: (_leadProjA.x * 0.5 + 0.5) * w,
      ty: (-_leadProjA.y * 0.5 + 0.5) * h,
      lx,
      ly,
      onTarget: along > 0 && lateral <= effectiveHitRadius(unit),
    }
  }
  return best
}

function animate() {
  requestAnimationFrame(animate)
  const dt = Math.min(clock.getDelta(), 0.1)
  const now = performance.now()
  if (!shipChosen) {
    renderer.render(scene, camera)
    return
  }

  const frozen = isPlayerFrozen()
  wando.steer = steering.getSteer()
  firing = autoFire || keyFiring
  if (firing && wando.alive && !frozen && now >= wando.actionLockedUntil) {
    // Bolts travel (projectiles.js), so the hit marker pops when one
    // actually lands, not when the trigger is pulled.
    manualAttack(wando, world, now, getAimRay(), showHitMarker)
  }

  if (!world.matchOver) {
    world.update(dt, now, { playerFrozen: frozen })
  } else if (!matchOverShown) {
    matchOverShown = true
    hud.showMatchOver(world.winner === TEAM.ALLY)
  }

  // Dev-only AI debug panel — re-render every frame so the selected unit's
  // trace stays live (World.update just refreshed world.debugTrace above).
  if (debugMode && world.debugUnit) {
    hud.renderDebugUnit(world.debugUnit, world.treeFor(world.debugUnit), world.debugTrace)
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

  hud.setWandoHp(wando.hp, wando.maxHp, wando.baseMaxHp)
  // Base (level-only, see Hero.recomputeStats's baseStats) vs. total
  // (with equipped modules) — the panel shows "base + bonus". Before the
  // first recompute there are no modules, so base = current values.
  const statsOf = (s) => ({
    attack: s.damage,
    defense: s.defense,
    fireRate: 1000 / s.attackIntervalMs,
    speed: s.speed,
    stamina: s.maxHp,
  })
  const totalStats = statsOf(wando)
  hud.setPlayerStats(wando.baseStats ? statsOf(wando.baseStats) : totalStats, totalStats)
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
  hud.setRocketLocked(world.abilityTiers.rocket === 0)
  hud.setTurboLocked(world.abilityTiers.turbo === 0)
  hud.setShieldLocked(world.abilityTiers.shield === 0)
  hud.setAbilityTiers(world.abilityTiers, ABILITY_MAX_TIER)
  const rocketElapsed = now - wando.lastRocketAt
  hud.setRocketCooldown(Math.max(collisionLockFrac, 1 - rocketElapsed / effectiveRocketCooldown()))
  const turboElapsed = now - wando.lastTurboAt
  hud.setTurboCooldown(Math.max(0, 1 - turboElapsed / effectiveTurboCooldown()))
  const shieldElapsed = now - wando.lastShieldAt
  hud.setShieldCooldown(Math.max(0, 1 - shieldElapsed / effectiveShieldCooldown()))
  hud.setShieldActive(now < wando.damageReductionUntil)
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
  if (shopAvailable) {
    hud.updateShop(world.gold, world.equippedModules)
    hud.updateAbilities(world.abilityPoints, world.abilityTiers)
  }
  // Only touch the log DOM when something changed (a new entry or a
  // counter bump on the latest one) — see World.js's _pushLog.
  if (world.eventLogVersion !== loggedEventVersion) {
    hud.syncLog(world.eventLog)
    loggedEventVersion = world.eventLogVersion
  }
  // Per side: one [nearBase, nearMid] pair of HP fractions per lane, in
  // LANE_X order (left to right on screen). Towers are created lane by
  // lane in TOWER_Z order, so filtering by team + lane keeps that order.
  const towerStates = (team) =>
    LANE_X.map((_, lane) =>
      world.towers.filter((t) => t.team === team && t.lane === lane).map((t) => (t.alive ? t.hp / t.maxHp : 0))
    )
  hud.setTowerStates(towerStates(TEAM.ALLY), towerStates(TEAM.ENEMY))
  hud.setCrosshairVisible(!crash)
  hud.setTargetedWarning(world.towers.some((t) => t.alive && t.attackTarget === wando))
  hud.setRespawnCountdown(
    crash?.phase === 'grounded' ? Math.ceil((RESPAWN_MS - (now - crash.countdownStart)) / 1000) : null
  )

  hud.setScannerMarks(crash ? [] : computeScannerMarks())
  hud.setLeadIndicator(computeLeadIndicator())

  updateHealthBars([...world.towers, ...world.mobs, ...world.heroes.filter((h) => !h.isPlayer)], camera)

  renderer.render(scene, camera)
}

animate()

hud.restartButton.addEventListener('pointerdown', () => {
  window.location.reload()
})
