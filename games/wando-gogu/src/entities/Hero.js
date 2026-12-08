import * as THREE from 'three'
import { Unit } from './Unit.js'
import { fireBotShot } from '../projectiles.js'
import {
  HERO_ROLES,
  HERO_STATS,
  HERO_ABILITY,
  BASE_Z,
  TEAM,
  otherTeam,
  RESPAWN_MS,
  STEER_TURN_RATE,
  PITCH_LIMIT,
  WANDO_ATTACK_RANGE,
  WANDO_ATTACK_INTERVAL_MS,
  WANDO_DAMAGE,
  WANDO_SPEED,
  ALTITUDE_MIN,
  ALTITUDE_MAX,
  LANE_HALF,
  ARENA_HALF_WIDTH,
  TURBO_SPEED_MULTIPLIER,
  LEVEL_UP_ATTACK_PER_LEVEL,
  LEVEL_UP_DEFENSE_PER_LEVEL,
  LEVEL_UP_SPEED_PER_LEVEL,
  randomHeroSpawn,
  COLLISION_BOUNCE_TURN_MS,
  SHIP_ARCHETYPES,
  BOT_HERO_MIN_SPEED,
  BOT_HERO_MIN_ATTACK_RANGE,
} from '../config.js'
import { createPlayerShipMesh } from '../visuals.js'
import { attachHealthBar } from '../healthbar.js'
import { Loadout } from '../sim/Loadout.js'
import { apDamage, apRadius } from '../specials/power.js'
import { createKit } from '../specials/index.js'

const _forward = new THREE.Vector3() // flyForward's scratch

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

