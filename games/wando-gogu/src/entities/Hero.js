import * as THREE from 'three'
import { Unit } from './Unit.js'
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
  ENEMY_ACE_STATS,
  LEVEL_UP_ATTACK_PER_LEVEL,
  LEVEL_UP_DEFENSE_PER_LEVEL,
  LEVEL_UP_SPEED_PER_LEVEL,
  randomHeroSpawn,
  COLLISION_BOUNCE_TURN_MS,
  SHIP_ARCHETYPES,
  BOT_HERO_MIN_SPEED,
  BOT_HERO_MIN_ATTACK_RANGE,
} from '../config.js'
import { createHeroMesh, createPlayerShipMesh } from '../visuals.js'
import { attachHealthBar } from '../healthbar.js'

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

// A hero — player-controlled (Wando) or bot-controlled. Heroes move freely in
// X/Z, unlike lane-locked mobs (see .scratch/wando-gogu-arts/issues/02-heroes.md
// and 05-ai-behavior.md). Shares the same attack/movement AI loop as mobs
// (see ../ai.js) except for how its advance/move target is sourced.
export class Hero extends Unit {
  constructor(role, team, spawnX, spawnZ, { isPlayer = false, isAce = false } = {}) {
    // The ace (the single enemy hero) gets its own dedicated stat block
    // instead of a role's — it isn't meant to be one of the 5 balanced
    // roles, just a stronger, more aggressive standalone threat.
    const stats = isAce ? ENEMY_ACE_STATS : HERO_STATS[role]
    // The whole enemy squadron reads as starfighters too, not just Wando -
    // only ally bots keep the per-role silhouette set (box/sphere/cylinder/
    // cone), which stays meaningful since the player only ever sees them as
    // teammates, never targets.
    const mesh = isPlayer || team === TEAM.ENEMY ? createPlayerShipMesh(team) : createHeroMesh(role, team)
    mesh.position.x = spawnX
    mesh.position.z = spawnZ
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
    this.isAce = isAce
    if (isPlayer) {
      this.attackRange = WANDO_ATTACK_RANGE
      this.attackIntervalMs = WANDO_ATTACK_INTERVAL_MS
      this.damage = WANDO_DAMAGE
      this.speed = WANDO_SPEED
      // Progression state — level/modules only ever apply to the player.
      // baseMaxHp is the level-1/no-modules HP, recomputeStats adds bonus
      // max HP from utility modules on top of it.
      this.baseMaxHp = stats.hp
      this.cooldownReduction = 0
      this.goldGainBonus = 0
      // Set by applyShipArchetype once shipPicker.js resolves — null
      // (treated as a no-op/1x multiplier) until then.
      this.shipArchetype = null
    } else {
      // Wando already has a dedicated HP bar in the HUD.
      attachHealthBar(this, 1.6)
    }
    if (!isPlayer && !isAce) {
      // Bot heroes fly like the player (their own decision tree —
      // aiTrees/trees/bot-hero-default.json — flies them via flyForward
      // the same way) — see config.js's
      // BOT_HERO_MIN_SPEED/BOT_HERO_MIN_ATTACK_RANGE.
      this.speed = Math.max(this.speed, BOT_HERO_MIN_SPEED)
      this.attackRange = Math.max(this.attackRange, BOT_HERO_MIN_ATTACK_RANGE)
    }
    this.spawnPoint = new THREE.Vector3(spawnX, mesh.position.y, spawnZ)
    this.ability = HERO_ABILITY[role]
    this.lastAbilityAt = -Infinity
    // Only meaningful for the player's hero (see ai.js's fireRocket/
    // activateTurbo/activateShield).
    this.lastRocketAt = -Infinity
    this.lastTurboAt = -Infinity
    this.turboUntil = 0
    this.lastShieldAt = -Infinity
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
    // The ace and bot heroes are flown too, by AI steering (steer.x/y).
    this.yaw = team === TEAM.ALLY ? 0 : Math.PI
    this.pitch = 0
    this.steer = { x: 0, y: 0 } // set every frame by input.js's steering controller
  }

  getForwardVector() {
    const cosPitch = Math.cos(this.pitch)
    return new THREE.Vector3(
      Math.sin(this.yaw) * cosPitch,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cosPitch
    )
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

    const speed = now < this.turboUntil ? this.speed * TURBO_SPEED_MULTIPLIER : this.speed
    const forward = this.getForwardVector()
    this.mesh.position.addScaledVector(forward, speed * dt)

    const clampX = ARENA_HALF_WIDTH // the whole 3-lane playfield
    const clampZ = LANE_HALF * 1.1
    this.mesh.position.x = clamp(this.mesh.position.x, -clampX, clampX)
    this.mesh.position.y = clamp(this.mesh.position.y, ALTITUDE_MIN, ALTITUDE_MAX)
    this.mesh.position.z = clamp(this.mesh.position.z, -clampZ, clampZ)
    this.faceForward()
  }

  // Player only. Recomputed from scratch (not incrementally adjusted) every
  // time level or equipped modules change, so stacking never compounds
  // oddly — level/module bonuses always add onto the same fixed base
  // values, never onto whatever the previous recompute left behind.
  // `equippedModules` is World's { cannon, armor, engine, utility: [...] }.
  // Applies a starting-ship archetype's stat multipliers (config.js's
  // SHIP_ARCHETYPES, keyed by visuals.js family.id) — called once from
  // main.js right after shipPicker.js resolves. Updates baseMaxHp
  // directly (recomputeStats reads it, same as a module's bonusMaxHp
  // would) and stashes the archetype for recomputeStats's attack/speed
  // base to read too; callers must call recomputeStats again afterward to
  // actually apply it.
  applyShipArchetype(familyId) {
    const arch = SHIP_ARCHETYPES[familyId]
    if (!arch) return
    this.shipArchetype = arch
    this.baseMaxHp = HERO_STATS[HERO_ROLES.VANGUARD].hp * arch.hpMult
  }

