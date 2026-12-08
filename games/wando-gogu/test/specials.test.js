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
import { LANCER, lanceDamage } from '../src/specials/lancer.js'
import { WINGMAN } from '../src/specials/wingman.js'
import { SIPHON } from '../src/specials/siphon.js'
import { BOMBER } from '../src/specials/bomber.js'
import { ARC } from '../src/specials/arc.js'
import { Tower } from '../src/entities/Tower.js'
import { terrainHeightAt } from '../src/terrain.js'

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
  assert.ok(Math.abs(before - target.hp - lanceDamage(player, 0)) < 1e-9, 'hit exactly once')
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
  assert.ok(Math.abs(before - target.hp - lanceDamage(player, 0) * 1.5) < 1e-9)
})

test('Lancer: lance damage scales with the speed going in', () => {
  const { sim, player } = setup('sleek')
  const base = player.speed
  assert.equal(lanceDamage(player, 0), LANCER.lance.damagePerSpeed * base)
  player.speedBoost = { mult: 1.5, until: 1000 }
  const target = enemyHero(sim, 0, 10, -15)
  target.maxHp = target.hp = 1000
  sim.useSpecial(player, 'slot1', 0)
  run(sim, 0, 600)
  assert.ok(Math.abs(1000 - target.hp - LANCER.lance.damagePerSpeed * base * 1.5) < 1e-9, 'boosted entry hits 1.5× harder')
  assert.equal(player.kit.badges(2000)[0], `${Math.round(LANCER.lance.damagePerSpeed * base)}`, 'badge shows the live value')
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

// A bare-sim stand-in for the crosshair: straight ahead of the ship.
const aimAhead = (player) => ({ origin: player.position.clone(), direction: player.getForwardVector() })

test('Siphon: Drain Beam steals HP from the aimed enemy and heals the ship', () => {
  const { sim, player } = setup('siphon')
  const foe = enemyHero(sim, 0, 10, -20)
  player.hp = player.maxHp - 200
  const before = foe.hp
  assert.equal(sim.useSpecial(player, 'slot1', 0, { target: foe }), true)
  run(sim, 0, 1000, { playerFrozen: true })
  const dealt = before - foe.hp
  assert.ok(Math.abs(dealt - SIPHON.drain.dps) < 2, `~30 drained in 1 s (got ${dealt})`)
  assert.ok(Math.abs(player.hp - (player.maxHp - 200) - dealt * SIPHON.drain.healShare) < 1e-6)
})

test('Siphon: the drain breaks when the target gets too far away', () => {
  const { sim, player } = setup('siphon')
  const foe = enemyHero(sim, 0, 10, -20)
  sim.useSpecial(player, 'slot1', 0, { target: foe })
  foe.position.z = -80
  run(sim, 0, 100, { playerFrozen: true })
  assert.equal(player.kit.state.drain, null)
})

test('Siphon: Overcharge burns HP for gun damage; Capacitor Dump bursts what was stored', () => {
  const { sim, player } = setup('siphon')
  const full = player.maxHp
  assert.equal(sim.useSpecial(player, 'slot2', 0), true)
  const spent = full * SIPHON.overcharge.hpShare
  assert.ok(Math.abs(player.hp - (full - spent)) < 1e-6)
  assert.equal(player.kit.gunDamageMult(10), SIPHON.overcharge.damageMult)

  const near = enemyHero(sim, 6, 10, 0)
  const before = near.hp
  const leftMs = SIPHON.overcharge.durationMs - 1000
  assert.equal(sim.useSpecial(player, 'slot3', 1000), true)
  // Stored HP × overcharge, plus Critical Mass for the 5 s it had left.
  const expected = spent * SIPHON.overcharge.damageMult + (SIPHON.criticalMassPerSecond * leftMs) / 1000
  assert.ok(Math.abs(before - near.hp - expected) < 1e-6)
  assert.equal(player.kit.gunDamageMult(1001), 1, 'Critical Mass spent the overcharge')
  assert.equal(sim.useSpecial(player, 'slot3', 50000), false, 'nothing stored, nothing to dump (no cooldown spent)')
})

test('Siphon: Overcharge never takes the last HP', () => {
  const { sim, player } = setup('siphon')
  player.hp = 5
  sim.useSpecial(player, 'slot2', 0)
  assert.equal(player.hp, 1)
})

test('Strato Bomber: carpet bombs hit mobs below but never a flying hero', () => {
  const { sim, player } = setup('bomber')
  const mob = sim.addUnit(new Mob(TEAM.ENEMY, 0, 0))
  mob.aiTree = null
  const hero = enemyHero(sim, 1, 10, 0)
  const heroBefore = hero.hp
  const mobBefore = mob.hp
  assert.equal(sim.useSpecial(player, 'slot1', 0), true)
  run(sim, 0, 1500, { playerFrozen: true })
  assert.ok(mobBefore - mob.hp >= BOMBER.carpet.damage * 2, 'several bombs landed on the mob')
  assert.equal(hero.hp, heroBefore)
})

test('Strato Bomber: Bunker Buster ignores tower protection and doubles on structures', () => {
  const { sim, player } = setup('bomber')
  const front = sim.addUnit(new Tower(TEAM.ENEMY, 40, 0))
  const tower = sim.addUnit(new Tower(TEAM.ENEMY, 0, 0, { guardedBy: front }))
  front.aiTree = tower.aiTree = null
  const before = tower.hp
  assert.equal(sim.useSpecial(player, 'slot2', 0), true)
  const now = run(sim, 0, 500, { playerFrozen: true })
  assert.equal(tower.hp, before, 'still on its fuse')
  run(sim, now, BOMBER.buster.fuseMs + 200, { playerFrozen: true })
  assert.equal(before - tower.hp, BOMBER.buster.damage * BOMBER.buster.structureMult)
})

test('Strato Bomber: a bomb keeps the ship’s speed and lands on the sight’s marker', () => {
  const { sim, player } = setup('bomber')
  player.position.y = 20
  // Fly a moment so the kit measures the ship's ground speed.
  let now = run(sim, 0, 300)
  const buster = player.kit.abilities[1]
  assert.equal(buster.aim.kind, 'bomb')
  const marker = buster.aim.preview(now).start
  assert.ok(marker.z < player.position.z - 3, 'the marker leads the ship')
  const tower = sim.addUnit(new Tower(TEAM.ENEMY, marker.x, marker.z))
  tower.aiTree = null
  const before = tower.hp
  assert.equal(sim.useSpecial(player, 'slot2', now), true)
  const bomb = player.kit.state.bombs[0]
  for (let i = 0; i < 120 && bomb.landedAt === null; i++) {
    now += DT * 1000
    sim.update(DT, now)
  }
  assert.ok(Math.hypot(bomb.position.x - marker.x, bomb.position.z - marker.z) < 1.5, 'landed on the marker')
  run(sim, now, BOMBER.buster.fuseMs + 100, { playerFrozen: true })
  assert.ok(tower.hp < before)
})

test('Strato Bomber: Climb Out lifts the ship out of mob and tower reach', () => {
  const { sim, player } = setup('bomber')
  const mob = sim.addUnit(new Mob(TEAM.ENEMY, 5, 0))
  mob.aiTree = null
  assert.equal(sim.nearestEnemyInRadius(mob, 40), player)
  assert.equal(sim.useSpecial(player, 'slot3', 0), true)
  const now = run(sim, 0, 1500, { playerFrozen: true })
  assert.equal(sim.nearestEnemyInRadius(mob, 40), null, 'mobs can’t pick it')
  assert.ok(player.position.y > 25, 'climbed')
  const foe = enemyHero(sim, 0, 20, -10)
  assert.equal(sim.nearestEnemyInRadius(foe, 40), player, 'heroes still can')
  run(sim, now, BOMBER.climb.durationMs, { playerFrozen: true })
  assert.equal(sim.nearestEnemyInRadius(mob, 40), player, 'back in reach')
})

test('Strato Bomber: Dive Bomb skips the fuse during a climb', () => {
  const { sim, player } = setup('bomber')
  const tower = sim.addUnit(new Tower(TEAM.ENEMY, 0, 0))
  tower.aiTree = null
  sim.useSpecial(player, 'slot3', 0)
  const before = tower.hp
  sim.useSpecial(player, 'slot2', 0)
  const fallMs = ((player.position.y - terrainHeightAt(0, 0)) / BOMBER.fallSpeed) * 1000
  run(sim, 0, fallMs + 150, { playerFrozen: true })
  assert.ok(before - tower.hp > 0, 'went off on impact')
})

test('Arc Conductor: Chain Arc jumps between nearby enemies with falloff', () => {
  const { sim, player } = setup('arc')
  const a = enemyHero(sim, 0, 10, -20)
  const b = enemyHero(sim, 6, 10, -20)
  const c = enemyHero(sim, 12, 10, -20)
  const far = enemyHero(sim, 40, 10, -20)
  const hp = a.hp
  assert.equal(sim.useSpecial(player, 'slot1', 0, { target: a }), true)
  const d = ARC.chain.damage
  assert.equal(hp - a.hp, d)
  assert.ok(Math.abs(hp - b.hp - d * 0.85) < 1e-9)
  assert.ok(Math.abs(hp - c.hp - d * 0.85 * 0.85) < 1e-9)
  assert.equal(far.hp, hp, 'out of jump range')
})

test('Arc Conductor: a tier-3 Chain Arc runs much further, with less falloff', () => {
  const { sim, player } = setup('arc')
  player.loadout.abilityTiers.slot1 = 3
  const { jumps, jumpRange, falloff } = ARC.chain.tier3
  // A line of enemies spaced just inside the tier-3 jump range (beyond the
  // base one), one more than the chain can reach.
  const gap = jumpRange - 1
  assert.ok(gap > ARC.chain.jumpRange)
  const line = Array.from({ length: jumps + 2 }, (_, i) => enemyHero(sim, i * gap, 10, -20))
  for (const u of line) u.maxHp = u.hp = 1000
  assert.equal(sim.useSpecial(player, 'slot1', 0, { target: line[0] }), true)
  const d = ARC.chain.damage
  for (let i = 0; i <= jumps; i++) assert.ok(Math.abs(1000 - line[i].hp - d * (1 - falloff) ** i) < 1e-9, `link ${i}`)
  assert.equal(line[jumps + 1].hp, 1000, 'past the last jump')
})

test('Arc Conductor: charge builds in flight; a full Grounding Rod spends it and stuns', () => {
  const { sim, player } = setup('arc')
  run(sim, 0, 1000, { playerFrozen: true })
  assert.ok(player.kit.state.charge > 1, 'flying builds charge')
  const foe = enemyHero(sim, 0, 10, -40)
  foe.maxHp = foe.hp = 1000 // survives the full bolt
  player.kit.state.charge = ARC.maxCharge
  const before = foe.hp
  assert.equal(sim.useSpecial(player, 'slot3', 1000, { target: foe }), true)
  assert.equal(before - foe.hp, ARC.rod.base + ARC.rod.perCharge * ARC.maxCharge)
  assert.equal(player.kit.state.charge, 0)
  assert.ok(foe.isStunned(1100))
  assert.ok(!foe.isStunned(1000 + ARC.rod.stunMs + 1))
})

test('Arc Conductor: Static Field shocks nearby enemies and feeds charge', () => {
  const { sim, player } = setup('arc')
  const foe = enemyHero(sim, ARC.field.radius - 2, 10, 0)
  const before = foe.hp
  assert.equal(sim.useSpecial(player, 'slot2', 0), true)
  run(sim, 0, 1000, { playerFrozen: true })
  assert.ok(Math.abs(before - foe.hp - ARC.field.dps * 1.5) < 1e-6, 'three pulses (at 0, 0.5 and 1 s)')
  assert.ok(player.kit.state.charge > ARC.field.chargePerHitPerSecond)
})

test('a stunned player can’t fire or use specials', () => {
  const { sim, player } = setup('arc')
  player.stunnedUntil = 500
  assert.equal(sim.fireGun(player, 100, aimAhead(player)), false)
  assert.equal(sim.useSpecial(player, 'slot2', 100), false)
  assert.equal(sim.useSpecial(player, 'slot2', 600), true)
})
