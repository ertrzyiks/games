// Aim forgiveness: hero-bolt splash on ground units/buildings, and the
// player's lock-on against enemy heroes (src/game/lockOn.js), run headless.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import { HERO_ROLES, TEAM, SPLASH, LOCK_ON } from '../src/config.js'
import { createLockOn } from '../src/game/lockOn.js'

const DT = 1 / 60

function setup() {
  const sim = new Simulation()
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })
  player.position.y = 10
  sim.addUnit(player)
  return { sim, player }
}

function run(sim, fromMs, ms) {
  let now = fromMs
  for (let t = 0; t < ms; t += DT * 1000) {
    now += DT * 1000
    sim.update(DT, now, { playerFrozen: true })
  }
  return now
}

// A bolt from straight above (0, 10, -10) into the ground at (0, 0, -10).
function boltIntoGround(sim, owner, damage) {
  sim.projectiles.fire({
    owner,
    origin: new THREE.Vector3(0, 10, -10),
    direction: new THREE.Vector3(0, -1, 0),
    speed: 110,
    radius: 0.6,
    maxRange: 30,
    damage,
  })
}

test('a hero bolt landing beside ground units splashes them, not heroes', () => {
  const { sim, player } = setup()
  const left = new Mob(TEAM.ENEMY, -2.2, -10)
  const right = new Mob(TEAM.ENEMY, 2.2, -10)
  const hero = new Hero(HERO_ROLES.VANGUARD, TEAM.ENEMY, 0, -12)
  hero.position.y = 1.5 // low, right by the impact
  for (const u of [left, right, hero]) sim.addUnit(u)
  boltIntoGround(sim, player, 20)
  run(sim, 0, 400)
  assert.equal(left.maxHp - left.hp, 20 * SPLASH.fraction)
  assert.equal(right.maxHp - right.hp, 20 * SPLASH.fraction)
  assert.equal(hero.hp, hero.maxHp, 'heroes are not in SPLASH.kinds')
})

test('a mob bolt does not splash', () => {
  const { sim } = setup()
  const shooter = new Mob(TEAM.ALLY, 0, 20)
  const target = new Mob(TEAM.ENEMY, 2.2, -10)
  sim.addUnit(shooter)
  sim.addUnit(target)
  boltIntoGround(sim, shooter, 20)
  run(sim, 0, 400)
  assert.equal(target.hp, target.maxHp)
})

// The chase camera main.js uses: behind and above, looking along the ship.
function chaseCamera(player) {
  const camera = new THREE.PerspectiveCamera(60, 0.5, 0.1, 1000)
  const forward = player.getForwardVector()
  camera.position.copy(player.position).addScaledVector(forward, -7)
  camera.position.y += 3
  camera.lookAt(camera.position.clone().add(forward))
  camera.updateMatrixWorld()
  return camera
}

function lockSetup() {
  const { sim, player } = setup()
  const enemy = new Hero(HERO_ROLES.VANGUARD, TEAM.ENEMY, 2, -40)
  enemy.position.y = 13 // level with the crosshair line
  sim.addUnit(enemy)
  enemy.velocity = new THREE.Vector3(5, 0, 0)
  const lockOn = createLockOn({ world: sim, hero: player, camera: chaseCamera(player) })
  return { sim, player, enemy, lockOn }
}

test('an enemy hero near the crosshair locks on and the ship steers toward its lead', () => {
  const { enemy, lockOn } = lockSetup()
  const steer = lockOn.update({ x: 0, y: 0 }, 0)
  assert.equal(lockOn.target, enemy)
  assert.ok(steer.x > 0, 'turns right, toward the target and its lead')
})

test('a strong, held stick input breaks the lock, and it does not snap back', () => {
  const { lockOn } = lockSetup()
  lockOn.update({ x: 0, y: 0 }, 0)
  const hard = { x: -1, y: 0 }
  lockOn.update(hard, 10)
  assert.ok(lockOn.target, 'a brief flick is not enough')
  const steer = lockOn.update(hard, 10 + LOCK_ON.breakHoldMs)
  assert.equal(lockOn.target, null)
  assert.deepEqual(steer, hard, 'the player has the stick back')
  lockOn.update({ x: 0, y: 0 }, 20 + LOCK_ON.breakHoldMs)
  assert.equal(lockOn.target, null, 'the same target cannot re-lock right away')
})

test('a small stick input only nudges the lock', () => {
  const { lockOn } = lockSetup()
  lockOn.update({ x: 0, y: 0 }, 0)
  lockOn.update({ x: -0.3, y: 0 }, 1000)
  assert.ok(lockOn.target)
})

test('the lock drops once the target is too far off the nose to follow', () => {
  const { enemy, lockOn } = lockSetup()
  lockOn.update({ x: 0, y: 0 }, 0)
  enemy.position.x = 40 // ~45 degrees off
  lockOn.update({ x: 0, y: 0 }, 16)
  assert.equal(lockOn.target, null)
})
