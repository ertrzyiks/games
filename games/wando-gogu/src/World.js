import { aiStep, attackOnlyStep } from './ai.js'
import { Mob, randomLaneX } from './entities/Mob.js'
import { createEffectsSystem } from './effects.js'
import { createProjectileSystem } from './projectiles.js'
import { createRubbleMesh, createMobMesh, createTowerMesh, createBaseMesh, createPlayerShipMesh, reloadModelAssignments } from './visuals.js'
import { runTree } from './aiTrees/interpreter.js'
import { getTreesForUnitType } from './aiTrees/registry.js'
import { terrainHeightAt } from './terrain.js'
import {
  TEAM,
  BASE_Z,
  LANE_X,
  MOB_WAVE_SIZE,
  MOB_WAVE_INTERVAL_MS,
  MOB_SPAWN_STAGGER_MS,
  GOLD_FOR_MOB_KILL,
  GOLD_FOR_TOWER_KILL,
  XP_FOR_MOB_KILL,
  XP_FOR_TOWER_KILL,
  XP_FOR_ACE_KILL,
  GOLD_FOR_ACE_KILL,
  GOLD_FOR_HERO_KILL,
  XP_FOR_HERO_KILL,
  NEARBY_KILL_RADIUS,
  NEARBY_KILL_SHARE,
  MAX_LEVEL,
  xpForLevel,
  ABILITY_IDS,
  ABILITY_MAX_TIER,
  ABILITY_POINTS_PER_LEVEL,
  MODULE_CATALOG,
  MODULE_SLOT,
  SHOP_RADIUS,
  MAX_LOG_ENTRIES,
  MOB_SEPARATION_RADIUS,
  otherTeam,
} from './config.js'

// Orchestrates every unit's AI/movement/attack tick, mob spawning, hero
// respawns, and the win/lose check. See .scratch/wando-gogu-arts/map.md.
export class World {
  constructor(scene) {
    this.scene = scene
    this.heroes = []
    this.towers = []
    this.strongholds = {}
    this.mobs = []
    this.matchOver = false
    this.winner = null
    this._waveTimer = {
      [TEAM.ALLY]: MOB_WAVE_INTERVAL_MS,
      [TEAM.ENEMY]: MOB_WAVE_INTERVAL_MS,
    }
    this._pendingSpawns = []
    this.effects = createEffectsSystem(scene)
    // Gameplay projectiles (hit detection lives here, not in effects —
    // effects only draws them). See projectiles.js.
    this.projectiles = createProjectileSystem(this)
    this.gold = 0 // see GOLD_FOR_*; spent in the shop (see buyModule)
    this.xp = 0
    this.level = 1
    // Unspent ability points (see addXp/spendAbilityPoint) and each special
    // attack's current tier — 0 = locked/unusable, up to ABILITY_MAX_TIER.
    this.abilityPoints = 0
    this.abilityTiers = Object.fromEntries(ABILITY_IDS.map((id) => [id, 0]))
    // 3 specialized slots (exactly one cannon/armor/engine at a time) + 3
    // generic utility slots — see config.js's MODULE_CATALOG/MODULE_SLOT.
    this.equippedModules = { cannon: null, armor: null, engine: null, utility: [null, null, null] }
    // Event log — "X destroyed Y" for every kill except mob-vs-mob (too
    // frequent/low-value to be worth reading) — see _logKill. Capped so a
    // long match doesn't grow this unboundedly; the HUD only ever shows the
    // last few anyway. Entries are { id, key, subject, verb, object, count,
    // gold }
    // (subject/object = { label, team }): a kill identical to
    // the latest entry bumps its count ("Player destroyed Mob (x3)") instead
    // of adding a new line. eventLogVersion increments on every change (new
    // entry or bump) so the HUD knows when to re-sync.
    this.eventLog = []
    this.eventLogVersion = 0
    this._nextLogId = 1
    // Decision trees for mob/tower/hero behavior — see aiTrees/registry.js.
    // Each slot can have more than one tree enabled at once (editor.html's
    // unit-profile page); which one an individual unit actually runs is
    // picked at random, once, when that unit is created — see _pickTree,
    // addHero/addTower/_spawnMob, and treeFor. Resolved once here (not
    // per-tick): editor.html edits the committed JSON files directly, so
    // picking up a change means reloading the page, same as any other
    // source edit (or the dev-only "Refresh Game Data" button — see reloadTrees).
    // Every hero — roaming 'ace' or lane-patrol 'hero' (see Hero.js's
    // aiTreeKey) — draws from this one 'hero' pool; aiTreeKey is just a
    // reward/spawn-role label now, not a separate tree slot.
    this._enabledTreesByKey = {
      mob: getTreesForUnitType('mob'),
      tower: getTreesForUnitType('tower'),
      hero: getTreesForUnitType('hero'),
    }
    // Dev-only in-game AI debug mode (main.js) — the single tree-driven
    // unit (a mob/tower/hero, never the player) currently being observed,
    // and the node id -> status trace its tree produced on the most recent
    // tick. null/empty outside debug mode, at zero cost to every other
    // unit's update (see interpreter.js's runNode: no trace object means
    // nothing gets recorded).
    this.debugUnit = null
    this.debugTrace = {}
  }

