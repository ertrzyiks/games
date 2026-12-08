// Units as plain data and back, for a saved match (Simulation.toSave /
// restoreSave). The rule for what goes in: only what can't be worked out
// again. Stats that come from config, level and modules (damage, speed,
// max HP...) are recomputed on restore, so a balance change never needs a
// save migration; meshes and health bars are rebuilt by the constructors.
//
// References between units are written as ids (Simulation.refOf) and
// resolved in a second pass, once every unit exists (linkUnit). Times are
// match-clock timestamps (World.time), so they mean the same thing after a
// reload (saveData.js writes the -Infinity "never happened" as null).
//
// A hero's special kit saves its own state (charge meters, hornets,
// bombs...) through its toSave/restoreSave hooks — see specials/index.js.
import * as THREE from 'three'
import { Hero } from '../entities/Hero.js'
import { Mob } from '../entities/Mob.js'
import { Tower } from '../entities/Tower.js'
import { Stronghold } from '../entities/Stronghold.js'
import { treeIdOf } from '../aiTrees/treeIds.js'
import { SPECIAL_SLOTS } from '../config.js'
import { saveTime as time, loadTime as untime } from './saveData.js'

const vec = (v) => v.toArray()
const unvec = (a) => new THREE.Vector3().fromArray(a)

// ---- save ---------------------------------------------------------------

export function saveUnit(unit, sim) {
  const ref = (u) => sim.refOf(u)
  const data = {
    id: unit.id,
    kind: unit.kind,
    team: unit.team,
    position: vec(unit.position),
    hp: unit.hp,
    shield: unit.shield,
    alive: unit.alive,
    lastAttackAt: time(unit.lastAttackAt),
    stunnedUntil: unit.stunnedUntil,
    damageReductionUntil: unit.damageReductionUntil,
    outOfReach: unit.outOfReach,
    attackAimStart: unit.attackAimStart,
    attackLastTickAt: unit.attackLastTickAt,
    lastDamagedBy: ref(unit.lastDamagedBy),
    currentTarget: ref(unit.currentTarget),
    attackTarget: ref(unit.attackTarget),
    tauntedBy: ref(unit.tauntedBy),
    // projectiles.js's per-tick velocity tracking (bots lead their shots
    // with aimVelocity). Absent until the unit's first tick.
    motion: unit.velocity ? { velocity: vec(unit.velocity), aimVelocity: vec(unit.aimVelocity), prevPos: vec(unit._prevPos) } : null,
    // The id of the unit's AI tree: undefined when it has none by design
    // (the player, a base), null when its tree can't be named (untagged,
    // or none was enabled) — restore picks it a fresh one then.
    aiTree: 'aiTree' in unit ? treeIdOf(unit.aiTree) : undefined,
  }
  if (unit.kind === 'mob') data.laneX = unit.laneX
  if (unit.kind === 'tower') {
    data.lane = unit.lane
    data.guardedBy = ref(unit.guardedBy)
  }
  if (unit.kind === 'hero') Object.assign(data, saveHero(unit, ref))
  return data
}

function saveHero(hero, ref) {
  return {
    role: hero.role,
    isPlayer: hero.isPlayer,
    aiTreeKey: hero.aiTreeKey,
    treeIndex: hero.treeIndex,
    shipFamilyId: hero.shipFamilyId,
    loadout: hero.loadout.toSave(),
    yaw: hero.yaw,
    pitch: hero.pitch,
    steer: { x: hero.steer.x, y: hero.steer.y },
    spawnPoint: vec(hero.spawnPoint),
    lastAbilityAt: time(hero.lastAbilityAt),
    lastSpecialAt: Object.fromEntries(SPECIAL_SLOTS.map((s) => [s, time(hero.lastSpecialAt[s])])),
    turboUntil: hero.turboUntil,
    dash: hero.dash ? { dir: vec(hero.dash.dir), speed: hero.dash.speed, until: hero.dash.until } : null,
    speedBoost: { ...hero.speedBoost },
    decoy: hero.decoy ? { point: vec(hero.decoy.point), until: hero.decoy.until } : null,
    deadUntil: hero.deadUntil,
    actionLockedUntil: hero.actionLockedUntil,
    bounceFromYaw: hero.bounceFromYaw,
    bounceToYaw: hero.bounceToYaw,
    bounceStart: time(hero.bounceStart),
    // The kit's own state (see specials/index.js), with the kit id it
    // belongs to.
    kit: { id: hero.kit.id, state: hero.kit.toSave ? hero.kit.toSave(ref) : null },
  }
}

// ---- restore ------------------------------------------------------------

