// The match rules, with no rendering, DOM or player economy: units,
// spatial queries, the per-tick update order, mob waves, respawns, AI-hero
// XP rewards and the win check. One implementation shared by every place
// that runs a match:
//
//   - World.js (the live game) extends it with the scene, the player's
//     gold/XP/shop, the event log and dev tools.
//   - aiTrees/matchSim.js runs it headless, as fast as the CPU allows,
//     for AI tuning (CLI, Match Sim page, dev-server API).
//   - editorMain.js's sandbox uses its queries and projectiles with
//     hand-placed units.
//
// So a rule added here applies everywhere at once. Anything that only the
// live game needs goes in a subclass hook, never in a copy of this file.
//
// Hooks a subclass (or caller) may override:
//   onUnitAdded(unit)    a unit joined the match (World adds its mesh)
//   onUnitRemoved(unit)  a dead mob was cleaned up (World disposes its mesh)
//   onUnitDeath(unit, { goldPaid })  after rewards are paid (goldPaid:
//                        Map of hero -> gold this death paid them)
//   traceFor(unit)       a trace object to record that unit's tree, or undefined
//   stepPlayer(hero, now, dt, options)  how a player-piloted hero moves
//
// Commands (the player's controller in main.js calls these; they enforce
// the rules, so the UI never has to): fireGun, useSpecial,
// useRoleAbility, buyModule, sellModule, spendAbilityPoint. Queries for the HUD:
// specialCooldownMs, canShop.
import { aiStep, attackOnlyStep, manualAttack } from '../ai.js'
import { runTree } from '../aiTrees/interpreter.js'
import { createProjectileSystem } from '../projectiles.js'
import { Mob, randomLaneX } from '../entities/Mob.js'
import { Tower } from '../entities/Tower.js'
import { Stronghold } from '../entities/Stronghold.js'
import { Hero } from '../entities/Hero.js'
import { random, getRandomState, setRandomState } from '../rng.js'
import { saveUnit, createUnit, restoreTree, linkUnit } from './matchSave.js'
import { nearestEnemyInRadius, unitsInRadius } from './queries.js'
import { SpatialGrid } from './SpatialGrid.js'
import {
  TEAM,
  BASE_Z,
  LANE_X,
  TOWER_Z,
  HERO_ROLES,
  MOB_WAVE_SIZE,
  MOB_WAVE_INTERVAL_MS,
  MOB_SPAWN_STAGGER_MS,
  MOB_SEPARATION_RADIUS,
  NEARBY_KILL_RADIUS,
  NEARBY_KILL_SHARE,
  XP_FOR_MOB_KILL,
  XP_FOR_TOWER_KILL,
  XP_FOR_ACE_KILL,
  XP_FOR_HERO_KILL,
  GOLD_FOR_MOB_KILL,
  GOLD_FOR_TOWER_KILL,
  GOLD_FOR_ACE_KILL,
  GOLD_FOR_HERO_KILL,
  ABILITY_TIER_COOLDOWN_MULT,
  SPECIAL_SLOTS,
  MODULE_CATALOG,
  SHOP_RADIUS,
  BASE_REPAIR_PER_SEC,
  randomHeroSpawn,
  otherTeam,
} from '../config.js'

export const TEAMS = [TEAM.ALLY, TEAM.ENEMY]

// Every attack/ability routes purely cosmetic callbacks through
// `sim.effects`. Headless runs use this no-op version.
export function createNullEffects() {
  return {
    triggerAttackEffect() {},
    trackProjectile() {},
    spawnExplosion() {},
    spawnBlast() {},
    trackVisual() {},
    setShieldActive() {},
    setBoosting() {},
    startAimLine() {},
    updateAimLine() {},
    cancelAimLine() {},
    update() {},
  }
}

