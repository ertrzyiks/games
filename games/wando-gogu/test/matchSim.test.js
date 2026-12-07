import { test } from 'node:test'
import assert from 'node:assert/strict'
import { simulateMatch } from '../src/aiTrees/matchSim.js'
import { defaultAssignments, QUICK_MATCH } from './helpers.js'

test('a headless match runs and both sides fight', () => {
  const result = simulateMatch({ ...QUICK_MATCH, assignments: defaultAssignments() })
  assert.ok(result.ticks > 0)
  assert.ok(result.kills.ally.total + result.kills.enemy.total > 0, 'someone should die in 30s')
  assert.ok(result.shots.fired.mob > 0, 'mobs should shoot')
})

test('the same seed replays the same match', () => {
  const run = () => simulateMatch({ ...QUICK_MATCH, assignments: defaultAssignments(), seed: 1234 })
  const a = run()
  const b = run()
  assert.equal(a.seed, 1234)
  assert.deepEqual(b, a)
})

test('AI heroes level up from kills, as in the live game', () => {
  const result = simulateMatch({ ...QUICK_MATCH, assignments: defaultAssignments(), seed: 1234 })
  assert.ok(result.heroStats.some((h) => h.level > 1), 'at least one hero should level up in 30s')
})