// A hero — player-controlled (Wando) or AI-controlled. Every hero, on
// either team, is built the same way and runs the same stat/leveling
// rules — there's no separate "ace" kind of unit, just a regular hero that
// happens to be assigned a more aggressive tree (see World.js's treeFor,
// keyed by `aiTreeKey` below, not by any flag on this class). Heroes move
// freely in X/Z, unlike lane-locked mobs (see
// .scratch/wando-gogu-arts/issues/02-heroes.md and 05-ai-behavior.md).
// Shares the same attack/movement AI loop as mobs (see ../ai.js) except
// for how its advance/move target is sourced.
export class Hero extends Unit {
  constructor(role, team, spawnX, spawnZ, { isPlayer = false, aiTreeKey = 'hero' } = {}) {
    const stats = HERO_STATS[role]
    // Every hero, on either team, reads as a starfighter — one of the same
    // 3 ship families as the player's own pick (see visuals.js's
    // SHIP_CHOICES/createPlayerShipMesh). Ally bots used to keep a separate
    // per-role primitive silhouette (box/sphere/cylinder/cone); that's gone.
    const mesh = createPlayerShipMesh(team)
    mesh.position.x = spawnX
    mesh.position.z = spawnZ
    // Without this, a hero spawns at its mesh's raw built-in lift (~1,
    // see visuals.js's LIFT.fighter) — well below ALTITUDE_MIN, the floor
    // flyForward otherwise always clamps to once airborne. Spawning at
    // that floor instead means every hero (player included) starts at a
    // normal flying altitude from the very first frame, not climbing up
    // into it.
    mesh.position.y = ALTITUDE_MIN
    super({
      team,
      kind: 'hero',
      hp: stats.hp,
      damage: stats.damage,
      attackRange: stats.attackRange,
      attackIntervalMs: stats.attackIntervalMs,
      speed: stats.speed,
      mesh,
    })
    this.role = role
    this.isPlayer = isPlayer
    // 'ace' vs 'hero' (the default) is purely a reward/spawn-role label —
    // Simulation's isMainHero reads it for the gold/xp payout on death and
    // main.js reads it to spawn the roaming enemy hero. It no longer picks
    // a different tree pool: every non-player hero draws from the same
    // assignments.json 'hero' slot (see Simulation.pickTree), regardless
    // of this value. Unused for an isPlayer hero, which World.treeFor
    // special-cases to no tree (she's piloted).
    this.aiTreeKey = aiTreeKey
    // Level-1, no-module stats that levels and modules build on (see
    // recomputeStats). The player flies Wando's gunship stats; AI heroes
    // use their role's, raised to the minimum speed/range a flier needs
    // (config.js's BOT_HERO_MIN_SPEED/BOT_HERO_MIN_ATTACK_RANGE).
    this.baseProfile = isPlayer
      ? { damage: WANDO_DAMAGE, speed: WANDO_SPEED, attackIntervalMs: WANDO_ATTACK_INTERVAL_MS, attackRange: WANDO_ATTACK_RANGE, maxHp: stats.hp }
      : {
          damage: stats.damage,
          speed: Math.max(stats.speed, BOT_HERO_MIN_SPEED),
          attackIntervalMs: stats.attackIntervalMs,
          attackRange: Math.max(stats.attackRange, BOT_HERO_MIN_ATTACK_RANGE),
          maxHp: stats.hp,
        }
    // Gold, XP, level, modules and ability tiers (sim/Loadout.js). The
    // player must unlock rocket/turbo/shield with ability points.
    this.loadout = new Loadout({ abilitiesMustBeUnlocked: isPlayer })
    // Set by applyShipArchetype once the player picks a ship — null (1x)
    // until then, and always for AI heroes.
    this.shipArchetype = null
    // ...and the ship family id it came from (visuals.js's SHIP_CHOICES),
    // which is what a saved match records to pick the same ship again.
    this.shipFamilyId = null
    // The player has a dedicated HP bar in the HUD instead.
    if (!isPlayer) attachHealthBar(this, 1.6)
    this.spawnPoint = new THREE.Vector3(spawnX, mesh.position.y, spawnZ)
    this.ability = HERO_ABILITY[role]
    this.lastAbilityAt = -Infinity
    // The 3 special attacks (keys 1/2/3): the standard rocket/turbo/shield
    // until applyShipArchetype swaps in the picked ship's own kit (see
    // src/specials/). Cooldowns are per slot — Simulation.useSpecial.
    this.kit = createKit('standard', this)
    this.lastSpecialAt = { slot1: -Infinity, slot2: -Infinity, slot3: -Infinity }
    this.turboUntil = 0
    // A kit-driven burst of motion that replaces normal forward flight
    // until `until`: { dir, speed, until } — Lancer's lance pass and flip
    // kick, Missile Boat's flare kick. See flyForward.
    this.dash = null
    // A temporary speed multiplier from a kit (e.g. Rearward Scatter).
    this.speedBoost = { mult: 1, until: 0 }
    this.deadUntil = 0
    // Set by ai.js's bounceOffCollision when she rams something — briefly
    // locks out the gun/rocket (not turbo, not the role ability) until this
    // timestamp. See config.js's COLLISION_ATTACK_LOCKOUT_MS.
    this.actionLockedUntil = 0
    // Also set by bounceOffCollision: a brief, smooth forced course
    // correction that overrides her own steering input for
    // COLLISION_BOUNCE_TURN_MS — see flyForward below. bounceStart stays
    // in the past (now - COLLISION_BOUNCE_TURN_MS - 1) until a collision
    // sets it, so flyForward's "is a bounce in progress" check is false by
    // default without needing a separate flag.
    this.bounceFromYaw = 0
    this.bounceToYaw = 0
    this.bounceStart = -Infinity

    // Piloting state — only meaningful for the player's hero (Wando), but
    // harmless to carry on every hero. yaw=0 faces -Z (an ally's "forward").
    // Every non-player hero is flown too, by AI steering (steer.x/y).
    this.yaw = team === TEAM.ALLY ? 0 : Math.PI
    this.pitch = 0
    this.steer = { x: 0, y: 0 } // set every frame by input.js's steering controller
    this.recomputeStats()
  }

  // Unit vector along the nose. Pass `out` to reuse a vector (hot paths).
  getForwardVector(out = new THREE.Vector3()) {
    const cosPitch = Math.cos(this.pitch)
    return out.set(Math.sin(this.yaw) * cosPitch, Math.sin(this.pitch), -Math.cos(this.yaw) * cosPitch)
  }

