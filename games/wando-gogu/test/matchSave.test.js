import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import { Loadout } from '../src/sim/Loadout.js'
import { HERO_ROLES, TEAM, INVENTORY_SIZE } from '../src/config.js'
import { seedRandom } from '../src/rng.js'
import { defaultAssignments } from './helpers.js'

// A saved match (Simulation.toSave) is plain JSON that restoreSave turns
// back into the same match — the basis for surviving a page reload.

const DT = 0.05
const DT_MS = 50

function newMatch(seed, { player } = {}) {
  seedRandom(seed)
  const sim = new Simulation({ trees: defaultAssignments() })
  sim.buildMap()
  sim.spawnHeroes({ player })
  return sim
}

function run(sim, ticks, now) {
  for (let i = 0; i < ticks; i++) {
    sim.update(DT, now)
    now += DT_MS
  }
  return now
}

// What a page reload does to the data: through JSON and back.
function throughJson(data) {
  return JSON.parse(JSON.stringify(data))
}

function restored(data) {
  return new Simulation({ trees: defaultAssignments() }).restoreSave(throughJson(data))
}

test('a restored match saves back to exactly the same data', () => {
  const sim = newMatch(11)
  run(sim, 800, 0) // 40s: mobs out, units hurt and dying, shots in flight
  const saved = sim.toSave()
  assert.ok(saved.units.some((u) => u.kind === 'mob'), 'mobs should be on the field')
  assert.ok(saved.projectiles.length > 0, 'shots should be in flight')
  assert.equal(JSON.stringify(restored(saved).toSave()), JSON.stringify(saved))
})

test('a restored match plays on exactly as the original would have', () => {
  const sim = newMatch(23)
  let now = run(sim, 400, 0)
  // Wait for a moment when every shot in flight can be saved (no rockets
  // mid-air), so nothing is dropped and the two runs can match exactly.
  while (sim.toSave().projectiles.length !== sim.projectiles.active.length) now = run(sim, 1, now)
  const saved = throughJson(sim.toSave())

  run(sim, 600, now)
  const original = JSON.stringify(sim.toSave())

  const copy = restored(saved)
  run(copy, 600, now)
  assert.equal(JSON.stringify(copy.toSave()), original)
})

test("the player's ship, loadout and stats come back", () => {
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 30, { isPlayer: true })
  const sim = newMatch(5, { player })
  player.applyShipArchetype('armor')
  player.loadout.gold = 5000
  player.addXp(2000)
  player.loadout.spendAbilityPoint('slot1')
  sim.buyModule(player, 'cannon_mk1')
  sim.buyModule(player, 'hp_composite')
  player.hp -= 25

  const copy = restored(sim.toSave())
  const back = copy.heroes.find((h) => h.isPlayer)
  assert.equal(copy.player ?? back, back)
  assert.equal(back.shipFamilyId, 'armor')
  assert.equal(back.kit.id, player.kit.id)
  assert.equal(back.aiTree, undefined, 'the player still has no tree')
  assert.deepEqual(back.loadout.toSave(), player.loadout.toSave())
  for (const stat of ['damage', 'speed', 'maxHp', 'defense', 'hp', 'attackIntervalMs']) {
    assert.equal(back[stat], player[stat], stat)
  }
  assert.ok(back.loadout.isUnlocked('slot1'))
  assert.ok(!back.loadout.isUnlocked('slot2'))
})

test('dead units stay dead, and references come back as the same units', () => {
  const sim = newMatch(3)
  const [tower] = sim.towers
  const hero = sim.heroes.find((h) => h.team !== tower.team)
  tower.takeDamage(tower.hp, hero, 0, { ignoreGuard: true })
  assert.equal(tower.alive, false)
  hero.currentTarget = tower

  const copy = restored(sim.toSave())
  const tower2 = copy.unitById(tower.id)
  const hero2 = copy.unitById(hero.id)
  assert.equal(tower2.alive, false)
  assert.equal(tower2.mesh.visible, true, 'World hides it behind rubble, not the sim')
  assert.equal(tower2.lastDamagedBy, hero2)
  assert.equal(hero2.currentTarget, tower2)
  assert.equal(copy.unitById(tower2.guardedBy?.id ?? -1), tower2.guardedBy ?? null)
  // Guards point at the restored towers, not the old ones.
  for (const t of copy.towers) if (t.guardedBy) assert.ok(copy.towers.includes(t.guardedBy))
})

test('a reference to a mob that has left the match is saved as nothing', () => {
  const sim = new Simulation({ laneIndices: [] })
  const hero = sim.addUnit(new Hero(HERO_ROLES.MARKSMAN, TEAM.ALLY, 0, 0))
  const mob = sim.addUnit(new Mob(TEAM.ENEMY, 0, 5))
  hero.takeDamage(10, mob, 0)
  mob.takeDamage(mob.hp, hero, 0)
  sim.update(DT, 0) // the dead mob is cleaned up
  const data = sim.toSave()
  assert.equal(data.units.find((u) => u.id === hero.id).lastDamagedBy, null)
})

test('a unit whose tree is gone from the match gets a fresh one', () => {
  const sim = newMatch(9)
  const data = throughJson(sim.toSave())
  for (const u of data.units) if (u.aiTree) u.aiTree = 'tree-that-was-deleted'
  const copy = new Simulation({ trees: defaultAssignments() }).restoreSave(data)
  for (const unit of [...copy.heroes, ...copy.towers]) assert.ok(unit.aiTree, `${unit.kind} ${unit.id} has a tree`)
})

test('restoring into a match that already has units is refused', () => {
  const sim = newMatch(1)
  assert.throws(() => sim.restoreSave(sim.toSave()), /empty match/)
})

test('a loadout refunds modules that no longer exist or no longer fit', () => {
  const loadout = new Loadout()
  const modules = [{ id: 'cannon_mk1', paid: 250 }, { id: 'module-removed-since', paid: 400 }, null]
  while (modules.length < INVENTORY_SIZE + 2) modules.push({ id: 'armor_mk1', paid: 250 })
  loadout.restoreSave({ gold: 100, xp: 0, level: 99, abilityPoints: 0, abilityTiers: { slot1: 9, gone: 2 }, modules })
  assert.equal(loadout.modules.length, INVENTORY_SIZE)
  assert.equal(loadout.modules[0].def.id, 'cannon_mk1')
  // The removed module and the overflow past the last slot are refunded.
  assert.equal(loadout.modules.filter(Boolean).length, INVENTORY_SIZE - 1)
  assert.equal(loadout.gold, 100 + 400 + 250)
  assert.ok(loadout.level >= 1 && loadout.level < 99)
  assert.ok(!('gone' in loadout.abilityTiers))
  assert.ok(loadout.abilityTiers.slot1 <= 3)
})
