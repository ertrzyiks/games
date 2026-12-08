import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import {
  HERO_ROLES,
  TEAM,
  BASE_Z,
  ROCKET_COOLDOWN_MS,
  GOLD_FOR_MOB_KILL,
  BOT_HERO_MIN_SPEED,
  WANDO_DAMAGE,
  WANDO_SPEED,
  xpForLevel,
  INVENTORY_SIZE,
  MODULE_CATALOG,
  MODULE_MAX_OWNED,
} from '../src/config.js'

function setup() {
  const sim = new Simulation()
  sim.buildMap()
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, BASE_Z[TEAM.ALLY], { isPlayer: true })
  sim.spawnHeroes({ player })
  return { sim, player }
}

test('the player starts on Wando stats and levels up through the same loadout as AI heroes', () => {
  const { player } = setup()
  assert.equal(player.damage, WANDO_DAMAGE)
  assert.equal(player.speed, WANDO_SPEED)
  player.addXp(xpForLevel(1))
  assert.equal(player.level, 2)
  assert.equal(player.loadout.abilityPoints, 1)
  assert.ok(player.damage > WANDO_DAMAGE)
})

test("the player's specials stay locked until an ability point unlocks them", () => {
  const { sim, player } = setup()
  assert.equal(sim.useSpecial(player, 'turbo', 0), false)
  player.addXp(xpForLevel(1))
  assert.equal(sim.spendAbilityPoint(player, 'slot2').ok, true)
  assert.equal(sim.useSpecial(player, 'turbo', 0), true)
  assert.equal(sim.useSpecial(player, 'turbo', 1), false, 'now on cooldown')
})

test('AI heroes need no unlock and keep their tree cooldown at tier 0', () => {
  const { sim } = setup()
  const bot = sim.heroes.find((h) => !h.isPlayer)
  assert.equal(sim.specialCooldownMs(bot, 'rocket', 6000), 6000)
  assert.equal(sim.useSpecial(bot, 'turbo', 0, { baseCooldownMs: 7000 }), true)
})

test('higher tiers and the Cooldown Coil shorten special cooldowns', () => {
  const { sim, player } = setup()
  player.loadout.abilityTiers.slot1 = 3
  const tiered = sim.specialCooldownMs(player, 'rocket')
  assert.ok(tiered < ROCKET_COOLDOWN_MS)
  player.loadout.gold = 1000
  assert.equal(sim.buyModule(player, 'utility_cooldown').ok, true)
  assert.ok(sim.specialCooldownMs(player, 'rocket') < tiered)
})

test('the shop only sells at your own base, or while dead', () => {
  const { sim, player } = setup()
  player.loadout.gold = 1000
  player.position.z = 0 // mid-map
  assert.deepEqual(sim.buyModule(player, 'cannon_mk1'), { ok: false, reason: 'not at base' })
  player.position.z = BASE_Z[TEAM.ALLY]
  assert.equal(sim.buyModule(player, 'cannon_mk1').ok, true)
  assert.equal(player.damage, WANDO_DAMAGE + 8)
  assert.equal(player.loadout.gold, 1000 - MODULE_CATALOG.find((m) => m.id === 'cannon_mk1').cost)
})

test('kills pay gold to whichever hero lands them, player or AI', () => {
  const { sim, player } = setup()
  const bot = sim.heroes.find((h) => !h.isPlayer && h.team === TEAM.ALLY)
  const a = sim.addUnit(new Mob(TEAM.ENEMY, 50, 0))
  const b = sim.addUnit(new Mob(TEAM.ENEMY, -50, 0))
  a.takeDamage(a.hp, player, 0)
  b.takeDamage(b.hp, bot, 0)
  assert.equal(player.loadout.gold, GOLD_FOR_MOB_KILL)
  assert.equal(bot.loadout.gold, GOLD_FOR_MOB_KILL)
})

test('an AI hero keeps its minimum flying speed after levelling up', () => {
  const sentinel = new Hero(HERO_ROLES.SENTINEL, TEAM.ENEMY, 0, 0)
  assert.equal(sentinel.speed, BOT_HERO_MIN_SPEED)
  sentinel.addXp(xpForLevel(1))
  assert.ok(sentinel.speed > BOT_HERO_MIN_SPEED)
})

test('equipment is a flat list: any module in any slot, buying stops when full', () => {
  const { sim, player } = setup()
  player.loadout.gold = 100000
  const small = ['cannon_mk1', 'reactor_mk1', 'armor_mk1']
  for (let i = 0; i < INVENTORY_SIZE; i++) assert.equal(sim.buyModule(player, small[i % 3]).ok, true)
  assert.equal(player.damage, WANDO_DAMAGE + 8 * 3, 'small items stack')
  const gold = player.loadout.gold
  assert.deepEqual(sim.buyModule(player, 'engine_mk1'), { ok: false, reason: 'inventory full' })
  assert.equal(player.loadout.gold, gold, 'nothing charged')
  assert.equal(sim.buyModule(player, 'tome_xp').ok, true, 'consumables need no slot')
})

test('top items are one per ship; smaller ones stack up to the limit', () => {
  const { sim, player } = setup()
  player.loadout.gold = 100000
  assert.equal(sim.buyModule(player, 'cannon_mk2').ok, true)
  assert.deepEqual(sim.buyModule(player, 'cannon_mk2'), { ok: false, reason: 'limit reached' })
  for (let i = 0; i < MODULE_MAX_OWNED; i++) assert.equal(sim.buyModule(player, 'utility_hullpatch').ok, true)
  assert.deepEqual(sim.buyModule(player, 'utility_hullpatch'), { ok: false, reason: 'limit reached' })
  sim.sellModule(player, 0)
  assert.equal(sim.buyModule(player, 'cannon_mk2').ok, true, 'selling frees the limit again')
})

test('selling a module frees its slot and refunds half what was paid', () => {
  const { sim, player } = setup()
  const cost = MODULE_CATALOG.find((m) => m.id === 'cannon_mk2').cost
  player.loadout.gold = cost
  assert.equal(sim.buyModule(player, 'cannon_mk2').ok, true)
  assert.equal(player.damage, WANDO_DAMAGE + 18)
  assert.deepEqual(sim.sellModule(player, 0), { ok: true, gold: Math.floor(cost / 2) })
  assert.equal(player.loadout.gold, Math.floor(cost / 2))
  assert.equal(player.loadout.modules[0], null)
  assert.equal(player.damage, WANDO_DAMAGE)
  assert.equal(sim.sellModule(player, 0).ok, false, 'nothing left to sell')
  player.position.z = 0
  assert.deepEqual(sim.sellModule(player, 0), { ok: false, reason: 'not at base' })
})