  recomputeStats(level, equippedModules) {
    const levelsGained = level - 1
    // Only the *starting* point scales with the chosen ship archetype —
    // per-level growth stays the same flat amount for everyone.
    const arch = this.shipArchetype
    let attack = WANDO_DAMAGE * (arch?.damageMult ?? 1) + levelsGained * LEVEL_UP_ATTACK_PER_LEVEL
    let defense = levelsGained * LEVEL_UP_DEFENSE_PER_LEVEL
    let speed = WANDO_SPEED * (arch?.speedMult ?? 1) + levelsGained * LEVEL_UP_SPEED_PER_LEVEL
    let bonusMaxHp = 0
    let cooldownReduction = 0
    let goldGainBonus = 0
    let fireRateReduction = 0

    // Level-only values, before any module bonuses — the HUD's stats panel
    // shows "base + bonus" (bonus = final value - this), so caps applied
    // below are reflected in the bonus part.
    this.baseStats = {
      damage: attack,
      defense: Math.min(0.75, defense),
      speed,
      attackIntervalMs: WANDO_ATTACK_INTERVAL_MS,
      maxHp: this.baseMaxHp,
    }

    const modules = [
      equippedModules.cannon,
      equippedModules.armor,
      equippedModules.engine,
      ...equippedModules.utility,
    ]
    for (const mod of modules) {
      if (!mod) continue
      attack += mod.attack || 0
      defense += mod.defense || 0
      speed += mod.speed || 0
      bonusMaxHp += mod.bonusMaxHp || 0
      cooldownReduction += mod.cooldownReduction || 0
      goldGainBonus += mod.goldGainBonus || 0
      fireRateReduction += mod.fireRateReduction || 0
    }

    this.damage = attack
    this.defense = Math.min(0.75, defense) // cap so damage can never hit ~0
    this.speed = speed
    this.cooldownReduction = Math.min(0.75, cooldownReduction)
    this.goldGainBonus = goldGainBonus
    // Cap so a stacked bonus can never shrink the interval anywhere near 0.
    this.attackIntervalMs = WANDO_ATTACK_INTERVAL_MS * (1 - Math.min(0.75, fireRateReduction))

    const newMaxHp = this.baseMaxHp + bonusMaxHp
    this.hp += newMaxHp - this.maxHp // grow/shrink current HP by the same delta
    this.maxHp = newMaxHp
  }

  // The ace's mirror of recomputeStats above — same per-level growth rates
  // (LEVEL_UP_ATTACK_PER_LEVEL/DEFENSE/SPEED) off its own base stats
  // instead of Wando's, called from World.addAceXp on level-up. No modules
  // (no shop for an AI to buy from) and, like the player's own level-up,
  // no maxHp growth either — her max HP only ever grows from a module.
  recomputeAceStats(level) {
    const levelsGained = level - 1
    this.damage = ENEMY_ACE_STATS.damage + levelsGained * LEVEL_UP_ATTACK_PER_LEVEL
    this.defense = Math.min(0.75, levelsGained * LEVEL_UP_DEFENSE_PER_LEVEL)
    this.speed = ENEMY_ACE_STATS.speed + levelsGained * LEVEL_UP_SPEED_PER_LEVEL
  }

  canUseAbility(now) {
    return now - this.lastAbilityAt >= this.ability.cooldownMs
  }

  useAbility(target, world, now) {
    this.lastAbilityAt = now
    switch (this.role) {
      case HERO_ROLES.VANGUARD:
        this.shield += 30
        break
      case HERO_ROLES.SENTINEL:
        this.shield += this.ability.shieldAmount
        break
      case HERO_ROLES.MARKSMAN:
        target?.takeDamage(this.ability.damage, this)
        break
      case HERO_ROLES.MYSTIC: {
        const nearby = world.unitsInRadius(this.position, this.ability.radius, otherTeam(this.team))
        nearby.forEach((u) => u.takeDamage(this.ability.damage, this))
        break
      }
      case HERO_ROLES.SKIRMISHER:
        if (target) {
          this.mesh.position.x = target.position.x
          this.mesh.position.z = target.position.z
          target.takeDamage(this.ability.bonusDamage, this)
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

  die() {
    super.die()
    this.deadUntil = performance.now() + RESPAWN_MS
    this.mesh.visible = false
  }

  respawn(now) {
    this.hp = this.maxHp
    this.shield = 0
    this.alive = true
    this.mesh.visible = true
    // Both Wando and the ace re-roll a fresh spawn point every time (see
    // config.js's randomHeroSpawn) instead of returning to the same fixed
    // spot — same rule for both sides, not a player-only perk.
    if (this.isPlayer || this.isAce) {
      const spot = randomHeroSpawn(this.team)
      this.spawnPoint.set(spot.x, this.spawnPoint.y, spot.z)
    }
    this.mesh.position.set(this.spawnPoint.x, this.spawnPoint.y, this.spawnPoint.z)
    this.yaw = this.team === TEAM.ALLY ? 0 : Math.PI
    this.pitch = 0
    this.turboUntil = 0
    this.damageReductionUntil = 0
    this.actionLockedUntil = 0
    this.lastAttackAt = now
    this.lastAbilityAt = now
  }
}