// Builds the unit `data` describes, with everything but its references to
// other units (linkUnit). Not yet in any match: the caller sets the AI
// tree (see restoreTree) and adds it.
export function createUnit(data) {
  const [x, , z] = data.position
  let unit
  if (data.kind === 'hero') unit = createHero(data)
  else if (data.kind === 'mob') unit = new Mob(data.team, x, z, data.laneX)
  else if (data.kind === 'tower') unit = new Tower(data.team, x, z)
  else if (data.kind === 'base') unit = new Stronghold(data.team)
  else throw new Error(`unknown unit kind "${data.kind}"`)

  unit.id = data.id
  unit.position.fromArray(data.position)
  unit.hp = Math.min(data.hp, unit.maxHp)
  unit.shield = data.shield
  unit.alive = data.alive
  unit.lastAttackAt = untime(data.lastAttackAt)
  unit.stunnedUntil = data.stunnedUntil
  unit.damageReductionUntil = data.damageReductionUntil
  unit.outOfReach = data.outOfReach
  unit.attackAimStart = data.attackAimStart
  unit.attackLastTickAt = data.attackLastTickAt
  if (data.motion) {
    unit.velocity = unvec(data.motion.velocity)
    unit.aimVelocity = unvec(data.motion.aimVelocity)
    unit._prevPos = unvec(data.motion.prevPos)
  }
  if (data.kind === 'tower') unit.lane = data.lane
  unit.syncMesh()
  if (unit.kind === 'hero') {
    unit.faceForward()
    // As Hero.die leaves it. (A dead tower's mesh is World's to swap for
    // rubble; a dead mob is never saved.)
    if (!unit.alive) unit.mesh.visible = false
  }
  return unit
}

function createHero(data) {
  const [x, , z] = data.position
  const hero = new Hero(data.role, data.team, x, z, { isPlayer: data.isPlayer, aiTreeKey: data.aiTreeKey })
  if (data.shipFamilyId) hero.applyShipArchetype(data.shipFamilyId)
  hero.loadout.restoreSave(data.loadout)
  hero.recomputeStats()
  if (data.treeIndex !== undefined) hero.treeIndex = data.treeIndex
  hero.yaw = data.yaw
  hero.pitch = data.pitch
  hero.steer = { ...data.steer }
  hero.spawnPoint.fromArray(data.spawnPoint)
  hero.lastAbilityAt = untime(data.lastAbilityAt)
  for (const slot of SPECIAL_SLOTS) hero.lastSpecialAt[slot] = untime(data.lastSpecialAt?.[slot])
  hero.turboUntil = data.turboUntil
  hero.dash = data.dash ? { dir: unvec(data.dash.dir), speed: data.dash.speed, until: data.dash.until } : null
  hero.speedBoost = { ...data.speedBoost }
  if (data.decoy) hero.decoy = { point: unvec(data.decoy.point), until: data.decoy.until }
  hero.deadUntil = data.deadUntil
  hero.actionLockedUntil = data.actionLockedUntil
  hero.bounceFromYaw = data.bounceFromYaw
  hero.bounceToYaw = data.bounceToYaw
  hero.bounceStart = untime(data.bounceStart)
  return hero
}

// Hands a restored unit its saved AI tree, if the match still has a tree
// with that id for its slot. Otherwise leaves `aiTree` unset, so
// Simulation.addUnit picks it a fresh one, as for a new unit.
export function restoreTree(unit, data, sim) {
  if (data.aiTree === undefined || data.aiTree === null) return
  const tree = (sim.trees[unit.team]?.[unit.kind] ?? []).find((root) => treeIdOf(root) === data.aiTree)
  if (tree) unit.aiTree = tree
}

// Second pass: the unit's references to other units, once all exist.
export function linkUnit(unit, data, sim) {
  const get = (id) => sim.unitById(id)
  unit.lastDamagedBy = get(data.lastDamagedBy)
  unit.currentTarget = get(data.currentTarget)
  unit.attackTarget = get(data.attackTarget)
  unit.tauntedBy = get(data.tauntedBy)
  if (unit.kind === 'tower') unit.guardedBy = get(data.guardedBy)
  if (unit.kind === 'hero') restoreKit(unit, data.kit, sim)
}

// The kit's state goes back only into the kit it came from: if the ship
// now gets a different kit (or a hero's kit can't restore), it starts fresh.
function restoreKit(hero, saved, sim) {
  if (!saved?.state || saved.id !== hero.kit.id || !hero.kit.restoreSave) return
  hero.kit.restoreSave(saved.state, { unitById: (id) => sim.unitById(id), world: sim })
}
