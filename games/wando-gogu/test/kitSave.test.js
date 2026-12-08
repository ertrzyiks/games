import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { createKit, KIT_IDS } from '../src/specials/index.js'
import { steerToward } from '../src/ai.js'
import { HERO_ROLES, TEAM, SPECIAL_SLOTS, ABILITY_MAX_TIER, otherTeam } from '../src/config.js'
import { seedRandom } from '../src/rng.js'
import { defaultAssignments } from './helpers.js'

// Every special kit's own state (charge meters, hornets, bombs, locks...)
// survives a save: a match saved mid-fight, with the kit busy, plays on
// exactly as it would have.

const DT = 0.05
const DT_MS = 50

// A scripted pilot: flies at the enemy base, fires the gun in bursts and
// uses every special the moment it's ready, on the nearest enemy. Only
// reads the match, so the same match always gets the same inputs.
function tick(sim, now) {
  const hero = sim.heroes.find((h) => h.isPlayer)
  if (!hero.alive && now >= hero.deadUntil) hero.respawn(now) // pilotCamera's job in the live game
  if (hero.alive) {
    steerToward(hero, sim.strongholds[otherTeam(hero.team)].position)
    if (Math.round(now / DT_MS) % 80 < 25) sim.fireGun(hero, now, null)
    const target = sim.nearestEnemyInRadius(hero, 60)
    for (const slot of SPECIAL_SLOTS) sim.useSpecial(hero, slot, now, { target })
  }
  sim.update(DT, now)
  return now + DT_MS
}

function run(sim, ticks, now) {
  for (let i = 0; i < ticks; i++) now = tick(sim, now)
  return now
}

function newMatch(familyId) {
  seedRandom(1234)
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 40, { isPlayer: true })
  const sim = new Simulation({ trees: defaultAssignments() })
  sim.buildMap()
  sim.spawnHeroes({ player })
  player.applyShipArchetype(familyId)
  for (const slot of SPECIAL_SLOTS) player.loadout.abilityTiers[slot] = ABILITY_MAX_TIER
  return { sim, player }
}

const throughJson = (data) => JSON.parse(JSON.stringify(data))
const restored = (data) => new Simulation({ trees: defaultAssignments() }).restoreSave(throughJson(data))

// A kit's state as it is fresh off the ship picker.
function freshKitState(familyId) {
  return JSON.stringify(createKit(familyId, new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })).toSave(() => null))
}

test('every kit but the standard one can save its state', () => {
  for (const id of KIT_IDS) {
    const kit = createKit(id, new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0))
    if (id === 'standard') continue
    assert.equal(typeof kit.toSave, 'function', `${id} has toSave`)
    assert.equal(typeof kit.restoreSave, 'function', `${id} has restoreSave`)
  }
})

for (const familyId of KIT_IDS.filter((id) => id !== 'standard')) {
  test(`${familyId}: a match saved mid-fight plays on exactly as it would have`, () => {
    const { sim, player } = newMatch(familyId)
    assert.equal(player.kit.id, familyId)
    let now = run(sim, 300, 0)

    // Save at a moment when the kit has something going on and every shot
    // in flight can be written down (nothing dropped), so the runs can match.
    const fresh = freshKitState(familyId)
    const busy = () => JSON.stringify(player.kit.toSave((u) => sim.refOf(u))) !== fresh
    const nothingDropped = () => sim.toSave().projectiles.length === sim.projectiles.active.length
    let waited = 0
    while (!(busy() && nothingDropped()) && waited++ < 4000) now = tick(sim, now)
    assert.ok(busy() && nothingDropped(), 'found a moment to save')

    const saved = throughJson(sim.toSave())
    const heroSave = saved.units.find((u) => u.isPlayer)
    assert.equal(heroSave.kit.id, familyId)
    assert.notEqual(JSON.stringify(heroSave.kit.state), fresh, 'the kit was mid-something')

    // Restoring and saving again changes nothing...
    assert.equal(JSON.stringify(restored(saved).toSave()), JSON.stringify(saved))

    // ...and the restored match plays on exactly like the original.
    run(sim, 400, now)
    const copy = restored(saved)
    run(copy, 400, now)
    assert.equal(JSON.stringify(copy.toSave()), JSON.stringify(sim.toSave()))
  })
}

// Whether a saved value shows the kit actually doing something (not a
// default: null, 0, false, empty list, or a list/object of only those).
function active(value) {
  if (Array.isArray(value)) return value.some(active)
  if (value && typeof value === 'object') return Object.values(value).some(active)
  return value !== null && value !== 0 && value !== false
}

for (const familyId of KIT_IDS.filter((id) => id !== 'standard')) {
  test(`${familyId}: its state round-trips on every tick of a fight, and every part of it gets used`, () => {
    const { sim, player } = newMatch(familyId)
    const ref = (u) => sim.refOf(u)
    const restoreInto = { unitById: (id) => sim.unitById(id), world: sim }
    const used = new Set()
    function check(label) {
      const saved = JSON.stringify(player.kit.toSave(ref))
      const copy = createKit(familyId, player)
      copy.restoreSave(JSON.parse(saved), restoreInto)
      assert.equal(JSON.stringify(copy.toSave(ref)), saved, label)
      for (const [key, value] of Object.entries(JSON.parse(saved))) if (active(value)) used.add(key)
    }
    check('right after the ship pick') // e.g. Wingman's wing not yet spawned
    let now = 0
    for (let i = 0; i < 2400; i++) {
      now = tick(sim, now)
      check(`tick ${i}`)
    }
    const keys = Object.keys(player.kit.toSave(ref))
    assert.deepEqual(keys.filter((k) => !used.has(k)), [], 'parts of the state never exercised')
  })
}

test("a kit's state is dropped, not misapplied, when the ship now gets a different kit", () => {
  const { sim } = newMatch('armor')
  run(sim, 200, 0)
  const data = throughJson(sim.toSave())
  const heroSave = data.units.find((u) => u.isPlayer)
  heroSave.kit.id = 'some-older-kit'
  const copy = new Simulation({ trees: defaultAssignments() }).restoreSave(data)
  const hero = copy.heroes.find((h) => h.isPlayer)
  assert.equal(JSON.stringify(hero.kit.toSave(() => null)), freshKitState('armor'))
})
