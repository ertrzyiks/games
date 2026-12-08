// The ships' special-attack kits (src/specials/), run headless.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { Simulation } from '../src/sim/Simulation.js'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import { HERO_ROLES, TEAM, SPECIAL_SLOTS, MODULE_CATALOG } from '../src/config.js'
import { BASTION } from '../src/specials/bastion.js'
import { MISSILE_BOAT } from '../src/specials/missileBoat.js'
import { LANCER } from '../src/specials/lancer.js'
import { WINGMAN } from '../src/specials/wingman.js'

const DT = 1 / 60

// A bare sim (no map, no trees) with the player flying the `ship` kit,
// every slot unlocked, at (0, 10, 0) facing -Z.
function setup(ship) {
  const sim = new Simulation()
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })
  player.position.y = 10
  sim.addUnit(player)
  player.applyShipArchetype(ship)
  for (const slot of SPECIAL_SLOTS) player.loadout.abilityTiers[slot] = 1
  return { sim, player }
}

function enemyHero(sim, x, y, z) {
  const hero = new Hero(HERO_ROLES.VANGUARD, TEAM.ENEMY, x, z)
  hero.position.y = y
  sim.addUnit(hero)
  return hero
}

function run(sim, fromMs, ms, options) {
  let now = fromMs
  for (let t = 0; t < ms; t += DT * 1000) {
    now += DT * 1000
    sim.update(DT, now, options)
  }
  return now
}

test('picking a ship swaps in its kit; bots keep the standard one', () => {
  const { sim, player } = setup('armor')
  assert.equal(player.kit.id, 'armor')
  const bot = enemyHero(sim, 0, 10, -50)
  assert.equal(bot.kit.id, 'standard')
  assert.equal(sim.specialSlot(bot, 'rocket'), 'slot1', 'bot trees still name rocket/turbo')
})

test('Hardlight Shield soaks hits into the reactor; Nova spends it and shatters the shield', () => {
  const { sim, player } = setup('armor')
  const shooter = enemyHero(sim, 0, 10, -40)
  assert.equal(sim.useSpecial(player, 'slot1', 0), true)
  sim.projectiles.fire({
    owner: shooter,
    origin: new THREE.Vector3(0, 10, -20),
    direction: new THREE.Vector3(0, 0, 1),
    speed: 55,
    maxRange: 40,
    damage: 50,
  })
  let now = run(sim, 0, 600, { playerFrozen: true })
  assert.equal(player.hp, player.maxHp, 'the shield took the shot')
  assert.equal(player.kit.state.shield.hp, BASTION.shield.hp - 50)
  assert.equal(player.kit.state.charge, 50)

  const target = enemyHero(sim, 0, 10, 14) // in the nova, out of the shrapnel
  const near = enemyHero(sim, 5, 10, 0) // in both
  const before = target.hp
  const nearBefore = near.hp
  assert.equal(sim.useSpecial(player, 'slot3', now), true)
  assert.equal(before - target.hp, BASTION.nova.baseDamage + 50)
  assert.equal(nearBefore - near.hp, BASTION.nova.baseDamage + 50 + BASTION.shrapnel.damage)
  assert.equal(player.kit.state.charge, 0)
  assert.equal(player.kit.state.shield, null, 'Shrapnel Collapse spent the shield')
  now = run(sim, now, 100, { playerFrozen: true })
})

test('Hardlight Shield breaks when its HP runs out; the overflow hits the hull', () => {
  const { sim, player } = setup('armor')
  const shooter = enemyHero(sim, 0, 10, -40)
  sim.useSpecial(player, 'slot1', 0)
  player.takeDamage(BASTION.shield.hp + 30, shooter, 10)
  assert.equal(player.kit.state.shield, null)
  assert.equal(player.hp, player.maxHp - 30)
})

test('Hardlight Shield expires after its duration', () => {
  const { sim, player } = setup('armor')
  sim.useSpecial(player, 'slot1', 0)
  run(sim, 0, BASTION.shield.durationMs + 50, { playerFrozen: true })
  assert.equal(player.kit.state.shield, null)
})