  // Constant forward flight — steering only changes heading, never stops or
  // reverses. Pitch/yaw hold wherever you leave them (pure trim — releasing
  // the stick does not level the ship out), per the 2026-11-25 correction in
  // .scratch/wando-gogu-arts/issues/06-controls-camera.md.
  // Points the ship model along its flight direction. Models are built nose
  // toward local -Z; with getForwardVector's convention (yaw 0 = -Z, positive
  // yaw = toward +X, positive pitch = up), Euler (pitch, -yaw, 0) in YXZ
  // order (yaw first, then pitch about the ship's own wing axis) lands the
  // nose exactly on getForwardVector(). Note Object3D.lookAt can't be used
  // for this: for non-camera objects it aims local +Z, i.e. the tail.
  faceForward() {
    this.mesh.rotation.set(this.pitch, -this.yaw, 0, 'YXZ')
  }

  flyForward(dt, now) {
    const bounceElapsed = now - this.bounceStart
    if (bounceElapsed >= 0 && bounceElapsed < COLLISION_BOUNCE_TURN_MS) {
      // A collision is smoothly steering her away from whatever she hit —
      // overrides her own stick input for this brief window so the forced
      // correction doesn't fight (or get instantly overwritten by) it.
      const t = bounceElapsed / COLLISION_BOUNCE_TURN_MS
      this.yaw = THREE.MathUtils.lerp(this.bounceFromYaw, this.bounceToYaw, t)
    } else {
      this.yaw += this.steer.x * STEER_TURN_RATE * dt
    }
    this.pitch = clamp(this.pitch + this.steer.y * STEER_TURN_RATE * dt, -PITCH_LIMIT, PITCH_LIMIT)

    if (this.isDashing(now)) {
      this.position.addScaledVector(this.dash.dir, this.dash.speed * dt)
    } else {
      this.position.addScaledVector(this.getForwardVector(_forward), this.currentSpeed(now) * dt)
    }

    const clampX = ARENA_HALF_WIDTH // the whole 3-lane playfield
    const clampZ = LANE_HALF * 1.1
    this.position.x = clamp(this.position.x, -clampX, clampX)
    this.position.y = clamp(this.position.y, ALTITUDE_MIN, ALTITUDE_MAX)
    this.position.z = clamp(this.position.z, -clampZ, clampZ)
    this.faceForward()
  }

  // Cruise speed right now (u/s): base speed (archetype, levels, engine
  // modules) times any active turbo / speed boost. Dashes are separate.
  currentSpeed(now) {
    let speed = now < this.turboUntil ? this.speed * TURBO_SPEED_MULTIPLIER : this.speed
    if (now < this.speedBoost.until) speed *= this.speedBoost.mult
    return speed
  }

  isDashing(now) {
    return !!this.dash && now < this.dash.until
  }

  // Unit.takeDamage's hook — the kit can reduce or bank incoming damage.
  modifyIncomingDamage(amount, attacker, now) {
    return this.kit.modifyIncomingDamage ? this.kit.modifyIncomingDamage(amount, attacker, now) : amount
  }

  get level() {
    return this.loadout.level
  }

  get xp() {
    return this.loadout.xp
  }

  // Applies a starting-ship archetype's multipliers (config.js's
  // SHIP_ARCHETYPES, keyed by visuals.js family.id) to the base profile —
  // called once when the player picks a ship. Level growth and modules
  // still add the same flat amounts on top.
  applyShipArchetype(familyId) {
    const arch = SHIP_ARCHETYPES[familyId]
    if (!arch) return
    this.shipArchetype = arch
    this.shipFamilyId = familyId
    this.kit.dispose?.()
    this.kit = createKit(familyId, this)
    this.recomputeStats()
  }