  setDebugUnit(unit) {
    this.debugUnit = unit
    this.debugTrace = {}
  }

  // A fresh trace object for the watched unit only (reset every tick, so
  // stale entries from a branch the tree took last time but not this time
  // don't linger) — undefined for everyone else, which runTree/runNode
  // treat as "don't bother recording."
  _traceFor(unit) {
    if (unit !== this.debugUnit) return undefined
    this.debugTrace = {}
    return this.debugTrace
  }

  // Dev-only "Refresh Game Data" button (main.js) — re-fetches the tree files from
  // editor.html's dev-server API (vite.config.js) and swaps them in, live,
  // without a page reload. Needed because that API's writes are
  // deliberately excluded from Vite's watcher (see vite.config.js), so the
  // static imports in aiTrees/registry.js this._enabledTreesByKey came
  // from at construction never update on their own — this is the manual
  // escape hatch for whoever's at the keyboard to pull in a tree they just
  // saved from the editor without losing the running match. Re-picks
  // every already-alive unit's own .aiTree too (see _pickTree), not just
  // future spawns — reasonable for a manual dev action even though it can
  // reshuffle who's running what mid-match.
  async reloadTrees() {
    const assignments = await fetch('/api/ai-assignments').then((r) => r.json())
    const entries = await Promise.all(
      ['mob', 'tower', 'hero'].map(async (key) => [
        key,
        (await Promise.all(assignments[key].map((id) => fetch(`/api/ai-trees/${id}`).then((r) => r.json())))).map((t) => t.root),
      ])
    )
    this._enabledTreesByKey = Object.fromEntries(entries)
    for (const mob of this.mobs) mob.aiTree = this._pickTree('mob')
    for (const tower of this.towers) tower.aiTree = this._pickTree('tower')
    for (const hero of this.heroes) if (!hero.isPlayer) hero.aiTree = this._pickTree('hero')
  }

  // Dev-only "Refresh Game Data" button's model half (main.js) — same idea
  // as reloadTrees above, for src/modelAssignments.json instead of AI
  // trees. Pulls the fresh assignment in (see visuals.js's
  // reloadModelAssignments) so every *future* mesh (a new mob wave, a
  // fresh match) picks it up, then rebuilds every mesh already on screen
  // that's actually driven by it — mobs/towers/the base always are; every
  // non-player hero on either team is too (createPlayerShipMesh defaults to
  // the 'fighter' assignment there); only the player's own already-picked
  // ship is unaffected.
  async reloadModels() {
    const fresh = await fetch('/api/model-assignments').then((r) => r.json())
    reloadModelAssignments(fresh)
    for (const mob of this.mobs) this._swapMesh(mob, () => createMobMesh(mob.team))
    for (const tower of this.towers) this._swapMesh(tower, () => createTowerMesh(tower.team))
    for (const stronghold of Object.values(this.strongholds)) this._swapMesh(stronghold, () => createBaseMesh(stronghold.team))
    for (const hero of this.heroes) {
      if (!hero.isPlayer) this._swapMesh(hero, () => createPlayerShipMesh(hero.team))
    }
  }

  // Replaces `unit.mesh` in place — same position/rotation, the old root
  // geometry/material disposed (same pattern as _cleanupDeadMobs; a unit's
  // shared child "parts" meshes are never disposed per-unit, by design —
  // see models/common.js's bakeUnit). Used by reloadModels only. The health
  // bar (attachHealthBar) is parented under the mesh it was attached to, so
  // without re-homing it here it'd get removed along with the old mesh and
  // go on updating off-screen, invisibly, forever.
  _swapMesh(unit, buildMesh) {
    const old = unit.mesh
    const next = buildMesh()
    next.position.copy(old.position)
    next.rotation.copy(old.rotation)
    if (unit.healthBar) next.add(unit.healthBar.pivot)
    this.scene.remove(old)
    old.geometry.dispose()
    old.material.dispose()
    this.scene.add(next)
    unit.mesh = next
  }