test('Challenge Pylon makes nearby enemies target the Gunship over closer units', () => {
  const { sim, player } = setup('armor')
  const enemyMob = sim.addUnit(new Mob(TEAM.ENEMY, 10, 0))
  const allyMob = sim.addUnit(new Mob(TEAM.ALLY, 12, 0))
  enemyMob.aiTree = allyMob.aiTree = null
  assert.equal(sim.nearestEnemyInRadius(enemyMob, 40), allyMob)
  assert.equal(sim.useSpecial(player, 'slot2', 0), true)
  run(sim, 0, 50, { playerFrozen: true })
  assert.equal(sim.nearestEnemyInRadius(enemyMob, 40), player)
  run(sim, 50, BASTION.pylon.durationMs, { playerFrozen: true })
  assert.equal(sim.nearestEnemyInRadius(enemyMob, 40), allyMob, 'the taunt ends with the pylon')
})

test('Missile Boat: landed bolts paint locks, the salvo sends one homing missile per lock', () => {
  const { sim, player } = setup('drone')
  const target = enemyHero(sim, 0, 10, -30)
  for (let i = 0; i < 3; i++) player.kit.onGunHit(target, 0, sim)
  assert.deepEqual(player.kit.badges(0), ['3', null, null])
  const before = target.hp
  assert.equal(sim.useSpecial(player, 'slot1', 0), true)
  run(sim, 0, 2000, { playerFrozen: true })
  assert.equal(before - target.hp, 3 * MISSILE_BOAT.salvo.damage)
  assert.equal(player.kit.paints.size, 0, 'firing spends the locks')
})

test('Missile Boat: locks cap at 6 and Flare Break kicks the ship back and sets a decoy', () => {
  const { sim, player } = setup('drone')
  const target = enemyHero(sim, 0, 10, -30)
  for (let i = 0; i < 10; i++) player.kit.onGunHit(target, 0, sim)
  assert.equal(player.kit.paints.get(target).count, MISSILE_BOAT.salvo.maxLocks)
  const z0 = player.position.z
  assert.equal(sim.useSpecial(player, 'slot2', 0), true)
  run(sim, 0, 300)
  assert.ok(player.decoy.until > 0)
  assert.ok(player.position.z > z0 + 8, 'kicked backward (+Z) while facing -Z')
})

test('Lancer: the lance pass hits an enemy on the path once; a quick flip resets it', () => {
  const { sim, player } = setup('sleek')
  const target = enemyHero(sim, 0, 10, -15)
  const before = target.hp
  assert.equal(sim.useSpecial(player, 'slot1', 0), true)
  let now = run(sim, 0, 600)
  assert.ok(player.position.z < -30, 'dashed ~35 u forward')
  assert.equal(before - target.hp, LANCER.lance.damage, 'hit exactly once')
  assert.equal(sim.specialReady(player, 'slot1', now), false)
  assert.equal(sim.useSpecial(player, 'slot2', now), true)
  assert.equal(sim.specialReady(player, 'slot1', now), true, 'Return Pass reset the lance')
  assert.ok(player.getForwardVector().z > 0.9, 'now facing back the way it came')
})

test('Lancer: frontal shots do nothing mid-lance', () => {
  const { sim, player } = setup('sleek')
  const shooter = enemyHero(sim, 0, 10, -60)
  sim.useSpecial(player, 'slot1', 0)
  sim.update(DT, 10)
  player.takeDamage(40, shooter, 20)
  assert.equal(player.hp, player.maxHp)
  player.takeDamage(40, shooter, 1000) // dash over
  assert.equal(player.hp, player.maxHp - 40)
})

