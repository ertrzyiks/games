import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { HERO_ROLES, TEAM } from '../src/config.js'
import { buildHudModel, damageBearingDeg } from '../src/hud/viewModel.js'

function setup() {
  const sim = new Simulation()
  sim.buildMap()
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })
  sim.spawnHeroes({ player })
  return { sim, player }
}

test('the HUD model reflects the player hero and the map', () => {
  const { sim, player } = setup()
  const m = buildHudModel(sim, player, 100_000)
  assert.equal(m.hp, player.maxHp)
  assert.deepEqual(m.baseHp, { ally: 1, enemy: 1 })
  assert.equal(m.towers.ally.length, 3)
  assert.deepEqual(m.towers.ally[0], [1, 1])
  // The player starts with every special locked (tier 0).
  assert.deepEqual(m.locked, { rocket: true, turbo: true, shield: true })
  assert.equal(m.matchOver, null)
})

test('cooldowns run from 1 (just used) to 0 (ready)', () => {
  const { sim, player } = setup()
  player.lastAttackAt = 1000
  assert.equal(buildHudModel(sim, player, 1000).cooldowns.fire, 1)
  assert.equal(buildHudModel(sim, player, 1000 + player.attackIntervalMs).cooldowns.fire, 0)
  // A collision lockout pins the gun at "fully on cooldown".
  player.actionLockedUntil = 1_000_000
  assert.equal(buildHudModel(sim, player, 500_000).cooldowns.fire, 1)
})

test('a destroyed tower reads as 0', () => {
  const { sim, player } = setup()
  const tower = sim.towers.find((t) => t.team === TEAM.ENEMY && t.lane === 2)
  tower.alive = false
  const lane = buildHudModel(sim, player, 0).towers.enemy[2]
  assert.ok(lane.includes(0))
})

test('damage bearing is relative to the hero heading', () => {
  const hero = { position: { x: 0, z: 0 }, yaw: 0, lastDamagedBy: { position: { x: 10, z: 0 } } }
  assert.equal(Math.round(damageBearingDeg(hero)), 90) // to the right of a -Z heading
  hero.yaw = Math.PI / 2 // now facing +X
  assert.equal(Math.round(damageBearingDeg(hero)), 0)
  assert.equal(damageBearingDeg({ ...hero, lastDamagedBy: null }), null)
})