// Whether a hero's death pays the bigger "main hero" reward: the player,
// or any hero labelled 'ace' (the enemy roamer, or either side's roamer in
// a headless match).
// Mobs are the only units numerous enough to need the spatial grid;
// heroes, towers and bases (at most ~20) are scanned directly. The grid is
// rebuilt at the start of each tick and around mob separation, and a mob
// moves well under MOB_GRID_SLACK between rebuilds (MOB_STATS.speed × the
// largest dt, even turbo-boosted) — so widening every grid query by it
// keeps results exact. test/spatial.test.js checks that against a full
// scan over a whole match.
const MOB_GRID_CELL = 8
export const MOB_GRID_SLACK = 2

export function isMainHero(hero) {
  return hero.isPlayer || hero.aiTreeKey === 'ace'
}

export class Simulation {
  // `trees`: { [team]: { mob, tower, hero } }, each a list of tree root
  // nodes (a unit gets one at random, or heroes by lineup index — see
  // pickTree). `laneIndices`: which of LANE_X's lanes waves spawn into.
  constructor({ effects = createNullEffects(), trees = {}, laneIndices = LANE_X.map((_, i) => i) } = {}) {
    this.effects = effects
    this.trees = trees
    this.laneIndices = laneIndices
    this.heroes = []
    this.towers = []
    this.mobs = []
    this.strongholds = {}
    // Every non-mob unit (heroes, towers, strongholds), and the grid over
    // mobs — see MOB_GRID_SLACK.
    this._fewUnits = []
    this._mobGrid = new SpatialGrid(MOB_GRID_CELL)
    this._candidates = [] // reused by every query
    // Every unit gets a match-unique `id` (addUnit) that never changes, so
    // a reference to it (a target, a killer, a projectile's owner) can be
    // written down as a number and looked up again — see refOf/unitById.
    // A unit leaves the map when it leaves the match (a cleaned-up mob, a
    // replaced stronghold); dead heroes and towers stay.
    this._nextUnitId = 1
    this._unitsById = new Map()
    this.matchOver = false
    this.winner = null
    this._waveTimer = Object.fromEntries(TEAMS.map((team) => [team, MOB_WAVE_INTERVAL_MS]))
    this._pendingSpawns = []
    this.projectiles = createProjectileSystem(this)
  }

  // ---- hooks (no-ops here) -------------------------------------------
  onUnitAdded() {}
  onUnitRemoved() {}
  onUnitDeath() {}
  traceFor() {
    return undefined
  }
  stepPlayer(hero, now, dt, { playerFrozen = false } = {}) {
    if (!playerFrozen) aiStep(hero, this, now, dt)
  }

  // ---- setup ---------------------------------------------------------

  // Same tree for the same slot on both teams — the live game's setup.
  static sameTreesForBothTeams(slots) {
    return Object.fromEntries(TEAMS.map((team) => [team, slots]))
  }

  // One tree from `slot`'s list for `team`. With `index` (a hero's place
  // in its lineup), heroes cycle through the list in order, so a batch of
  // headless matches compares trees evenly; without it, a random pick.
  // null when nothing is enabled — runTree treats that as a no-op unit.
  pickTree(team, slot, index) {
    const list = this.trees[team]?.[slot] ?? []
    if (!list.length) return null
    if (index === undefined) return list[Math.floor(random() * list.length)]
    return list[index % list.length]
  }

  // Adds any unit, routed by kind. Picks its AI tree unless the caller
  // already set one (`aiTree` present, even null). The player gets none.
  // Gives the unit the next free id, unless it already carries one (a
  // unit rebuilt from a saved match keeps its old id); ids already in the
  // match are refused.
  addUnit(unit, { treeIndex } = {}) {
    this._registerId(unit)
    unit.onDeath = () => this._handleDeath(unit)
    if (unit.kind === 'hero') this.heroes.push(unit)
    else if (unit.kind === 'tower') this.towers.push(unit)
    else if (unit.kind === 'mob') this.mobs.push(unit)
    else if (unit.kind === 'base') {
      const replaced = this.strongholds[unit.team]
      if (replaced) {
        this._fewUnits.splice(this._fewUnits.indexOf(replaced), 1)
        this._unitsById.delete(replaced.id)
      }
      this.strongholds[unit.team] = unit
    }
    if (unit.kind === 'mob') this._mobGrid.insert(unit)
    else this._fewUnits.push(unit)
    if (!('aiTree' in unit) && !unit.isPlayer && unit.kind !== 'base') {
      unit.aiTree = this.pickTree(unit.team, unit.kind, treeIndex)
    }
    this.onUnitAdded(unit)
    return unit
  }

