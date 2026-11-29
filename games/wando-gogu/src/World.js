import { aiStep, attackOnlyStep } from './ai.js'
import { Creep, randomLaneX } from './entities/Creep.js'
import { createEffectsSystem } from './effects.js'
import { createRubbleMesh } from './visuals.js'
import { runTree } from './aiTrees/interpreter.js'
import { getTreeForUnitType } from './aiTrees/registry.js'
import {
  TEAM,
  BASE_Z,
  CREEP_WAVE_SIZE,
  CREEP_WAVE_INTERVAL_MS,
  CREEP_SPAWN_STAGGER_MS,
  GOLD_FOR_CREEP_KILL,
  GOLD_FOR_TOWER_KILL,
  XP_FOR_CREEP_KILL,
  XP_FOR_TOWER_KILL,
  XP_FOR_ACE_KILL,
  GOLD_FOR_ACE_KILL,
  NEARBY_KILL_RADIUS,
  NEARBY_KILL_SHARE,
  MAX_LEVEL,
  xpForLevel,
  MODULE_CATALOG,
  MODULE_SLOT,
  SHOP_RADIUS,
  MAX_LOG_ENTRIES,
  otherTeam,
} from './config.js'

// Orchestrates every unit's AI/movement/attack tick, creep spawning, hero
// respawns, and the win/lose check. See .scratch/wando-gogu-arts/map.md.
export class World {
  constructor(scene) {
    this.scene = scene
    this.heroes = []
    this.towers = []
    this.strongholds = {}
    this.creeps = []
    this.matchOver = false
    this.winner = null
    this._waveTimer = {
      [TEAM.ALLY]: CREEP_WAVE_INTERVAL_MS,
      [TEAM.ENEMY]: CREEP_WAVE_INTERVAL_MS,
    }
    this._pendingSpawns = []
    this.effects = createEffectsSystem(scene)
    this.gold = 0 // see GOLD_FOR_*; spent in the shop (see buyModule)
    this.xp = 0
    this.level = 1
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
    // Decision trees for creep/tower/ace behavior — see aiTrees/registry.js.
    // Looked up once (not per-tick): editor.html edits the committed JSON
    // files directly, so picking up a change means reloading the page,
    // same as any other source edit.
    this._creepTree = getTreeForUnitType('creep')
    this._towerTree = getTreeForUnitType('tower')
    this._aceTree = getTreeForUnitType('ace')
  }

