import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import { Stronghold } from '../src/entities/Stronghold.js'
import { HERO_ROLES, TEAM, XP_FOR_MOB_KILL, BASE_REPAIR_PER_SEC, SHOP_RADIUS } from '../src/config.js'

test('the standard map has a base and two guarded towers per lane per side', () => {
  const sim = new Simulation()
  sim.buildMap()
  sim.spawnHeroes()
  assert.equal(Object.keys(sim.strongholds).length, 2)
  assert.equal(sim.towers.length, 12)
  assert.equal(sim.towers.filter((t) => t.guardedBy).length, 6)
  assert.equal(sim.heroes.length, 6)
  assert.equal(sim.heroes.filter((h) => h.aiTreeKey === 'ace').length, 2)
})

test('a player passed to spawnHeroes takes the ally roamer slot and gets no tree', () => {
  const sim = new Simulation({ trees: Simulation.sameTreesForBothTeams({ hero: [{ id: 'x', type: 'all' }] }) })
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })
  sim.spawnHeroes({ player })
  assert.equal(sim.heroes.filter((h) => h.team === TEAM.ALLY).length, 3)
  assert.equal(player.aiTree, undefined)
  assert.ok(sim.heroes.filter((h) => !h.isPlayer).every((h) => h.aiTree))
})

test('an AI hero earns XP for the mob it kills', () => {
  const sim = new Simulation()
  const hero = sim.addUnit(new Hero(HERO_ROLES.MARKSMAN, TEAM.ALLY, 0, 0))
  const mob = sim.addUnit(new Mob(TEAM.ENEMY, 0, 5))
  mob.takeDamage(mob.hp, hero, 0)
  assert.equal(hero.xp, XP_FOR_MOB_KILL)
})

test('queries ignore allies, the dead, and units out of range', () => {
  const sim = new Simulation()
  const me = sim.addUnit(new Mob(TEAM.ALLY, 0, 0))
  sim.addUnit(new Mob(TEAM.ALLY, 1, 0))
  const near = sim.addUnit(new Mob(TEAM.ENEMY, 3, 0))
  const dead = sim.addUnit(new Mob(TEAM.ENEMY, 2, 0))
  dead.alive = false
  sim.addUnit(new Mob(TEAM.ENEMY, 50, 0))
  assert.equal(sim.nearestEnemyInRadius(me, 10), near)
  assert.equal(sim.unitsInRadius(me.position, 10, TEAM.ENEMY).length, 1)
})

test('a hero inside its own base dome is repaired gradually, not outside it', () => {
  const sim = new Simulation({ laneIndices: [] })
  sim.addUnit(new Stronghold(TEAM.ALLY))
  const base = sim.strongholds[TEAM.ALLY]
  const hero = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, base.position.z)
  hero.position.y = base.position.y + 8
  hero.aiTree = null
  sim.addUnit(hero)
  hero.hp = hero.maxHp / 2

  sim.update(1, 1000)
  assert.ok(Math.abs(hero.hp - hero.maxHp * (0.5 + BASE_REPAIR_PER_SEC)) < 1e-6, 'one second of repair')
  assert.equal(hero.repairing, true)
  sim.update(20, 21000)
  assert.equal(hero.hp, hero.maxHp, 'capped at full')
  sim.update(0.1, 21100)
  assert.equal(hero.repairing, false, 'nothing to repair at full hull')

  hero.hp = hero.maxHp / 2
  hero.position.z = base.position.z + SHOP_RADIUS * (base.position.z > 0 ? -2 : 2)
  sim.update(1, 22000)
  assert.equal(hero.hp, hero.maxHp / 2, 'no repair outside the dome')
})