  // Both halves of "Refresh Game Data" together (main.js) — AI trees and
  // model assignments are independent files/systems, so there's no
  // ordering dependency between them.
  async reloadGameData() {
    await Promise.all([this.reloadTrees(), this.reloadModels()])
  }

  // One random tree from `key`'s enabled set (see aiTrees/registry.js and
  // _enabledTreesByKey) — called once per unit instance, at creation (see
  // addHero/addTower/_spawnMob), not re-rolled per tick: a tree's own
  // cooldowns/state assume the same tree keeps running. null (nothing
  // enabled for this slot) is a safe, silent no-op for that unit — see
  // interpreter.js's runTree.
  _pickTree(key) {
    const trees = this._enabledTreesByKey[key]
    if (!trees?.length) return null
    return trees[Math.floor(Math.random() * trees.length)]
  }

  // Which tree a given unit runs — set once per unit (see _pickTree) and
  // just read back here every tick. The player's own hero has no tree at
  // all — she's piloted (see update()'s isPlayer branch below).
  treeFor(unit) {
    return unit.isPlayer ? null : unit.aiTree ?? null
  }

  addHero(hero) {
    if (!hero.isPlayer) hero.aiTree = this._pickTree('hero')
    this.heroes.push(hero)
    this.scene.add(hero.mesh)
    hero.onDeath = () => {
      const goldBefore = this.gold
      // Every enemy hero pays out, not just whoever's running the Ace
      // tree — the outer-lane bot heroes are worth less (GOLD/
      // XP_FOR_HERO_KILL). Purely a reward-tuning choice keyed off
      // aiTreeKey, same as any other tree assignment — not a structural
      // distinction between kinds of hero. awardGold/awardXp/awardHeroXp
      // already ignore same-team deaths.
      const isMainHero = hero.isPlayer || hero.aiTreeKey === 'ace'
      this.awardGold(hero, isMainHero ? GOLD_FOR_ACE_KILL : GOLD_FOR_HERO_KILL)
      this.awardXp(hero, isMainHero ? XP_FOR_ACE_KILL : XP_FOR_HERO_KILL)
      this.awardHeroXp(hero, isMainHero ? XP_FOR_ACE_KILL : XP_FOR_HERO_KILL)
      this._logKill(hero, this.gold - goldBefore)
    }
  }

  addTower(tower) {
    tower.aiTree = this._pickTree('tower')
    this.towers.push(tower)
    this.scene.add(tower.mesh)
    tower.onDeath = () => {
      const goldBefore = this.gold
      this._onTowerDestroyed(tower)
      this._logKill(tower, this.gold - goldBefore)
    }
  }

  // Stops shooting happens for free (runTree already skips !alive units)
  // — this just adds the visual: swap the tower out for a rubble pile
  // instead of leaving a dead-but-still-standing tower, plus gold.
  _onTowerDestroyed(tower) {
    this.awardGold(tower, GOLD_FOR_TOWER_KILL, NEARBY_KILL_SHARE)
    this.awardXp(tower, XP_FOR_TOWER_KILL, NEARBY_KILL_SHARE)
    this.awardHeroXp(tower, XP_FOR_TOWER_KILL, NEARBY_KILL_SHARE)
    this.effects.cancelAimLine(tower) // in case it died mid-telegraph
    // A dead tower's tree never runs again (runTree skips !alive units), so
    // without this attackTarget would stay frozen on whoever it last
    // targeted forever — main.js's "under fire" warning checks
    // attackTarget === wando with no alive check of its own, so a tower
    // that died mid-telegraph left the red vignette stuck on permanently.
    tower.attackTarget = null
    tower.mesh.visible = false // also hides its health-bar child
    const rubble = createRubbleMesh()
    // Not tower.mesh.position.y: that's lifted to sit the cylinder's
    // *center* at the right height for its base to touch the ground, but
    // the rubble chunks are already built expecting a ground-level parent
    // — copying the tower's y too left rubble floating in midair. Still
    // needs the terrain's own height though, now that towers stand on a
    // hill (terrain.js) rather than flat ground.
    rubble.position.set(tower.mesh.position.x, terrainHeightAt(tower.mesh.position.x, tower.mesh.position.z), tower.mesh.position.z)
    this.scene.add(rubble)
  }