  addHero(hero) {
    this.heroes.push(hero)
    this.scene.add(hero.mesh)
    hero.onDeath = () => {
      const goldBefore = this.gold
      if (hero.isAce) {
        this.awardGold(hero, GOLD_FOR_ACE_KILL)
        this.awardXp(hero, XP_FOR_ACE_KILL)
      }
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
    this.effects.cancelAimLine(tower) // in case it died mid-telegraph
    // A dead tower's tree never runs again (runTree skips !alive units), so
    // without this aimTarget would stay frozen on whoever it last targeted
    // forever — main.js's "under fire" warning checks aimTarget === wando
    // with no alive check of its own, so a tower that died mid-telegraph
    // left the red vignette stuck on permanently.
    tower.aimTarget = null
    tower.mesh.visible = false // also hides its health-bar child
    const rubble = createRubbleMesh()
    // Only x/z, not y: tower.mesh.position.y is lifted to sit the cylinder's
    // *center* at the right height for its base to touch the ground, but
    // the rubble chunks are already built expecting a ground-level (y≈0)
    // parent — copying the tower's y too left rubble floating in midair.
    rubble.position.set(tower.mesh.position.x, 0, tower.mesh.position.z)
    this.scene.add(rubble)
  }

  // Rewards for a destroyed enemy unit. Full `amount` if the player's own
  // hero landed the killing blow (per
  // .scratch/wando-gogu-arts/issues/04-towers-base.md); otherwise
  // `nearbyShare` of it (0 = none) if she's alive within NEARBY_KILL_RADIUS
  // of the unit — an assist for being in the fight when an ally mob/tower
  // finished it. Callers pick the share per reward (mobs: XP only; towers:
  // XP and gold). A Salvage Scanner utility module boosts gold
  // (goldGainBonus) either way.
  _rewardFraction(unit, nearbyShare) {
    if (unit.team !== TEAM.ENEMY) return 0
    if (unit.lastDamagedBy?.isPlayer) return 1
    return nearbyShare > 0 && this._playerNear(unit) ? nearbyShare : 0
  }

  _playerNear(unit) {
    const player = this.heroes.find((h) => h.isPlayer)
    if (!player?.alive) return false
    const dx = player.position.x - unit.position.x
    const dz = player.position.z - unit.position.z
    return dx * dx + dz * dz <= NEARBY_KILL_RADIUS * NEARBY_KILL_RADIUS
  }

  awardGold(unit, amount, nearbyShare = 0) {
    const fraction = this._rewardFraction(unit, nearbyShare)
    if (fraction === 0) return
    const player = this.heroes.find((h) => h.isPlayer)
    this.gold += Math.round(amount * fraction * (1 + (player?.goldGainBonus || 0)))
  }

  // See config.js's XP_FOR_*.
  awardXp(unit, amount, nearbyShare = 0) {
    const fraction = this._rewardFraction(unit, nearbyShare)
    if (fraction > 0) this.addXp(Math.round(amount * fraction))
  }

  addXp(amount) {
    this.xp += amount
    while (this.level < MAX_LEVEL && this.xp >= xpForLevel(this.level)) {
      this.xp -= xpForLevel(this.level)
      this.level += 1
    }
    this._recomputePlayerStats()
  }

  _recomputePlayerStats() {
    this.heroes.find((h) => h.isPlayer)?.recomputeStats(this.level, this.equippedModules)
  }

  // Buys and immediately equips a module (replacing whatever already
  // occupied that slot — no sell-back/refund, matching this game's existing
  // no-inventory-depth stance). Returns { ok, reason } so the shop UI can
  // show why a purchase was refused.
  buyModule(moduleId) {
    const def = MODULE_CATALOG.find((m) => m.id === moduleId)
    if (!def) return { ok: false, reason: 'unknown module' }
    if (this.gold < def.cost) return { ok: false, reason: 'not enough gold' }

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
  // constantly as opposing creep waves clash and would drown out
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
    if (victim.kind === 'creep' && (killer.kind === 'creep' || killer.kind === 'tower')) return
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
    if (unit.kind === 'creep') return 'Mob'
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
    const result = [...this.heroes, ...this.towers, ...this.creeps, Object.values(this.strongholds)].flat()
    return result.filter((u) => u && u.alive)
  }

  nearestEnemyInRadius(unit, radius) {
    let nearest = null
    let nearestDist = radius
    for (const other of this.allAlive()) {
      if (other.team === unit.team || other === unit) continue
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

  update(dt, now) {
    if (this.matchOver) return

    for (const hero of this.heroes) {
      if (!hero.alive) {
        // The player's hero respawns through main.js's crash-sequence state
        // machine instead of this generic timer — see
        // .scratch/wando-gogu-arts/issues/06-controls-camera.md.
        if (!hero.isPlayer && now >= hero.deadUntil) hero.respawn(now)
        continue
      }
      // Mob types/towers/the ace run a data-driven decision tree (see
      // aiTrees/) instead of hard-coded logic, so their behavior is
      // editable via editor.html without a code change. Ally bot heroes
      // are unaffected, still the original hard-coded aiStep.
      if (hero.isAce) {
        runTree(this._aceTree, hero, this, now, dt)
      } else {
        aiStep(hero, this, now, dt)
      }
    }

    for (const creep of this.creeps) {
      runTree(this._creepTree, creep, this, now, dt)
    }

    for (const tower of this.towers) {
      runTree(this._towerTree, tower, this, now, dt)
    }
    for (const stronghold of Object.values(this.strongholds)) {
      attackOnlyStep(stronghold, this, now)
    }

    this._cleanupDeadCreeps()
    this._spawnWaves(dt)
    this._checkWinCondition()
    this.effects.update(now)
  }

  _cleanupDeadCreeps() {
    this.creeps = this.creeps.filter((creep) => {
      if (creep.alive) return true
      this.scene.remove(creep.mesh)
      creep.mesh.geometry.dispose()
      creep.mesh.material.dispose()
      return false
    })
  }

  _spawnWaves(dt) {
    for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
      this._waveTimer[team] -= dt * 1000
      if (this._waveTimer[team] <= 0) {
        this._waveTimer[team] = CREEP_WAVE_INTERVAL_MS
        for (let i = 0; i < CREEP_WAVE_SIZE; i++) {
          this._pendingSpawns.push({ team, at: i * CREEP_SPAWN_STAGGER_MS })
        }
      }
    }

    this._pendingSpawns = this._pendingSpawns.filter((spawn) => {
      spawn.at -= dt * 1000
      if (spawn.at > 0) return true
      this._spawnCreep(spawn.team)
      return false
    })
  }

  _spawnCreep(team) {
    const laneX = randomLaneX()
    const spawnZ = this._randomCreepSpawnZ(team)
    const creep = new Creep(team, laneX, spawnZ)
    creep.onDeath = () => {
      const goldBefore = this.gold
      this.awardGold(creep, GOLD_FOR_CREEP_KILL)
      this.awardXp(creep, XP_FOR_CREEP_KILL, NEARBY_KILL_SHARE) // assists: XP only, no gold
      this._logKill(creep, this.gold - goldBefore)
    }
    this.creeps.push(creep)
    this.scene.add(creep.mesh)
  }

  // Reinforcements come from the base and from any of that side's still-
  // standing towers, not just the base — a destroyed tower naturally stops
  // contributing (it's rubble), no special-casing needed.
  _randomCreepSpawnZ(team) {
    const points = [BASE_Z[team]]
    for (const tower of this.towers) {
      if (tower.team === team && tower.alive) points.push(tower.mesh.position.z)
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
