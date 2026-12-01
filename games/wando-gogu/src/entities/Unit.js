import * as THREE from 'three'
import { SHIELD_DAMAGE_REDUCTION, TOWER_PROTECTED_DAMAGE_REDUCTION } from '../config.js'

// Shared base for every combat entity (hero, mob, tower, base). Holds game
// state; the Three.js mesh is a plain property, not inherited — see
// .scratch/wando-gogu-arts/map.md for the overall design.
export class Unit {
  constructor({ team, kind, hp, damage, attackRange, attackIntervalMs, aimMs = 0, mesh, speed = 0 }) {
    this.team = team
    this.kind = kind // 'hero' | 'mob' | 'tower' | 'base'
    this.maxHp = hp
    this.hp = hp
    this.shield = 0
    // Flat damage-reduction fraction (0..~0.6) — only the player ever has a
    // nonzero value, from her defense stat (level growth + armor modules).
    // See Hero.recomputeStats.
    this.defense = 0
    this.damage = damage
    this.attackRange = attackRange
    this.attackIntervalMs = attackIntervalMs
    // How long Attack (blockLibrary.js) aims before a committed shot
    // actually lands — a property of what kind of unit this is, not
    // something a tree specifies. 0 (every unit but towers) means instant;
    // see TOWER_STATS.aimMs for the one case that telegraphs.
    this.aimMs = aimMs
    this.mesh = mesh
    // A bounding-sphere radius of the mesh's own geometry — ai.js's
    // findForwardTarget adds this to its hit tolerance, so a shot that
    // visually clips a big target (a tower or base is much wider than a
    // hero/mob) still registers, not just one aimed at its exact center
    // point. Computed generically from whatever mesh/group was built, so it
    // never needs manual upkeep if a visual changes size.
    this.hitRadius = new THREE.Box3().setFromObject(mesh).getBoundingSphere(new THREE.Sphere()).radius
    this.speed = speed
    this.alive = true
    // Set the moment a shot actually fires (not when aiming starts) — the
    // one true cooldown gate (see canAttack/Attack, blockLibrary.js).
    // Persists regardless of which action the tree calls on later ticks,
    // so swapping away from Attack and back can't be used to dodge it.
    this.lastAttackAt = -Infinity
    // Set by blockLibrary.js's Move/Attack actions whenever either finds
    // someone (cleared to null when it doesn't) — persists past this tick,
    // unlike the per-tick ctx blackboard, so another unit's own tree can
    // ask "is this candidate currently targeting a tower?" via Move/
    // Attack's attackingKind filter.
    this.currentTarget = null
    // Attack's own in-progress-aim state — see blockLibrary.js's 'attack'.
    // attackTarget is null whenever idle (not currently aiming at
    // anything); attackAimStart is only meaningful while it's set.
    // attackLastTickAt is purely so Attack can tell whether it actually ran
    // on the immediately preceding tick — if a gap is detected (the tree
    // picked a different action, e.g. Move, for at least one tick), any
    // in-progress aim is interrupted. None of this touches lastAttackAt
    // above, which is what actually gates the cooldown.
    this.attackTarget = null
    this.attackAimStart = 0
    this.attackLastTickAt = null
    this.lastDamagedBy = null // who most recently hit this unit — see World.awardGold
    // Only ever set on the player's hero, by main.js, while the dev-only AI
    // debug mode is active — she's frozen and can't bounce off collisions
    // or dodge while spectating, so without this she'd just stand there and
    // get farmed by whatever's still fighting nearby.
    this.invulnerable = false
    // Set by ai.js's activateShield (Wando's third special action) — a
    // temporary flat damage-reduction *multiplier* while now < this
    // timestamp, distinct from `this.shield` above (the Guard Up ability's
    // flat HP-absorption pool): this halves damage instead of soaking a
    // fixed amount of it, and expires on its own rather than being
    // consumed. See config.js's SHIELD_DAMAGE_REDUCTION/SHIELD_DURATION_MS.
    this.damageReductionUntil = 0
  }

  get position() {
    return this.mesh.position
  }

  distanceTo(other) {
    return this.position.distanceTo(other.position)
  }

  canAttack(now) {
    return now - this.lastAttackAt >= this.attackIntervalMs
  }

  attack(target, now) {
    this.lastAttackAt = now
    target.takeDamage(this.damage, this)
  }

  // `attacker` is optional (e.g. nothing currently damages without one, but
  // this stays permissive) and is recorded on every hit, not just the killing
  // one, so by the time HP reaches 0 it already reflects whoever landed it —
  // World.js uses this to credit gold only for the player's own kills.
  takeDamage(amount, attacker) {
    if (!this.alive || this.invulnerable) return
    this.lastDamagedBy = attacker
    if (this.defense > 0) amount *= 1 - this.defense
    if (performance.now() < this.damageReductionUntil) amount *= 1 - SHIELD_DAMAGE_REDUCTION
    if (this.guardedBy?.alive) amount *= 1 - TOWER_PROTECTED_DAMAGE_REDUCTION
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount)
      this.shield -= absorbed
      amount -= absorbed
    }
    this.hp -= amount
    if (this.hp <= 0) {
      this.hp = 0
      this.die()
    }
  }

  // Subclasses override this for a visual death state (e.g. Tower's rubble
  // pile). `onDeath` is a separate, optional callback assigned externally
  // (World.js uses it for gold) so World doesn't need subclass-specific
  // knowledge and subclasses don't need a World reference.
  die() {
    this.alive = false
    this.onDeath?.(this)
  }
}
