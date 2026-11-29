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
  LANE_WIDTH,
  TURBO_SPEED_MULTIPLIER,
  ENEMY_ACE_STATS,
  LEVEL_UP_ATTACK_PER_LEVEL,
  LEVEL_UP_DEFENSE_PER_LEVEL,
  LEVEL_UP_SPEED_PER_LEVEL,
} from '../config.js'
import { createHeroMesh, createPlayerShipMesh } from '../visuals.js'
import { attachHealthBar } from '../healthbar.js'

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

// A hero — player-controlled (Wando) or bot-controlled. Heroes move freely in
// X/Z, unlike lane-locked creeps (see .scratch/wando-gogu-arts/issues/02-heroes.md
// and 05-ai-behavior.md). Shares the same attack/movement AI loop as creeps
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
      this.hasScanner = false
    } else {
      // Wando already has a dedicated HP bar in the HUD.
      attachHealthBar(this, 1.6)
    }
    this.spawnPoint = new THREE.Vector3(spawnX, mesh.position.y, spawnZ)
    this.ability = HERO_ABILITY[role]
    this.lastAbilityAt = -Infinity
    // Only meaningful for the player's hero (see ai.js's fireRocket/activateTurbo).
    this.lastRocketAt = -Infinity
    this.lastTurboAt = -Infinity
    this.turboUntil = 0
    this.deadUntil = 0
    // Set by ai.js's bounceOffCollision when she rams something — briefly
    // locks out the gun/rocket (not turbo, not the role ability) until this
    // timestamp. See config.js's COLLISION_ATTACK_LOCKOUT_MS.
    this.actionLockedUntil = 0

    // Piloting state — only meaningful for the player's hero (Wando), but
    // harmless to carry on every hero. yaw=0 faces -Z (an ally's "forward");
    // an enemy hero never pilots, so it's never actually flown this way.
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
    this.yaw += this.steer.x * STEER_TURN_RATE * dt
    this.pitch = clamp(this.pitch + this.steer.y * STEER_TURN_RATE * dt, -PITCH_LIMIT, PITCH_LIMIT)

    const speed = now < this.turboUntil ? this.speed * TURBO_SPEED_MULTIPLIER : this.speed
    const forward = this.getForwardVector()
    this.mesh.position.addScaledVector(forward, speed * dt)

    const clampX = LANE_WIDTH * 3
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
  recomputeStats(level, equippedModules) {
    const levelsGained = level - 1
    let attack = WANDO_DAMAGE + levelsGained * LEVEL_UP_ATTACK_PER_LEVEL
    let defense = levelsGained * LEVEL_UP_DEFENSE_PER_LEVEL
    let speed = WANDO_SPEED + levelsGained * LEVEL_UP_SPEED_PER_LEVEL
    let bonusMaxHp = 0
    let cooldownReduction = 0
    let goldGainBonus = 0
    let hasScanner = false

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
      if (mod.enemyScanner) hasScanner = true
    }

    this.damage = attack
    this.defense = Math.min(0.75, defense) // cap so damage can never hit ~0
    this.speed = speed
    this.cooldownReduction = Math.min(0.75, cooldownReduction)
    this.goldGainBonus = goldGainBonus
    this.hasScanner = hasScanner

    const newMaxHp = this.baseMaxHp + bonusMaxHp
    this.hp += newMaxHp - this.maxHp // grow/shrink current HP by the same delta
    this.maxHp = newMaxHp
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
    this.mesh.position.set(this.spawnPoint.x, this.spawnPoint.y, this.spawnPoint.z)
    this.yaw = this.team === TEAM.ALLY ? 0 : Math.PI
    this.pitch = 0
    this.turboUntil = 0
    this.actionLockedUntil = 0
    this.lastAttackAt = now
    this.lastAbilityAt = now
  }
}