  _registerId(unit) {
    if (unit.id == null) {
      unit.id = this._nextUnitId++
    } else {
      if (!Number.isInteger(unit.id) || unit.id < 1) throw new Error(`invalid unit id ${unit.id}`)
      this._nextUnitId = Math.max(this._nextUnitId, unit.id + 1)
    }
    if (this._unitsById.has(unit.id)) throw new Error(`unit id ${unit.id} is already in this match`)
    this._unitsById.set(unit.id, unit)
  }

  // ---- unit references -----------------------------------------------

  // The unit with this id, or null if none is in the match (never was, or
  // has left it). null/undefined in, null out.
  unitById(id) {
    return id == null ? null : this._unitsById.get(id) ?? null
  }

  // How to write down a reference to `unit`: its id while it's in this
  // match, else null. A reference to a mob that's already been cleaned up
  // (an old lastDamagedBy, a dead shooter's bolt) has nothing to point at
  // once the match is rebuilt, so it's dropped rather than kept dangling.
  refOf(unit) {
    return unit != null && this._unitsById.get(unit.id) === unit ? unit.id : null
  }

  // Strongholds and towers for both teams. `towersPerLane` is 2 (the
  // normal guarded pair, nearBase guarded by nearMid) or 1; `towerHp`/
  // `baseHp` override the config values (headless tuning only).
  buildMap({ towersPerLane = 2, towerHp, baseHp } = {}) {
    for (const team of TEAMS) {
      const stronghold = new Stronghold(team)
      if (baseHp) stronghold.maxHp = stronghold.hp = baseHp
      this.addUnit(stronghold)
      for (const lane of this.laneIndices) {
        const x = LANE_X[lane]
        const [nearBaseZ, nearMidZ] = TOWER_Z[team]
        // nearMid is built first so nearBase can name it as guardedBy, but
        // they are added in [nearBase, nearMid] order — the HUD's per-lane
        // tower icons rely on that order.
        const laneTowers = []
        if (towersPerLane >= 2) {
          const nearMid = new Tower(team, x, nearMidZ)
          laneTowers.push(new Tower(team, x, nearBaseZ, { guardedBy: nearMid }), nearMid)
        } else {
          laneTowers.push(new Tower(team, x, nearBaseZ))
        }
        for (const tower of laneTowers) {
          tower.lane = lane
          if (towerHp) tower.maxHp = tower.hp = towerHp
          this.addUnit(tower)
        }
      }
    }
  }

  // Each side's three heroes: a roaming Vanguard plus a Marksman and a
  // Sentinel starting on the outer lanes. `player` (optional) replaces the
  // ally Vanguard; every other roamer is labelled 'ace' for rewards.
  // `byLineup` gives each hero its lineup index for pickTree.
  spawnHeroes({ player = null, byLineup = false } = {}) {
    const outerLaneX = [LANE_X[0], LANE_X[LANE_X.length - 1]]
    for (const team of TEAMS) {
      const baseZ = BASE_Z[team]
      const roamSpawn = randomHeroSpawn(team)
      const lineup = [
        team === TEAM.ALLY && player ? player : new Hero(HERO_ROLES.VANGUARD, team, roamSpawn.x, roamSpawn.z, { aiTreeKey: 'ace' }),
        new Hero(HERO_ROLES.MARKSMAN, team, outerLaneX[0], baseZ - Math.sign(baseZ) * 6),
        new Hero(HERO_ROLES.SENTINEL, team, outerLaneX[1], baseZ - Math.sign(baseZ) * 6),
      ]
      lineup.forEach((hero, i) => {
        this.addUnit(hero, byLineup ? { treeIndex: i } : {})
        if (byLineup && !hero.isPlayer) hero.treeIndex = i
      })
    }
  }

