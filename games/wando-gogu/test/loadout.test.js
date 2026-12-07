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
  assert.equal(sim.spendAbilityPoint(player, 'turbo').ok, true)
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
  player.loadout.abilityTiers.rocket = 3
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
  assert.equal(player.loadout.gold, 850)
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