  // Rewards for a destroyed unit, credited to `beneficiary` (a hero) when
  // the victim is on the *other* team. Full `amount` if the beneficiary's
  // own hero landed the killing blow (per
  // .scratch/wando-gogu-arts/issues/04-towers-base.md); otherwise
  // `nearbyShare` of it (0 = none) if they're alive within
  // NEARBY_KILL_RADIUS of the unit — an assist for being in the fight when
  // an ally mob/tower finished it. Callers pick the share per reward (mobs:
  // XP only; towers: XP and gold). Shared by awardXp (the player) and
  // awardHeroXp (every other hero), so a kill/assist is credited the same
  // way regardless of which hero it is. A Salvage Scanner utility module
  // boosts the player's gold (goldGainBonus) either way — AI heroes have
  // no gold/modules to begin with.
  _rewardFraction(unit, nearbyShare, beneficiary) {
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

  awardGold(unit, amount, nearbyShare = 0) {
    const player = this.heroes.find((h) => h.isPlayer)
    const fraction = this._rewardFraction(unit, nearbyShare, player)
    if (fraction === 0) return
    this.gold += Math.round(amount * fraction * (1 + (player?.goldGainBonus || 0)))
  }

  // See config.js's XP_FOR_*.
  awardXp(unit, amount, nearbyShare = 0) {
    const player = this.heroes.find((h) => h.isPlayer)
    const fraction = this._rewardFraction(unit, nearbyShare, player)
    if (fraction > 0) this.addXp(Math.round(amount * fraction))
  }

  addXp(amount) {
    this.xp += amount
    while (this.level < MAX_LEVEL && this.xp >= xpForLevel(this.level)) {
      this.xp -= xpForLevel(this.level)
      this.level += 1
      this.abilityPoints += ABILITY_POINTS_PER_LEVEL
    }
    this._recomputePlayerStats()
  }

  // Spends one ability point to raise `abilityId` (see config.js's
  // ABILITY_IDS) from locked (tier 0) up through ABILITY_MAX_TIER. Tier 1
  // unlocks it; main.js's effectiveXCooldown helpers read the tier for the
  // cooldown-shrinking bonus on top of that.
  spendAbilityPoint(abilityId) {
    if (this.abilityPoints <= 0) return { ok: false, reason: 'no points' }
    if (!(abilityId in this.abilityTiers)) return { ok: false, reason: 'unknown ability' }
    if (this.abilityTiers[abilityId] >= ABILITY_MAX_TIER) return { ok: false, reason: 'maxed' }
    this.abilityTiers[abilityId] += 1
    this.abilityPoints -= 1
    return { ok: true }
  }

  _recomputePlayerStats() {
    this.heroes.find((h) => h.isPlayer)?.recomputeStats(this.level, this.equippedModules)
  }

  // Every AI-controlled hero's mirror of awardXp above — same XP curve
  // (xpForLevel, via Hero.addXp/recomputeLeveledStats) and the same
  // per-level stat growth, just no gold or modules: there's no shop
  // decision for an AI to make, so those stay player-only. Checks every
  // non-player hero on the beneficiary's team (not just one hard-coded
  // "the ace") since any of them can land the killing blow or assist.
  awardHeroXp(unit, amount, nearbyShare = 0) {
    for (const hero of this.heroes) {
      if (hero.isPlayer) continue
      const fraction = this._rewardFraction(unit, nearbyShare, hero)
      if (fraction > 0) hero.addXp(Math.round(amount * fraction))
    }
  }

  // Buys and immediately equips a module (replacing whatever already
  // occupied that slot — no sell-back/refund, matching this game's existing
  // no-inventory-depth stance). Returns { ok, reason } so the shop UI can
  // show why a purchase was refused.
  buyModule(moduleId) {
    const def = MODULE_CATALOG.find((m) => m.id === moduleId)
    if (!def) return { ok: false, reason: 'unknown module' }
    if (this.gold < def.cost) return { ok: false, reason: 'not enough gold' }

    // Consumables (e.g. Tome of Experience) are used up on purchase, never
    // equipped. XP is pointless at max level, so refuse rather than eat gold.
    if (def.slot === MODULE_SLOT.CONSUMABLE) {
      if (def.xp && this.level >= MAX_LEVEL) return { ok: false, reason: 'max level' }
      this.gold -= def.cost
      if (def.xp) this.addXp(def.xp)
      return { ok: true }
    }

    if (def.slot === MODULE_SLOT.UTILITY) {
      const utility = this.equippedModules.utility
      const emptyIndex = utility.findIndex((m) => !m)
      utility[emptyIndex === -1 ? 0 : emptyIndex] = def
    } else {
      this.equippedModules[def.slot] = def
    }
    this.gold -= def.cost
    this._recomputePlayerStats()
    return { ok: true }
  }

  // The shop only opens near the player's own base — see main.js.
  isNearAllyBase(hero) {
    const base = this.strongholds[TEAM.ALLY]
    return !!base && hero.distanceTo(base) <= SHOP_RADIUS
  }

  // "X destroyed Y" for every kill except mob-vs-mob and tower-vs-mob — those happen
  // constantly as opposing mob waves clash and would drown out
  // everything else worth reading. `victim.lastDamagedBy` (set on every hit
  // — see Unit.takeDamage) is whoever landed the killing blow, regardless
  // of unit type, so this needs no special-casing per kill site beyond
  // being wired into every onDeath.
  // `gold` = coins this kill actually paid the player (full, assist share or
  // none — the caller measures it around its award calls), shown in the log.
  _logKill(victim, gold = 0) {
    const killer = victim.lastDamagedBy
    if (!killer) return
    // Towers mowing down mobs is equally routine background noise.
    if (victim.kind === 'mob' && (killer.kind === 'mob' || killer.kind === 'tower')) return
    this._pushLog(this._logSubject(killer), 'destroyed', this._logSubject(victim), gold)
  }

  // { label, team } — the HUD colors each subject by its team.
  _logSubject(unit) {
    return { label: this._unitLabel(unit), team: unit.team }
  }

  // Consecutive identical events squash into one entry with a counter (and
  // their coins summed). The key includes teams, since e.g. "Mob" alone
  // doesn't say whose mob it was.
  _pushLog(subject, verb, object, gold = 0) {
    const key = `${subject.team}:${subject.label}|${verb}|${object.team}:${object.label}`
    const last = this.eventLog[this.eventLog.length - 1]
    if (last && last.key === key) {
      last.count++
      last.gold += gold
    } else {
      this.eventLog.push({ id: this._nextLogId++, key, subject, verb, object, count: 1, gold })
      if (this.eventLog.length > MAX_LOG_ENTRIES) this.eventLog.shift()
    }
    this.eventLogVersion++
  }

  _unitLabel(unit) {
    if (unit.isPlayer) return 'Player'
    if (unit.kind === 'mob') return 'Mob'
    if (unit.kind === 'tower') return 'Tower'
    if (unit.kind === 'base') return 'Base'
    if (unit.kind === 'hero') return unit.team === TEAM.ENEMY ? 'Enemy Hero' : 'Ally Hero'
    return 'Unknown'
  }

  addStronghold(team, stronghold) {
    this.strongholds[team] = stronghold
    this.scene.add(stronghold.mesh)
    stronghold.onDeath = () => this._logKill(stronghold)
  }

  allAlive() {
    const result = [...this.heroes, ...this.towers, ...this.mobs, Object.values(this.strongholds)].flat()
    return result.filter((u) => u && u.alive)
  }

  // `unitType` ('hero' | 'mob' | 'tower' | 'base' | 'player', or
  // omitted/'any' for no filter) narrows the search — see
  // aiTrees/blockLibrary.js's 'move'/'attack'. 'player' isn't a
  // Unit.kind value; it matches the (single) player-controlled hero
  // specifically, cutting across the 'hero' kind.
  // `attackingKind`, when given, is a second filter layer on top of
  // `unitType`: only candidates whose own currentTarget is of that kind
  // count (e.g. unitType='hero' + attackingKind='tower' -> the nearest
  // enemy hero that's currently targeting one of our towers).
  // `hpBelowPct`, when given and not '100', is a third filter layer: only
  // candidates at or below that fraction of their own max HP count (e.g.
  // '25' for a cleanup/kill-steal behavior that goes after whoever's
  // already nearly dead instead of just whoever's nearest).
  nearestEnemyInRadius(unit, radius, unitType, attackingKind, hpBelowPct) {
    let nearest = null
    let nearestDist = radius
    for (const other of this.allAlive()) {
      if (other.team === unit.team || other === unit) continue
      if (unitType && unitType !== 'any') {
        const matches = unitType === 'player' ? other.isPlayer : other.kind === unitType
        if (!matches) continue
      }
      if (attackingKind && attackingKind !== 'any' && other.currentTarget?.kind !== attackingKind) continue
      if (hpBelowPct && hpBelowPct !== '100' && (other.hp / other.maxHp) * 100 > Number(hpBelowPct)) continue
      const dist = unit.distanceTo(other)
      if (dist <= nearestDist) {
        nearest = other
        nearestDist = dist
      }
    }
    return nearest
  }

  unitsInRadius(position, radius, team) {
    return this.allAlive().filter((u) => u.team === team && u.mesh.position.distanceTo(position) <= radius)
  }

  // `playerFrozen` holds the player's hero still (no flight, no aiStep at
  // all) without pausing anything else — every other hero (whichever tree
  // each one runs), plus mobs and towers, keeps acting on its own clock.
  // Set by main.js while the shop panel is open, so browsing modules
  // doesn't also fly/fight Wando through it.
  update(dt, now, { playerFrozen = false } = {}) {
    if (this.matchOver) return

    for (const hero of this.heroes) {
      if (!hero.alive) {
        // The player's hero respawns through main.js's crash-sequence state
        // machine instead of this generic timer — see
        // .scratch/wando-gogu-arts/issues/06-controls-camera.md.
        if (!hero.isPlayer && now >= hero.deadUntil) hero.respawn(now)
        continue
      }
      if (hero.isPlayer && playerFrozen) continue
      // Every unit type runs a data-driven decision tree (see aiTrees/)
      // instead of hard-coded logic, so behavior is editable via
      // editor.html without a code change — the player's own hero is the
      // one exception, since she's piloted rather than AI-driven at all.
      if (hero.isPlayer) {
        aiStep(hero, this, now, dt)
      } else {
        runTree(this.treeFor(hero), hero, this, now, dt, this._traceFor(hero))
      }
      // Shield/turbo are both usable by any hero (whichever tree it
      // runs can turbo too) — keep their 3D visuals in sync here instead
      // of duplicating per-hero in main.js.
      this.effects.setShieldActive(hero, now < hero.damageReductionUntil)
      this.effects.setBoosting(hero, now < hero.turboUntil)
    }

    const mobStart = new Map()
    for (const mob of this.mobs) {
      mobStart.set(mob, { x: mob.mesh.position.x, z: mob.mesh.position.z })
      runTree(mob.aiTree, mob, this, now, dt, this._traceFor(mob))
      mob.followTerrain() // re-sit on the ground after this tick's move — see Mob.js
    }
    this._separateMobs()
    this._faceMobMovement(mobStart)

    for (const tower of this.towers) {
      runTree(tower.aiTree, tower, this, now, dt, this._traceFor(tower))
    }
    for (const stronghold of Object.values(this.strongholds)) {
      attackOnlyStep(stronghold, this, now)
    }

    // After every unit has moved and fired this tick, so velocities and
    // swept projectile paths both reflect this tick's positions.
    this.projectiles.update(dt, now)

    this._cleanupDeadMobs()
    this._spawnWaves(dt)
    this._checkWinCondition()
    this.effects.update(now)
  }

  // A simple pairwise depenetration pass, not real physics: any two living
  // mobs closer than twice MOB_SEPARATION_RADIUS get pushed directly
  // apart along the line between them, split evenly. Without this,
  // several mobs converging on the same target/lane spot (chasing the
  // same nearestEnemy, or just walking the same lane line) would happily
  // walk on top of each other, since moveToward only ever steers toward a
  // destination and has no awareness of other mobs. O(n^2) over
  // this.mobs, but wave sizes are small enough (tens, not hundreds) that
  // this is cheap — if that ever changes, a spatial grid would be the next
  // step rather than this straight double loop.
  _separateMobs() {
    const minDist = MOB_SEPARATION_RADIUS * 2
    for (let i = 0; i < this.mobs.length; i++) {
      const a = this.mobs[i]
      if (!a.alive) continue
      for (let j = i + 1; j < this.mobs.length; j++) {
        const b = this.mobs[j]
        if (!b.alive) continue
        const dx = b.position.x - a.position.x
        const dz = b.position.z - a.position.z
        const dist = Math.hypot(dx, dz)
        if (dist >= minDist) continue
        // Exact overlap (rare): push along an arbitrary axis rather than
        // leaving a zero-length direction to normalize.
        const nx = dist > 1e-6 ? dx / dist : 1
        const nz = dist > 1e-6 ? dz / dist : 0
        const push = (minDist - dist) / 2
        a.mesh.position.x -= nx * push
        a.mesh.position.z -= nz * push
        b.mesh.position.x += nx * push
        b.mesh.position.z += nz * push
      }
    }
  }

  // moveToward (blockLibrary.js) already faces a mob toward whatever it's
  // seeking, but _separateMobs above shoves position straight apart
  // afterward without touching rotation at all — in a crowd (several mobs
  // converging on the same target/lane spot), that push can easily be as
  // big as the seek step itself, so facing only the seek direction left
  // mobs visibly drifting sideways instead of looking like they're
  // actually moving where they end up going. Re-deriving the facing from
  // each mob's real net displacement this tick (seek + every separation
  // nudge combined) instead fixes that without needing _separateMobs
  // itself to know anything about rotation. A mob that didn't move at all
  // (fighting via Attack, not Move) keeps whatever heading it already had.
  _faceMobMovement(mobStart) {
    for (const mob of this.mobs) {
      const start = mobStart.get(mob)
      if (!start) continue
      const dx = mob.mesh.position.x - start.x
      const dz = mob.mesh.position.z - start.z
      if (dx * dx + dz * dz > 1e-6) mob.mesh.rotation.y = Math.atan2(dx, -dz)
    }
  }

  _cleanupDeadMobs() {
    this.mobs = this.mobs.filter((mob) => {
      if (mob.alive) return true
      this.scene.remove(mob.mesh)
      mob.mesh.geometry.dispose()
      mob.mesh.material.dispose()
      return false
    })
  }

  _spawnWaves(dt) {
    for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
      this._waveTimer[team] -= dt * 1000
      if (this._waveTimer[team] <= 0) {
        this._waveTimer[team] = MOB_WAVE_INTERVAL_MS
        for (let i = 0; i < MOB_WAVE_SIZE; i++) {
          // Round-robin across the lanes so each gets an equal share.
          this._pendingSpawns.push({ team, lane: i % LANE_X.length, at: i * MOB_SPAWN_STAGGER_MS })
        }
      }
    }

    this._pendingSpawns = this._pendingSpawns.filter((spawn) => {
      spawn.at -= dt * 1000
      if (spawn.at > 0) return true
      this._spawnMob(spawn.team, spawn.lane)
      return false
    })
  }