  // ---- saving --------------------------------------------------------

  // The whole match as plain, JSON-safe data — units (see matchSave.js),
  // wave timers, shots in flight that can be written down (see
  // projectiles.js's toSave) and the RNG — for restoreSave to rebuild it
  // after a page reload. Units are listed in the order they were added,
  // so the rebuilt lists (and every tie-break that depends on them) match.
  // Dead mobs are skipped: the end of the tick would have cleaned them up.
  toSave() {
    const units = [...this._fewUnits, ...this.mobs.filter((m) => m.alive)]
    return {
      units: units.map((unit) => saveUnit(unit, this)),
      nextUnitId: this._nextUnitId,
      waveTimer: { ...this._waveTimer },
      pendingSpawns: this._pendingSpawns.map((s) => ({ ...s })),
      matchOver: this.matchOver,
      winner: this.winner,
      projectiles: this.projectiles.toSave((u) => this.refOf(u)),
      rng: getRandomState(),
    }
  }

  // Rebuilds a toSave() match inside this one, which must be freshly
  // constructed (no units yet) with the trees and lanes to play it with.
  // Units come back through addUnit (so onUnitAdded runs: World adds their
  // meshes), then get their references to each other. The RNG goes last,
  // so any random pick made while restoring doesn't shift its sequence.
  restoreSave(data) {
    if (this._unitsById.size) throw new Error('restoreSave needs an empty match')
    const restored = data.units.map((unitData) => {
      const unit = createUnit(unitData)
      restoreTree(unit, unitData, this)
      this.addUnit(unit, { treeIndex: unitData.treeIndex })
      return [unit, unitData]
    })
    for (const [unit, unitData] of restored) linkUnit(unit, unitData, this)
    this._nextUnitId = Math.max(this._nextUnitId, data.nextUnitId)
    Object.assign(this._waveTimer, data.waveTimer)
    this._pendingSpawns = data.pendingSpawns.map((s) => ({ ...s }))
    this.matchOver = data.matchOver
    this.winner = data.winner
    this.projectiles.restoreSave(data.projectiles, (id) => this.unitById(id))
    this._mobGrid.rebuild(this.mobs)
    setRandomState(data.rng)
    return this
  }

  // ---- queries -------------------------------------------------------

  // A fresh list of every living unit (heroes, towers, mobs, bases). For
  // per-frame callers outside the tick (rendering, HUD); the tick's own
  // queries use candidatesNear instead.
  allAlive() {
    const result = []
    for (const unit of this.heroes) if (unit.alive) result.push(unit)
    for (const unit of this.towers) if (unit.alive) result.push(unit)
    for (const unit of this.mobs) if (unit.alive) result.push(unit)
    for (const team of TEAMS) if (this.strongholds[team]?.alive) result.push(this.strongholds[team])
    return result
  }

  // Units that may lie within `radius` of (x, z) on the ground plane — a
  // superset; callers check exact distance and `alive`. `unitType` (as in
  // nearestEnemyInRadius) skips the lists that can't match. Returns a
  // shared array that the next call overwrites, so use it right away.
  candidatesNear(x, z, radius, unitType) {
    const out = this._candidates
    out.length = 0
    if (unitType !== 'mob') for (const unit of this._fewUnits) out.push(unit)
    if (!unitType || unitType === 'any' || unitType === 'mob') this._mobGrid.query(x, z, radius + MOB_GRID_SLACK, out)
    return out
  }

