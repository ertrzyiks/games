import { Simulation } from './sim/Simulation.js'
import { createEffectsSystem } from './effects.js'
import { createRubbleMesh, createMobMesh, createTowerMesh, createBaseMesh, createPlayerShipMesh, reloadModelAssignments } from './visuals.js'
import { getTreesForUnitType } from './aiTrees/registry.js'
import { tagTreeRoot } from './aiTrees/treeIds.js'
import { terrainHeightAt } from './terrain.js'
import { TEAM, MAX_LOG_ENTRIES } from './config.js'

function enabledTrees() {
  return Simulation.sameTreesForBothTeams({
    mob: getTreesForUnitType('mob'),
    tower: getTreesForUnitType('tower'),
    hero: getTreesForUnitType('hero'),
  })
}

// The live game: the shared match rules (sim/Simulation.js) plus what only
// a played match has — the Three.js scene, the kill log, and the dev-only
// AI debug and data reload tools. The player's gold, XP, shop and
// abilities are hers (hero.loadout) and run on Simulation's rules. Match rules belong in Simulation, not here, so the headless
// simulator and editor sandbox get them too.
// See .scratch/wando-gogu-arts/map.md.
export class World extends Simulation {
  constructor(scene) {
    super({ trees: enabledTrees() })
    this.scene = scene
    // The match's own clock, in ms: every `now` the live game hands the
    // simulation, controls, camera and HUD. Advanced only by advanceClock
    // (main.js, once per frame), so unlike performance.now() it doesn't run
    // while the tab is hidden or the ship picker is up, and it's plain
    // match state — a saved match can carry it across a page reload.
    this.time = 0
    this.effects = createEffectsSystem(scene, () => this.time)
    // Kill log: entries are { id, key, subject, verb, object, count, gold }
    // (subject/object = { label, team }). A kill identical to the latest
    // entry bumps its count instead of adding a line; eventLogVersion
    // changes on every edit so the HUD knows when to re-sync. Capped at
    // MAX_LOG_ENTRIES.
    this.eventLog = []
    this.eventLogVersion = 0
    this._nextLogId = 1
    // Dev-only in-game AI debug mode (main.js): the one tree-driven unit
    // being watched and the node id -> status trace its tree produced on
    // the latest tick. Costs nothing for every other unit.
    this.debugUnit = null
    this.debugTrace = {}
  }

  // ---- saving --------------------------------------------------------

  // Simulation.toSave plus what only the live game has: its clock and
  // the kill log. The AI debug view is a dev tool, not match state.
  toSave() {
    return {
      ...super.toSave(),
      time: this.time,
      eventLog: structuredClone(this.eventLog),
      eventLogVersion: this.eventLogVersion,
      nextLogId: this._nextLogId,
    }
  }

  // Simulation.restoreSave plus the scene state a match builds up as it
  // plays: rubble where towers fell, and the telegraph line of any tower
  // that was mid-aim.
  restoreSave(data) {
    super.restoreSave(data)
    this.time = data.time
    this.eventLog = structuredClone(data.eventLog)
    this.eventLogVersion = data.eventLogVersion
    this._nextLogId = data.nextLogId
    for (const tower of this.towers) {
      if (!tower.alive) this._showRubble(tower)
      else if (tower.attackTarget && tower.aimMs > 0) this.effects.startAimLine(tower, tower.attackTarget)
    }
    return this
  }

  // Moves the match clock on by `dt` seconds and returns the new time (ms).
  advanceClock(dt) {
    this.time += dt * 1000
    return this.time
  }

  get player() {
    return this.heroes.find((h) => h.isPlayer) ?? null
  }

  // ---- Simulation hooks ----------------------------------------------

  onUnitAdded(unit) {
    this.scene.add(unit.mesh)
  }

  onUnitRemoved(unit) {
    this.scene.remove(unit.mesh)
    unit.mesh.geometry.dispose()
    unit.mesh.material.dispose()
  }

  // Rewards are already paid (Simulation). Here: the tower rubble visual
  // and the kill log line, showing what the kill paid the player.
  onUnitDeath(unit, { goldPaid }) {
    if (unit.kind === 'tower') this._showRubble(unit)
    this._logKill(unit, goldPaid.get(this.player) ?? 0)
  }

