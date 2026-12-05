import { aiStep, attackOnlyStep } from './ai.js'
import { Mob, randomLaneX } from './entities/Mob.js'
import { createEffectsSystem } from './effects.js'
import { createRubbleMesh } from './visuals.js'
import { runTree } from './aiTrees/interpreter.js'
import { getTreeForUnitType } from './aiTrees/registry.js'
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
    this.gold = 0 // see GOLD_FOR_*; spent in the shop (see buyModule)
    this.xp = 0
    this.level = 1
    // Unspent ability points (see addXp/spendAbilityPoint) and each special
    // attack's current tier — 0 = locked/unusable, up to ABILITY_MAX_TIER.
    this.abilityPoints = 0
    this.abilityTiers = Object.fromEntries(ABILITY_IDS.map((id) => [id, 0]))
    // The ace's own XP/level track — same progression curve (xpForLevel)
    // and per-level stat growth as the player's, just no gold/shop (an AI
    // has no purchasing decision to make, so modules stay player-only).
    // See awardAceXp/addAceXp/_recomputeAceStats below.
    this.aceXp = 0
    this.aceLevel = 1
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
    // Looked up once (not per-tick): editor.html edits the committed JSON
    // files directly, so picking up a change means reloading the page,
    // same as any other source edit.
    this._mobTree = getTreeForUnitType('mob')
    this._towerTree = getTreeForUnitType('tower')
    this._aceTree = getTreeForUnitType('ace')
    this._botHeroTree = getTreeForUnitType('hero')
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

  // Dev-only "Reload AI" button (main.js) — re-fetches the tree files from
  // editor.html's dev-server API (vite.config.js) and swaps them in, live,
  // without a page reload. Needed because that API's writes are
  // deliberately excluded from Vite's watcher (see vite.config.js), so the
  // static imports in aiTrees/registry.js this._mobTree etc. came from at
  // construction never update on their own — this is the manual escape
  // hatch for whoever's at the keyboard to pull in a tree they just saved
  // from the editor without losing the running match.
  async reloadTrees() {
    const assignments = await fetch('/api/ai-assignments').then((r) => r.json())
    const [mob, tower, ace, hero] = await Promise.all(
      ['mob', 'tower', 'ace', 'hero'].map((kind) => fetch(`/api/ai-trees/${assignments[kind]}`).then((r) => r.json()))
    )
    this._mobTree = mob.root
    this._towerTree = tower.root
    this._aceTree = ace.root
    this._botHeroTree = hero.root
  }

  // Which static tree (see aiTrees/registry.js) a given unit runs — used by
  // update() to pick the right tree per unit. The player's own hero has no
  // tree at all — she's piloted (see update()'s isPlayer branch below).
  treeFor(unit) {
    if (unit.kind === 'hero') return unit.isPlayer ? null : unit.isAce ? this._aceTree : this._botHeroTree
    if (unit.kind === 'mob') return this._mobTree
    if (unit.kind === 'tower') return this._towerTree
    return null
  }

  addHero(hero) {
    this.heroes.push(hero)
    this.scene.add(hero.mesh)
    hero.onDeath = () => {
      const goldBefore = this.gold
      // Every enemy hero pays out, not just the ace — the outer-lane bot
      // heroes are worth less (GOLD/XP_FOR_HERO_KILL). Symmetric for the
      // ace's XP: killing the player is worth XP_FOR_ACE_KILL, an ally bot
      // XP_FOR_HERO_KILL (no gold for the ace — it has no shop). awardGold/
      // awardXp/awardAceXp already ignore same-team deaths.
      const isMainHero = hero.isAce || hero.isPlayer
      this.awardGold(hero, isMainHero ? GOLD_FOR_ACE_KILL : GOLD_FOR_HERO_KILL)
      this.awardXp(hero, isMainHero ? XP_FOR_ACE_KILL : XP_FOR_HERO_KILL)
      this.awardAceXp(hero, isMainHero ? XP_FOR_ACE_KILL : XP_FOR_HERO_KILL)
      this._logKill(hero, this.gold - goldBefore)
    }
  }

  addTower(tower) {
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
    this.awardAceXp(tower, XP_FOR_TOWER_KILL, NEARBY_KILL_SHARE)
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
  // XP only; towers: XP and gold). Shared by both awardXp (player) and
  // awardAceXp (the ace), so a kill/assist is credited the same way
  // regardless of which side's hero it is. A Salvage Scanner utility
  // module boosts the player's gold (goldGainBonus) either way — the ace
  // has no gold/modules to begin with.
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

  // The ace's mirror of awardXp/addXp/_recomputePlayerStats above — same
  // XP curve (xpForLevel) and the same per-level stat growth
  // (Hero.recomputeAceStats), just no gold or modules: there's no shop
  // decision for an AI to make, so those stay player-only.
  awardAceXp(unit, amount, nearbyShare = 0) {
    const ace = this.heroes.find((h) => h.isAce)
    const fraction = this._rewardFraction(unit, nearbyShare, ace)
    if (fraction > 0) this.addAceXp(Math.round(amount * fraction))
  }

  addAceXp(amount) {
    this.aceXp += amount
    while (this.aceLevel < MAX_LEVEL && this.aceXp >= xpForLevel(this.aceLevel)) {
      this.aceXp -= xpForLevel(this.aceLevel)
      this.aceLevel += 1
    }
    this._recomputeAceStats()
  }

  _recomputeAceStats() {
    this.heroes.find((h) => h.isAce)?.recomputeAceStats(this.aceLevel)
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
  // all) without pausing anything else — every other unit (bot heroes, the
  // ace, mobs, towers) keeps acting on its own clock. Set by main.js
  // while the shop panel is
  // open, so browsing modules doesn't also fly/fight Wando through it.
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
      } else if (hero.isAce) {
        runTree(this._aceTree, hero, this, now, dt, this._traceFor(hero))
      } else {
        runTree(this._botHeroTree, hero, this, now, dt, this._traceFor(hero))
      }
      // Shield/turbo are both usable by either hero (the ace's own tree
      // can turbo too) — keep their 3D visuals in sync here instead of
      // duplicating per-hero in main.js.
      this.effects.setShieldActive(hero, now < hero.damageReductionUntil)
      this.effects.setBoosting(hero, now < hero.turboUntil)
    }

    for (const mob of this.mobs) {
      runTree(this._mobTree, mob, this, now, dt, this._traceFor(mob))
      mob.followTerrain() // re-sit on the ground after this tick's move — see Mob.js
    }
    this._separateMobs()

    for (const tower of this.towers) {
      runTree(this._towerTree, tower, this, now, dt, this._traceFor(tower))
    }
    for (const stronghold of Object.values(this.strongholds)) {
      attackOnlyStep(stronghold, this, now)
    }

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
    mob.onDeath = () => {
      const goldBefore = this.gold
      this.awardGold(mob, GOLD_FOR_MOB_KILL)
      this.awardXp(mob, XP_FOR_MOB_KILL, NEARBY_KILL_SHARE) // assists: XP only, no gold
      this.awardAceXp(mob, XP_FOR_MOB_KILL, NEARBY_KILL_SHARE)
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