  nearestEnemyInRadius(unit, radius, unitType, attackingKind, hpBelowPct) {
    const candidates = this.candidatesNear(unit.position.x, unit.position.z, radius, unitType)
    return nearestEnemyInRadius(candidates, unit, radius, unitType, attackingKind, hpBelowPct)
  }

  unitsInRadius(position, radius, team) {
    return unitsInRadius(this.candidatesNear(position.x, position.z, radius), position, radius, team)
  }

  // ---- rewards -------------------------------------------------------

  // Share of a kill's reward `beneficiary` earns: all of it for the
  // killing blow, `nearbyShare` for being alive within NEARBY_KILL_RADIUS
  // (an assist), else nothing. Never for a same-team death.
  rewardFraction(unit, nearbyShare, beneficiary) {
    if (!beneficiary || unit.team === beneficiary.team) return 0
    if (unit.lastDamagedBy === beneficiary) return 1
    return nearbyShare > 0 && this._heroNear(beneficiary, unit) ? nearbyShare : 0
  }

  _heroNear(hero, unit) {
    if (!hero?.alive) return false
    const dx = hero.position.x - unit.position.x
    const dz = hero.position.z - unit.position.z
    return dx * dx + dz * dz <= NEARBY_KILL_RADIUS * NEARBY_KILL_RADIUS
  }

  // What a death pays the hero credited with it: gold and XP, and the
  // share an assisting hero nearby gets of each (see rewardFraction).
  rewardFor(unit) {
    if (unit.kind === 'mob') return { gold: GOLD_FOR_MOB_KILL, goldShare: 0, xp: XP_FOR_MOB_KILL, xpShare: NEARBY_KILL_SHARE }
    if (unit.kind === 'tower') {
      return { gold: GOLD_FOR_TOWER_KILL, goldShare: NEARBY_KILL_SHARE, xp: XP_FOR_TOWER_KILL, xpShare: NEARBY_KILL_SHARE }
    }
    if (unit.kind === 'hero') {
      const main = isMainHero(unit)
      return { gold: main ? GOLD_FOR_ACE_KILL : GOLD_FOR_HERO_KILL, goldShare: 0, xp: main ? XP_FOR_ACE_KILL : XP_FOR_HERO_KILL, xpShare: 0 }
    }
    return { gold: 0, goldShare: 0, xp: 0, xpShare: 0 }
  }

  // Pays every hero (player or AI, same rules) its share of a death:
  // gold, boosted by the Salvage Scanner module, and XP.
  // Returns a Map of hero -> gold paid, for the kill log.
  _payRewards(unit) {
    const { gold, goldShare, xp, xpShare } = this.rewardFor(unit)
    const goldPaid = new Map()
    for (const hero of this.heroes) {
      const goldFraction = gold ? this.rewardFraction(unit, goldShare, hero) : 0
      if (goldFraction > 0) {
        const amount = Math.round(gold * goldFraction * (1 + (hero.goldGainBonus || 0)))
        hero.loadout.gold += amount
        goldPaid.set(hero, amount)
      }
      const xpFraction = xp ? this.rewardFraction(unit, xpShare, hero) : 0
      if (xpFraction > 0) hero.addXp(Math.round(xp * xpFraction))
    }
    return goldPaid
  }

  _handleDeath(unit) {
    if (unit.kind === 'tower') {
      this.effects.cancelAimLine(unit) // in case it died mid-telegraph
      // Its tree never runs again, so clear the aim it was holding — the
      // HUD's "under fire" warning reads attackTarget.
      unit.attackTarget = null
    }
    const goldPaid = this._payRewards(unit)
    this.onUnitDeath(unit, { goldPaid })
  }

  // ---- commands ------------------------------------------------------