  _spawnMob(team, lane = 1) {
    const laneX = randomLaneX(lane)
    const spawn = this._randomMobSpawnPoint(team, lane, laneX)
    const mob = new Mob(team, spawn.x, spawn.z, laneX)
    mob.aiTree = this._pickTree('mob')
    mob.onDeath = () => {
      const goldBefore = this.gold
      this.awardGold(mob, GOLD_FOR_MOB_KILL)
      this.awardXp(mob, XP_FOR_MOB_KILL, NEARBY_KILL_SHARE) // assists: XP only, no gold
      this.awardHeroXp(mob, XP_FOR_MOB_KILL, NEARBY_KILL_SHARE)
      this._logKill(mob, this.gold - goldBefore)
    }
    this.mobs.push(mob)
    this.scene.add(mob.mesh)
  }

  // Reinforcements come from the base and from any of that side's still-
  // standing towers, not just the base — a destroyed tower naturally stops
  // contributing (it's rubble), no special-casing needed.
  // With three lanes: the base (x=0 — the mob walks out onto its lane, see
  // Mob.getAdvanceTarget) or one of that side's still-standing towers in
  // the mob's own lane (spawning right on its lane line).
  _randomMobSpawnPoint(team, lane, laneX) {
    const points = [{ x: 0, z: BASE_Z[team] }]
    for (const tower of this.towers) {
      if (tower.team === team && tower.alive && Math.abs(tower.mesh.position.x - LANE_X[lane]) < 1) {
        points.push({ x: laneX, z: tower.mesh.position.z })
      }
    }
    return points[Math.floor(Math.random() * points.length)]
  }

  _checkWinCondition() {
    for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
      if (this.strongholds[team].hp <= 0) {
        this.matchOver = true
        this.winner = otherTeam(team)
      }
    }
  }
}