  traceFor(unit) {
    if (unit !== this.debugUnit) return undefined
    // Fresh every tick so a branch not taken this time doesn't linger.
    this.debugTrace = {}
    return this.debugTrace
  }

  update(dt, now, options) {
    if (this.matchOver) return
    super.update(dt, now, options)
    this.syncMeshes()
    this.effects.update(now)
  }

  // Copies every living unit's simulation position onto its mesh. Dead
  // units are skipped: their meshes are hidden, or (the player) animated
  // by game/pilotCamera.js's crash sequence.
  syncMeshes() {
    for (const unit of this.allAlive()) unit.syncMesh()
  }

  // A dead tower's mesh is hidden (with its health bar) and replaced by a
  // rubble pile on the ground — the terrain height, not the tower's lifted
  // y, since the rubble model expects a ground-level parent.
  _showRubble(tower) {
    tower.mesh.visible = false
    const rubble = createRubbleMesh()
    rubble.position.set(tower.position.x, terrainHeightAt(tower.position.x, tower.position.z), tower.position.z)
    this.scene.add(rubble)
  }

  // ---- AI debug and dev data reload ----------------------------------

  setDebugUnit(unit) {
    this.debugUnit = unit
    this.debugTrace = {}
  }

  // Which tree a unit runs (the player has none — she's piloted).
  treeFor(unit) {
    return unit.isPlayer ? null : unit.aiTree ?? null
  }

  // Dev-only "Refresh Game Data" (main.js): re-fetches the trees from the
  // editor's dev-server API and swaps them in without a page reload (the
  // API's writes are kept out of Vite's watcher, so the bundled copies in
  // aiTrees/registry.js never update on their own). Re-picks every living
  // unit's tree too, which can reshuffle who runs what mid-match.
  async reloadTrees() {
    const assignments = await fetch('/api/ai-assignments').then((r) => r.json())
    const entries = await Promise.all(
      ['mob', 'tower', 'hero'].map(async (key) => [
        key,
        (await Promise.all(assignments[key].map((id) => fetch(`/api/ai-trees/${id}`).then((r) => r.json())))).map((t) => tagTreeRoot(t.root, t.id)),
      ])
    )
    this.trees = Simulation.sameTreesForBothTeams(Object.fromEntries(entries))
    for (const unit of [...this.mobs, ...this.towers, ...this.heroes]) {
      if (!unit.isPlayer) unit.aiTree = this.pickTree(unit.team, unit.kind)
    }
  }

  // Dev-only "Refresh Game Data", model half: pulls in a fresh
  // src/modelAssignments.json so future meshes use it, then rebuilds every
  // mesh on screen that it drives. Only the player's picked ship stays.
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

  // Replaces `unit.mesh` in place. The old root geometry/material are
  // disposed (shared child parts never are — see models/common.js's
  // bakeUnit), and the health bar is re-parented so it doesn't vanish with
  // the old mesh. Gameplay is unaffected: position and hitbox live on the
  // unit, not the mesh.
  _swapMesh(unit, buildMesh) {
    const old = unit.mesh
    const next = buildMesh()
    next.position.copy(unit.position)
    next.rotation.copy(old.rotation)
    next.visible = old.visible
    if (unit.healthBar) next.add(unit.healthBar.pivot)
    this.scene.remove(old)
    old.geometry.dispose()
    old.material.dispose()
    this.scene.add(next)
    unit.mesh = next
  }

  async reloadGameData() {
    await Promise.all([this.reloadTrees(), this.reloadModels()])
  }

  // ---- kill log ------------------------------------------------------

  // "X destroyed Y" for every kill except mobs killed by mobs or towers
  // (constant background noise). `victim.lastDamagedBy` is whoever landed
  // the killing blow. `gold` is what this kill paid the player.
  _logKill(victim, gold = 0) {
    const killer = victim.lastDamagedBy
    if (!killer) return
    if (victim.kind === 'mob' && (killer.kind === 'mob' || killer.kind === 'tower')) return
    this._pushLog(this._logSubject(killer), 'destroyed', this._logSubject(victim), gold)
  }

  // { label, team } — the HUD colors each subject by its team.
  _logSubject(unit) {
    return { label: this._unitLabel(unit), team: unit.team }
  }

  // Consecutive identical events squash into one entry with a counter (and
  // their coins summed). The key includes teams, since "Mob" alone doesn't
  // say whose mob it was.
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
}