  // The hero's gun. `aimRay` is the player's crosshair line; `onHit`
  // fires when a bolt lands. Locked out briefly after a collision bounce.
  fireGun(hero, now, aimRay, onHit) {
    if (!hero.alive || now < hero.actionLockedUntil || hero.isStunned(now)) return false
    // The kit hears about every landed bolt (Missile Boat paints locks).
    const kitHit = hero.kit.onGunHit
      ? (target, point, at) => {
          hero.kit.onGunHit(target, at, this)
          onHit?.(target, point, at)
        }
      : onHit
    const fired = manualAttack(hero, this, now, aimRay, kitHit)
    // ...and about every trigger pull that fired (Wingman's mirror fire).
    if (fired) hero.kit.onGunFire?.(aimRay, now, this)
    return fired
  }

  // Which slot ('slot1'..'slot3') `id` names for this hero: a slot id
  // itself, or an ability id from its kit (e.g. a bot tree's 'rocket').
  // null if its kit has no such ability.
  specialSlot(hero, id) {
    if (SPECIAL_SLOTS.includes(id)) return id
    const index = hero.kit.abilities.findIndex((a) => a.id === id)
    return index === -1 ? null : SPECIAL_SLOTS[index]
  }

  // Cooldown of a special (slot or ability id) for this hero: `baseMs`
  // (the kit ability's own by default; an AI tree may pass its own), cut
  // by the Cooldown Coil module and by the slot's tier.
  specialCooldownMs(hero, id, baseMs) {
    const slot = this.specialSlot(hero, id)
    if (!slot) return Infinity
    const tier = hero.loadout.abilityTiers[slot] ?? 0
    const base = baseMs ?? hero.kit.abilities[SPECIAL_SLOTS.indexOf(slot)].cooldownMs
    return base * (1 - (hero.cooldownReduction || 0)) * ABILITY_TIER_COOLDOWN_MULT[tier]
  }

  // Whether that special is off cooldown (ignores unlocks).
  specialReady(hero, id, now, baseMs) {
    const slot = this.specialSlot(hero, id)
    return !!slot && now - hero.lastSpecialAt[slot] >= this.specialCooldownMs(hero, slot, baseMs)
  }

  // Uses a special (slot or ability id) if this hero has it unlocked and
  // it's off cooldown. The player aims with `aimRay` (the crosshair line);
  // a bot passes `target` (and optionally its tree's own base cooldown).
  // The ability itself may still decline (e.g. a bot's rocket out of
  // range), which costs no cooldown.
  useSpecial(hero, id, now, { aimRay, target, baseCooldownMs } = {}) {
    const slot = this.specialSlot(hero, id)
    if (!slot || !hero.alive || hero.isStunned(now) || !hero.loadout.isUnlocked(slot)) return false
    if (!this.specialReady(hero, slot, now, baseCooldownMs)) return false
    const index = SPECIAL_SLOTS.indexOf(slot)
    const ability = hero.kit.abilities[index]
    if (ability.blockedByCollisionLockout && now < hero.actionLockedUntil) return false
    const tier = hero.loadout.abilityTiers[slot] ?? 0
    if (!ability.use({ hero, world: this, now, aimRay, target, tier })) return false
    hero.lastSpecialAt[slot] = now
    return true
  }

  // Puts a special straight back off cooldown (combo refunds).
  resetSpecial(hero, id) {
    const slot = this.specialSlot(hero, id)
    if (slot) hero.lastSpecialAt[slot] = -Infinity
  }

  // The hero's role ability (Guard Up, Piercing Shot...), on its own cooldown.
  useRoleAbility(hero, now) {
    if (!hero.alive || !hero.canUseAbility(now)) return false
    hero.useAbility(hero.currentTarget, this, now)
    return true
  }

  // Shopping is allowed near your own base, or while dead (respawn time
  // can be spent gearing up).
  canShop(hero) {
    const base = this.strongholds[hero.team]
    return !hero.alive || (!!base && hero.distanceTo(base) <= SHOP_RADIUS)
  }

