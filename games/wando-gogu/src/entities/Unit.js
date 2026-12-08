import { SHIELD_DAMAGE_REDUCTION, TOWER_PROTECTED_DAMAGE_REDUCTION, HIT_SPHERE } from '../config.js'

// Shared base for every combat entity (hero, mob, tower, base). Holds game
// state, including its own `position`; the Three.js mesh is only a view of
// it, copied over by syncMesh() once per frame (World.update). Gameplay
// code reads and writes `unit.position`, never `unit.mesh.position`.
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
    // Starts wherever the subclass placed the mesh, then owns it from here.
    this.position = mesh.position.clone()
    // projectiles.js tests every shot's path against this sphere (radius
    // scaled per kind by HIT_RADIUS_SCALE), so a big target is genuinely
    // easier to hit. hitCenterY is the center's height above `position`,
    // which is also where shots are aimed and fired from. From config
    // (HIT_SPHERE), not the model — see there.
    this.hitRadius = HIT_SPHERE[kind]?.radius ?? 1
    this.hitCenterY = HIT_SPHERE[kind]?.centerY ?? 0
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
    this.abilityPower = 0 // heroes raise it with modules — see specials/power.js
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
    // Kit crowd control (src/specials/): a stunned unit doesn't act (its
    // tree is skipped; the player can't fire or use specials) until then.
    this.stunnedUntil = 0
    // Set by Strato Bomber's Climb Out: mobs, towers and bases can't pick
    // this unit as a target (see sim/queries.js).
    this.outOfReach = false
  }

  isStunned(now) {
    return now < this.stunnedUntil
  }

  // Copies simulation state onto the mesh. Rotation stays owned by the
  // mesh (it is purely visual), so only position is copied.
  syncMesh() {
    this.mesh.position.copy(this.position)
  }

  distanceTo(other) {
    return this.position.distanceTo(other.position)
  }

  canAttack(now) {
    return now - this.lastAttackAt >= this.attackIntervalMs
  }

  // Instant (melee) hit. Ranged units go through projectiles.js's
  // unitAttack instead, which fires a real, aimable projectile.
  attack(target, now) {
    this.lastAttackAt = now
    target.takeDamage(this.damage, this, now)
  }

  // `attacker` is optional (e.g. nothing currently damages without one, but
  // this stays permissive) and is recorded on every hit, not just the killing
  // one, so by the time HP reaches 0 it already reflects whoever landed it —
  // World.js uses this to credit gold only for the player's own kills.
  // `now` is required: always the tick's own timestamp, never the wall
  // clock, so a fast-forwarded headless match behaves like the live game.
  // `ignoreGuard` skips a guarded tower's damage reduction (Bunker Buster).
  takeDamage(amount, attacker, now, { ignoreGuard = false } = {}) {
    if (!this.alive || this.invulnerable) return
    this.lastDamagedBy = attacker
    if (this.defense > 0) amount *= 1 - this.defense
    if (now < this.damageReductionUntil) amount *= 1 - SHIELD_DAMAGE_REDUCTION
    if (this.guardedBy?.alive && !ignoreGuard) amount *= 1 - TOWER_PROTECTED_DAMAGE_REDUCTION
    // A hero's special kit may reduce or bank incoming damage (Hero
    // defines this; other units don't).
    if (this.modifyIncomingDamage) amount = this.modifyIncomingDamage(amount, attacker, now)
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount)
      this.shield -= absorbed
      amount -= absorbed
    }
    this.hp -= amount
    if (this.hp <= 0) {
      this.hp = 0
      this.die(now)
    }
  }

  // Subclasses override this for a visual death state (e.g. Tower's rubble
  // pile). `onDeath` is a separate, optional callback assigned externally
  // (World.js uses it for gold) so World doesn't need subclass-specific
  // knowledge and subclasses don't need a World reference. `now` is unused
  // at this base level but threaded through so Hero's override (which needs
  // it for its respawn timer) never has to fall back to the wall clock.
  die(now) {
    this.alive = false
    this.onDeath?.(this)
  }
}