test('Ability Power from a Reactor module scales damage fully, radius and duration by half', () => {
  const { sim, player } = setup('armor')
  player.loadout.gold = 10000
  player.loadout.buy(MODULE_CATALOG.find((m) => m.id === 'reactor_mk2'))
  player.loadout.buy(MODULE_CATALOG.find((m) => m.id === 'utility_capacitor'))
  player.recomputeStats()
  const ap = 0.45 + 0.15
  assert.ok(Math.abs(player.abilityPower - ap) < 1e-9)

  sim.useSpecial(player, 'slot1', 0)
  assert.ok(Math.abs(player.kit.state.shield.hp - BASTION.shield.hp * (1 + ap)) < 1e-9, 'shield soaks more')
  assert.ok(Math.abs(player.kit.state.shield.until - BASTION.shield.durationMs * (1 + ap / 2)) < 1e-9, 'and lasts longer')

  // Just outside the base nova radius, inside the powered one.
  const edge = enemyHero(sim, 0, 10, BASTION.nova.radius + 2)
  const before = edge.hp
  sim.useSpecial(player, 'slot3', 10)
  assert.ok(Math.abs(before - edge.hp - BASTION.nova.baseDamage * (1 + ap)) < 1e-9)
})

test('Ability Power scales the Lancer lance', () => {
  const { sim, player } = setup('sleek')
  player.abilityPower = 0.5
  const target = enemyHero(sim, 0, 10, -15)
  const before = target.hp
  sim.useSpecial(player, 'slot1', 0)
  run(sim, 0, 600)
  assert.equal(before - target.hp, LANCER.lance.damage * 1.5)
})

test('Wingman: a full wing forms up beside the ship and gives covering fire', () => {
  const { sim, player } = setup('wingman')
  run(sim, 0, 200, { playerFrozen: true })
  const { hornets } = player.kit.state
  assert.equal(hornets.length, WINGMAN.count)
  for (const h of hornets) assert.ok(h.position.distanceTo(player.position) < 9, 'flying in formation')
  const foe = enemyHero(sim, 0, 10, -15)
  const before = foe.hp
  run(sim, 200, 1500, { playerFrozen: true })
  assert.ok(foe.hp < before, 'covering fire hit the nearby enemy')
})

test('Wingman: Mirror Fire makes every hornet copy each gun shot', () => {
  const { sim, player } = setup('wingman')
  run(sim, 0, 100, { playerFrozen: true })
  assert.equal(sim.useSpecial(player, 'slot1', 100), true)
  const before = sim.projectiles.active.length
  player.lastAttackAt = -Infinity
  assert.equal(sim.fireGun(player, 120, null), true)
  assert.equal(sim.projectiles.active.length - before, 2 + WINGMAN.count, 'twin guns plus one copy per hornet')
})

test('Wingman: Screen soaks hits with hornets before the hull', () => {
  const { sim, player } = setup('wingman')
  run(sim, 0, 100, { playerFrozen: true })
  assert.equal(sim.useSpecial(player, 'slot2', 100), true)
  const shooter = enemyHero(sim, 0, 10, -60)
  player.takeDamage(WINGMAN.screen.absorb * 1.5, shooter, 150)
  assert.equal(player.hp, player.maxHp, 'two hornets took it')
  assert.equal(player.kit.state.hornets.length, WINGMAN.count - 1, 'one hornet spent')
})

test('Wingman: Dive Strike sends the wing into the target, then it rebuilds', () => {
  const { sim, player } = setup('wingman')
  run(sim, 0, 100, { playerFrozen: true })
  const target = enemyHero(sim, 0, 10, -30)
  const before = target.hp
  assert.equal(sim.useSpecial(player, 'slot3', 100, { target }), true)
  const now = run(sim, 100, 1500, { playerFrozen: true })
  assert.ok(before - target.hp >= WINGMAN.count * WINGMAN.dive.damage, 'every hornet hit')
  assert.equal(player.kit.state.hornets.length, 0)
  run(sim, now, WINGMAN.rebuildMs + 100, { playerFrozen: true })
  assert.equal(player.kit.state.hornets.length, 1, 'rebuilds one at a time')
})