  // Inside your own base's dome (the shop zone) a hero's hull is repaired
  // gradually. `hero.repairing` lets the renderer show it.
  _repairAtBase(hero, dt) {
    const base = this.strongholds[hero.team]
    hero.repairing = false
    if (!hero.alive || !base?.alive || hero.hp >= hero.maxHp) return
    if (hero.distanceTo(base) > SHOP_RADIUS) return
    hero.hp = Math.min(hero.maxHp, hero.hp + hero.maxHp * BASE_REPAIR_PER_SEC * dt)
    hero.repairing = true
  }

  // Buys and equips a module (see Loadout.buy). Returns { ok, reason }.
  buyModule(hero, moduleId) {
    if (!this.canShop(hero)) return { ok: false, reason: 'not at base' }
    const result = hero.loadout.buy(MODULE_CATALOG.find((m) => m.id === moduleId))
    if (result.ok) hero.recomputeStats()
    return result
  }

  // Sells the module in inventory slot `index` for half what was paid
  // (see Loadout.sell). Same place rule as buying. Returns { ok, reason }.
  sellModule(hero, index) {
    if (!this.canShop(hero)) return { ok: false, reason: 'not at base' }
    const result = hero.loadout.sell(index)
    if (result.ok) hero.recomputeStats()
    return result
  }

  spendAbilityPoint(hero, abilityId) {
    return hero.loadout.spendAbilityPoint(abilityId)
  }

  // ---- tick ----------------------------------------------------------

  // One simulation step. `options` is passed to stepPlayer (World passes
  // { playerFrozen } while the shop is open).
  update(dt, now, options = {}) {
    if (this.matchOver) return
    this._mobGrid.rebuild(this.mobs)

    for (const hero of this.heroes) {
      this._repairAtBase(hero, dt)
      if (!hero.alive) {
        // The player respawns through game/pilotCamera.js's crash sequence instead.
        if (!hero.isPlayer && now >= hero.deadUntil) hero.respawn(now)
        continue
      }
      if (hero.isPlayer) this.stepPlayer(hero, now, dt, options)
      else if (!hero.isStunned(now)) runTree(hero.aiTree, hero, this, now, dt, this.traceFor(hero))
      this.effects.setShieldActive(hero, now < hero.damageReductionUntil)
      this.effects.setBoosting(hero, now < hero.turboUntil || hero.isDashing(now))
    }
    // Kits tick even while their hero is dead — a placed pylon or flame
    // trail outlives its owner.
    for (const hero of this.heroes) hero.kit.update?.(this, dt, now)

    for (const mob of this.mobs) {
      mob._tickStartX = mob.position.x
      mob._tickStartZ = mob.position.z
      if (!mob.isStunned(now)) runTree(mob.aiTree, mob, this, now, dt, this.traceFor(mob))
      mob.followTerrain()
    }
    this._mobGrid.rebuild(this.mobs)
    this._separateMobs()
    this._mobGrid.rebuild(this.mobs)
    this._faceMobMovement()

    for (const tower of this.towers) {
      if (tower.isStunned(now)) continue
      runTree(tower.aiTree, tower, this, now, dt, this.traceFor(tower))
    }
    for (const stronghold of Object.values(this.strongholds)) {
      if (!stronghold.isStunned(now)) attackOnlyStep(stronghold, this, now)
    }

    // After every unit has moved and fired, so velocities and swept
    // projectile paths both reflect this tick's positions.
    this.projectiles.update(dt, now)

    this._cleanupDeadMobs()
    this._spawnWaves(dt)
    this._checkWinCondition()
  }