  // Every stat from scratch: base profile (scaled by the ship archetype),
  // plus flat per-level growth, plus equipped modules. Recomputed whole on
  // every change so bonuses never compound. Same rules for every hero.
  recomputeStats() {
    const base = this.baseProfile
    const arch = this.shipArchetype
    const levelsGained = this.loadout.level - 1
    let attack = base.damage * (arch?.damageMult ?? 1) + levelsGained * LEVEL_UP_ATTACK_PER_LEVEL
    let defense = levelsGained * LEVEL_UP_DEFENSE_PER_LEVEL
    let speed = base.speed * (arch?.speedMult ?? 1) + levelsGained * LEVEL_UP_SPEED_PER_LEVEL
    // Level-1/no-module max HP, which the HUD's bar shows module bonus on top of.
    this.baseMaxHp = base.maxHp * (arch?.hpMult ?? 1)
    let bonusMaxHp = 0
    let cooldownReduction = 0
    let goldGainBonus = 0
    let fireRateReduction = 0
    let abilityPower = 0

    // Level-only values, before module bonuses — the HUD's stats panel
    // shows "base + bonus".
    this.baseStats = {
      damage: attack,
      defense: Math.min(0.75, defense),
      speed,
      attackIntervalMs: base.attackIntervalMs,
      maxHp: this.baseMaxHp,
      abilityPower: 0,
    }

    for (const mod of this.loadout.equippedList()) {
      attack += mod.attack || 0
      defense += mod.defense || 0
      speed += mod.speed || 0
      bonusMaxHp += mod.bonusMaxHp || 0
      cooldownReduction += mod.cooldownReduction || 0
      goldGainBonus += mod.goldGainBonus || 0
      fireRateReduction += mod.fireRateReduction || 0
      abilityPower += mod.abilityPower || 0
    }

    this.damage = attack
    this.defense = Math.min(0.75, defense) // cap so damage can never hit ~0
    this.speed = speed
    this.attackRange = base.attackRange
    this.cooldownReduction = Math.min(0.75, cooldownReduction)
    this.goldGainBonus = goldGainBonus
    // +X% to every special (see specials/power.js).
    this.abilityPower = abilityPower
    // Cap so a stacked bonus can never shrink the interval anywhere near 0.
    this.attackIntervalMs = base.attackIntervalMs * (1 - Math.min(0.75, fireRateReduction))

    const newMaxHp = this.baseMaxHp + bonusMaxHp
    this.hp += newMaxHp - this.maxHp // grow/shrink current HP by the same delta
    this.maxHp = newMaxHp
  }

  // Kill/assist XP (Simulation's rewards) and the Tome of Experience.
  addXp(amount) {
    if (this.loadout.addXp(amount) > 0) this.recomputeStats()
  }

  canUseAbility(now) {
    return now - this.lastAbilityAt >= this.ability.cooldownMs
  }

  useAbility(target, world, now) {
    this.lastAbilityAt = now
    const power = apDamage(this)
    switch (this.role) {
      case HERO_ROLES.VANGUARD:
        this.shield += 30 * power
        break
      case HERO_ROLES.SENTINEL:
        this.shield += this.ability.shieldAmount * power
        break
      case HERO_ROLES.MARKSMAN:
        // A faster, harder-hitting aimed shot — a real projectile like
        // every other ranged attack, so it can miss (see projectiles.js).
        if (target) fireBotShot(this, target, world, now, { damage: this.ability.damage * power, speedMult: 1.4 })
        break
      case HERO_ROLES.MYSTIC: {
        const nearby = world.unitsInRadius(this.position, this.ability.radius * apRadius(this), otherTeam(this.team))
        nearby.forEach((u) => u.takeDamage(this.ability.damage * power, this, now))
        break
      }
      case HERO_ROLES.SKIRMISHER:
        if (target) {
          this.position.x = target.position.x
          this.position.z = target.position.z
          target.takeDamage(this.ability.bonusDamage * power, this, now)
        }
        break
      default:
        break
    }
  }

  // Bot heroes only — the player's hero flies via flyForward() instead,
  // called directly from ai.js.
  getAdvanceTarget() {
    return new THREE.Vector3(0, 0, BASE_Z[otherTeam(this.team)])
  }

  die(now) {
    super.die(now)
    this.deadUntil = now + RESPAWN_MS
    this.mesh.visible = false
  }

  respawn(now) {
    this.hp = this.maxHp
    this.shield = 0
    this.alive = true
    this.mesh.visible = true
    // Every hero re-rolls a fresh spawn point every time (see config.js's
    // randomHeroSpawn) instead of returning to the same fixed spot — same
    // rule for the player and every AI hero alike, no exceptions.
    const spot = randomHeroSpawn(this.team)
    this.spawnPoint.set(spot.x, this.spawnPoint.y, spot.z)
    this.position.copy(this.spawnPoint)
    this.yaw = this.team === TEAM.ALLY ? 0 : Math.PI
    this.pitch = 0
    this.turboUntil = 0
    this.dash = null
    this.speedBoost = { mult: 1, until: 0 }
    this.damageReductionUntil = 0
    this.kit.onRespawn?.(now)
    this.actionLockedUntil = 0
    this.lastAttackAt = now
    this.lastAbilityAt = now
  }
}
