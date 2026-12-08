import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import { Stronghold } from '../src/entities/Stronghold.js'
import { HERO_ROLES, TEAM } from '../src/config.js'
import { seedRandom } from '../src/rng.js'
import { defaultAssignments } from './helpers.js'

// Unit ids are how a saved match writes down references between units
// (targets, killers, projectile owners): refOf(unit) -> id, unitById(id) -> unit.

test('every unit in a match gets its own id and can be looked up by it', () => {
  const sim = new Simulation()
  sim.buildMap()
  sim.spawnHeroes()
  const units = sim.allAlive()
  const ids = units.map((u) => u.id)
  assert.equal(new Set(ids).size, units.length)
  assert.ok(ids.every((id) => Number.isInteger(id) && id >= 1))
  for (const unit of units) {
    assert.equal(sim.unitById(unit.id), unit)
    assert.equal(sim.refOf(unit), unit.id)
  }
})

test('refOf and unitById map nothing to nothing', () => {
  const sim = new Simulation()
  assert.equal(sim.refOf(null), null)
  assert.equal(sim.refOf(undefined), null)
  assert.equal(sim.unitById(null), null)
  assert.equal(sim.unitById(999), null)
})

test('a unit from another match has no ref here', () => {
  const sim = new Simulation()
  const other = new Simulation()
  const stranger = other.addUnit(new Mob(TEAM.ENEMY, 0, 0))
  sim.addUnit(new Mob(TEAM.ENEMY, 0, 0)) // same id number as `stranger`
  assert.equal(sim.refOf(stranger), null)
})

test('a cleaned-up mob leaves the id map; dead heroes stay in it', () => {
  const sim = new Simulation({ laneIndices: [] })
  const mob = sim.addUnit(new Mob(TEAM.ENEMY, 0, 0))
  const hero = sim.addUnit(new Hero(HERO_ROLES.MARKSMAN, TEAM.ALLY, 0, 10))
  mob.takeDamage(mob.hp, hero, 0)
  hero.takeDamage(hero.hp, null, 0)
  sim.update(0.016, 16)
  assert.equal(sim.unitById(mob.id), null)
  assert.equal(sim.refOf(mob), null)
  assert.equal(sim.refOf(hero), hero.id)
})

test('a replaced stronghold leaves the id map', () => {
  const sim = new Simulation({ laneIndices: [] })
  const first = sim.addUnit(new Stronghold(TEAM.ALLY))
  const second = sim.addUnit(new Stronghold(TEAM.ALLY))
  assert.equal(sim.unitById(first.id), null)
  assert.equal(sim.unitById(second.id), second)
})

test('a unit that already has an id keeps it, and new ids continue past it', () => {
  const sim = new Simulation()
  const restored = new Mob(TEAM.ENEMY, 0, 0)
  restored.id = 40
  sim.addUnit(restored)
  assert.equal(restored.id, 40)
  assert.equal(sim.unitById(40), restored)
  assert.equal(sim.addUnit(new Mob(TEAM.ENEMY, 0, 0)).id, 41)
})

test('an id already in the match, or not a positive integer, is refused', () => {
  const sim = new Simulation()
  const first = sim.addUnit(new Mob(TEAM.ENEMY, 0, 0))
  const clash = new Mob(TEAM.ENEMY, 0, 0)
  clash.id = first.id
  assert.throws(() => sim.addUnit(clash), /already in this match/)
  for (const bad of [0, -1, 1.5, '3']) {
    const unit = new Mob(TEAM.ENEMY, 0, 0)
    unit.id = bad
    assert.throws(() => sim.addUnit(unit), /invalid unit id/)
  }
})

test('over a whole match, every unit reference is either in the match or a cleaned-up mob', () => {
  seedRandom(7)
  const sim = new Simulation({ trees: defaultAssignments() })
  sim.buildMap()
  sim.spawnHeroes()
  const seenIds = new Set()
  let now = 0
  for (let tick = 0; tick < 1500; tick++) {
    sim.update(0.05, now)
    now += 50
    for (const unit of sim.allAlive()) {
      seenIds.add(unit.id)
      for (const ref of [unit.lastDamagedBy, unit.currentTarget, unit.attackTarget]) {
        if (!ref) continue
        if (sim.refOf(ref) === null) {
          assert.equal(ref.kind, 'mob', `a ${ref.kind} reference lost its id`)
          assert.equal(ref.alive, false)
        }
      }
    }
  }
  // Mobs spawned and died along the way, and no id was ever reused.
  assert.ok(sim._nextUnitId - 1 >= seenIds.size)
  assert.ok(seenIds.size > sim.allAlive().length, 'the match should have spawned and lost mobs')
})
