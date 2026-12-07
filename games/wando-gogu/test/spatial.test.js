import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { SpatialGrid } from '../src/sim/SpatialGrid.js'
import { nearestEnemyInRadius, unitsInRadius } from '../src/sim/queries.js'
import { seedRandom } from '../src/rng.js'
import { defaultAssignments } from './helpers.js'

test('the grid returns every unit in the cells around a point', () => {
  const grid = new SpatialGrid(4)
  const at = (x, z) => ({ alive: true, position: { x, z } })
  const units = [at(0, 0), at(3.9, 3.9), at(-0.1, 0), at(9, 9), at(-20, 5)]
  grid.rebuild(units)
  const found = grid.query(0, 0, 1, [])
  assert.ok(found.includes(units[0]) && found.includes(units[2]))
  assert.ok(!found.includes(units[4]))
  grid.rebuild([units[4]])
  assert.deepEqual(grid.query(-20, 5, 0.5, []), [units[4]])
})

// Runs a full match where every grid-backed query is checked against a
// scan of every unit — the grid (with its movement slack) must never miss
// anything a full scan would find.
test('grid-backed queries match a full scan over a whole match', () => {
  let checks = 0
  class CheckedSim extends Simulation {
    nearestEnemyInRadius(unit, radius, unitType, attackingKind, hpBelowPct) {
      const fast = super.nearestEnemyInRadius(unit, radius, unitType, attackingKind, hpBelowPct)
      const slow = nearestEnemyInRadius(this.allAlive(), unit, radius, unitType, attackingKind, hpBelowPct)
      checks++
      // Equal-distance ties may resolve to a different unit; the distance can't differ.
      if (fast !== slow) assert.equal(fast && unit.distanceTo(fast), slow && unit.distanceTo(slow))
      return fast
    }
    unitsInRadius(position, radius, team) {
      const fast = super.unitsInRadius(position, radius, team)
      const slow = unitsInRadius(this.allAlive(), position, radius, team)
      assert.equal(new Set(fast).size, slow.length)
      return fast
    }
  }
  seedRandom(7)
  const sim = new CheckedSim({ trees: defaultAssignments() })
  sim.buildMap()
  sim.spawnHeroes()
  let now = 0
  const dt = 1 / 30
  let maxMobs = 0
  for (let i = 0; i < 30 * 90 && !sim.matchOver; i++) {
    now += dt * 1000
    sim.update(dt, now)
    maxMobs = Math.max(maxMobs, sim.mobs.length)
  }
  assert.ok(checks > 1000, `only ${checks} queries ran`)
  assert.ok(maxMobs > 10, `only ${maxMobs} mobs at once`)
})
