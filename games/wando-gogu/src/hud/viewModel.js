// The HUD's view model: one plain snapshot of everything the HUD shows,
// read from the simulation each frame. hud.render() takes it and does only
// DOM work, so all "what does the HUD show" logic lives here — pure, and
// testable without a browser (test/hudModel.test.js).
import { TEAM, LANE_X, PITCH_LIMIT, SPECIAL_SLOTS } from '../config.js'

// Display stats for a hero (or its baseStats): fire rate as shots/sec.
function displayStats(s) {
  return {
    attack: s.damage,
    defense: s.defense,
    fireRate: 1000 / s.attackIntervalMs,
    speed: s.speed,
    stamina: s.maxHp,
    abilityPower: 1 + (s.abilityPower || 0),
  }
}

// 1 = just used, 0 = ready.
function cooldownFrac(now, since, cooldownMs, floor = 0) {
  return Math.max(floor, 1 - (now - since) / cooldownMs)
}

// Direction of whoever last hit `hero`, relative to its heading, in
// degrees: 0 = dead ahead, 90 = right, 180 = behind.
export function damageBearingDeg(hero) {
  const attacker = hero.lastDamagedBy
  if (!attacker) return null
  const dx = attacker.position.x - hero.position.x
  const dz = attacker.position.z - hero.position.z
  const bearing = Math.atan2(dx, -dz)
  const relative = Math.atan2(Math.sin(bearing - hero.yaw), Math.cos(bearing - hero.yaw))
  return (relative * 180) / Math.PI
}

// Per side: one [nearBase, nearMid] HP-fraction pair per lane, in LANE_X
// order (left to right on screen). Towers are created lane by lane in
// TOWER_Z order, so filtering by team + lane keeps that order.
function towerStates(towers, team) {
  return LANE_X.map((_, lane) =>
    towers.filter((t) => t.team === team && t.lane === lane).map((t) => (t.alive ? t.hp / t.maxHp : 0))
  )
}

export function buildHudModel(sim, hero, now) {
  const loadout = hero.loadout
  const total = displayStats(hero)
  // A collision bounce reads as "fully on cooldown" on the gun and rocket
  // for the duration of the attack lockout.
  const lockFrac = now < hero.actionLockedUntil ? 1 : 0
  const baseFrac = (team) => sim.strongholds[team].hp / sim.strongholds[team].maxHp
  const shopAvailable = sim.canShop(hero)
  return {
    hp: hero.hp,
    maxHp: hero.maxHp,
    baseMaxHp: hero.baseMaxHp,
    // Base = level-only (Hero.recomputeStats's baseStats), total = with
    // modules; the panel shows "base + bonus".
    stats: { base: hero.baseStats ? displayStats(hero.baseStats) : total, total },
    damageBearingDeg: damageBearingDeg(hero),
    baseHp: { ally: baseFrac(TEAM.ALLY), enemy: baseFrac(TEAM.ENEMY) },
    towers: { ally: towerStates(sim.towers, TEAM.ALLY), enemy: towerStates(sim.towers, TEAM.ENEMY) },
    cooldowns: {
      ability: cooldownFrac(now, hero.lastAbilityAt, hero.ability.cooldownMs),
      fire: cooldownFrac(now, hero.lastAttackAt, hero.attackIntervalMs, lockFrac),
      // One per special slot (keys 1/2/3). An ability the collision
      // lockout blocks reads as fully on cooldown during it, like the gun.
      specials: SPECIAL_SLOTS.map((slot, i) =>
        cooldownFrac(
          now,
          hero.lastSpecialAt[slot],
          sim.specialCooldownMs(hero, slot),
          hero.kit.abilities[i].blockedByCollisionLockout ? lockFrac : 0
        )
      ),
    },
    locked: SPECIAL_SLOTS.map((slot) => !loadout.isUnlocked(slot)),
    // What the hero's kit puts in each slot (icon/name/colour/description)
    // and its small per-slot readouts (charge, lock count...).
    kit: {
      id: hero.kit.id,
      abilities: hero.kit.abilities.map(({ id, name, icon, color, desc }) => ({ id, name, icon, color, desc })),
      badges: hero.kit.badges?.(now) ?? [null, null, null],
    },
    abilityTiers: loadout.abilityTiers,
    abilityPoints: loadout.abilityPoints,
    shieldActive: now < hero.damageReductionUntil,
    gyro: { yaw: hero.yaw, pitchFrac: hero.pitch / PITCH_LIMIT },
    gold: loadout.gold,
    level: loadout.level,
    xpFrac: loadout.levelProgress(),
    modules: loadout.modules,
    // Near her base, or while dead (Simulation.canShop).
    shopAvailable,
    targeted: sim.towers.some((t) => t.alive && t.attackTarget === hero),
    eventLog: sim.eventLog ?? [],
    eventLogVersion: sim.eventLogVersion ?? 0,
    matchOver: sim.matchOver ? { won: sim.winner === hero.team } : null,
  }
}