  // Pairwise depenetration so mobs converging on one spot don't stack.
  // Each mob only checks its grid neighbours; pairs are still resolved in
  // mob-list order (a before b when a comes first), as a full pairwise
  // pass would, so the result doesn't depend on the grid's layout.
  _separateMobs() {
    const minDist = MOB_SEPARATION_RADIUS * 2
    for (let i = 0; i < this.mobs.length; i++) this.mobs[i]._listIndex = i
    const near = this._candidates
    for (let i = 0; i < this.mobs.length; i++) {
      const a = this.mobs[i]
      if (!a.alive) continue
      near.length = 0
      this._mobGrid.query(a.position.x, a.position.z, minDist + MOB_GRID_SLACK, near)
      if (near.length < 2) continue
      near.sort(byListIndex)
      for (let k = 0; k < near.length; k++) {
        const b = near[k]
        if (b._listIndex <= i || !b.alive) continue
        const dx = b.position.x - a.position.x
        const dz = b.position.z - a.position.z
        const dist = Math.hypot(dx, dz)
        if (dist >= minDist) continue
        // Exact overlap (rare): push along an arbitrary axis.
        const nx = dist > 1e-6 ? dx / dist : 1
        const nz = dist > 1e-6 ? dz / dist : 0
        const push = (minDist - dist) / 2
        a.position.x -= nx * push
        a.position.z -= nz * push
        b.position.x += nx * push
        b.position.z += nz * push
      }
    }
  }

  // Faces each mob along its net movement this tick (seek plus separation
  // pushes), so a crowd doesn't visibly slide sideways. Cosmetic.
  _faceMobMovement() {
    for (const mob of this.mobs) {
      if (mob._tickStartX === undefined) continue
      const dx = mob.position.x - mob._tickStartX
      const dz = mob.position.z - mob._tickStartZ
      if (dx * dx + dz * dz > 1e-6) mob.mesh.rotation.y = Math.atan2(dx, -dz)
    }
  }

  // Compacts this.mobs in place (no new array per tick).
  _cleanupDeadMobs() {
    let kept = 0
    for (let i = 0; i < this.mobs.length; i++) {
      const mob = this.mobs[i]
      if (mob.alive) {
        this.mobs[kept++] = mob
      } else {
        this._unitsById.delete(mob.id)
        this.onUnitRemoved(mob)
      }
    }
    this.mobs.length = kept
  }

  _spawnWaves(dt) {
    for (const team of TEAMS) {
      this._waveTimer[team] -= dt * 1000
      if (this._waveTimer[team] <= 0) {
        this._waveTimer[team] = MOB_WAVE_INTERVAL_MS
        for (let i = 0; i < MOB_WAVE_SIZE; i++) {
          // Round-robin across the lanes so each gets an equal share.
          const lane = this.laneIndices[i % this.laneIndices.length]
          this._pendingSpawns.push({ team, lane, at: i * MOB_SPAWN_STAGGER_MS })
        }
      }
    }
    const pending = this._pendingSpawns
    let kept = 0
    for (let i = 0; i < pending.length; i++) {
      const spawn = pending[i]
      spawn.at -= dt * 1000
      if (spawn.at > 0) pending[kept++] = spawn
      else this.spawnMob(spawn.team, spawn.lane)
    }
    pending.length = kept
  }

  spawnMob(team, lane = 1) {
    const laneX = randomLaneX(lane)
    const spawn = this._randomMobSpawnPoint(team, lane, laneX)
    return this.addUnit(new Mob(team, spawn.x, spawn.z, laneX))
  }

  // Mobs come from the base, or from any still-standing tower of that
  // side in the mob's own lane (a destroyed tower stops contributing).
  _randomMobSpawnPoint(team, lane, laneX) {
    const points = [{ x: 0, z: BASE_Z[team] }]
    for (const tower of this.towers) {
      if (tower.team === team && tower.alive && Math.abs(tower.position.x - LANE_X[lane]) < 1) {
        points.push({ x: laneX, z: tower.position.z })
      }
    }
    return points[Math.floor(random() * points.length)]
  }

  _checkWinCondition() {
    for (const team of TEAMS) {
      if (this.strongholds[team] && this.strongholds[team].hp <= 0) {
        this.matchOver = true
        this.winner = otherTeam(team)
      }
    }
  }
}

function byListIndex(a, b) {
  return a._listIndex - b._listIndex
}
