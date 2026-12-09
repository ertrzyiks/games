// Versioning for saved matches (World.toSave), the same way aiTrees/
// schema.js versions tree files. A save is stored as
// { schemaVersion, match } (packSave), and nothing reads one back except
// through unpackSave: migrate it to the current version first, then check
// it, and only then hand it to restoreSave. A save that can't be brought
// up to date, or doesn't check out, is refused — the caller starts a new
// match instead of loading something half-understood.
//
// What needs a version bump: any change to what toSave writes — in
// sim/matchSave.js, Simulation/World.toSave, Loadout.toSave,
// projectiles.js or a special kit's toSave — that the current restore
// code couldn't read from an old save: a field added, renamed, removed or
// changing meaning. Balance changes don't: stats are recomputed from
// config on restore, never read from the save. test/saveSchema.test.js
// fails when the shape of a save changes without a bump.
//
// To change the format: bump SAVE_SCHEMA_VERSION, add a MIGRATIONS entry
// that turns a save at the previous version into the new one (e.g. fill
// in a new field's default), update test/fixtures/save-shape.json, and
// keep saves of the new version for the ones after it to load:
//   UPDATE_SAVE_FIXTURES=1 node --test test/oldSaves.test.js
// Saves of every earlier version stay in test/fixtures/saves/ unchanged —
// test/oldSaves.test.js loads each one through the migrations, restores
// it and plays on, so a migration that breaks old saves fails there.
// Delete an old version's saves only together with its migration.
import { TEAM, HERO_ROLES } from '../config.js'

export const SAVE_SCHEMA_VERSION = 1

// MIGRATIONS[n] upgrades a save's `match` from version n to n + 1. It
// gets a deep copy, so it may mutate it. A version with no entry can't be
// upgraded (and so is refused); old entries may be deleted once no save
// that old is worth keeping.
const MIGRATIONS = {}

export class SaveError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SaveError'
  }
}

// The stored form of World.toSave()'s data.
export function packSave(match) {
  return { schemaVersion: SAVE_SCHEMA_VERSION, match }
}

// Returns `doc` ({ schemaVersion, match }) upgraded to SAVE_SCHEMA_VERSION.
// Never mutates its input. Throws SaveError for a save from newer code, a
// version no migration covers, or something that isn't a save at all.
export function migrateSave(doc, migrations = MIGRATIONS, currentVersion = SAVE_SCHEMA_VERSION) {
  if (!isObject(doc) || !isObject(doc.match)) throw new SaveError('not a saved match')
  let version = doc.schemaVersion
  if (!Number.isInteger(version) || version < 1) throw new SaveError(`bad schemaVersion ${JSON.stringify(version)}`)
  if (version > currentVersion) throw new SaveError(`saved by newer code (version ${version}, this is ${currentVersion})`)
  if (version === currentVersion) return doc
  let match = structuredClone(doc.match)
  while (version < currentVersion) {
    const step = migrations[version]
    if (!step) throw new SaveError(`no migration from version ${version}`)
    match = step(match) ?? match
    version += 1
  }
  return { schemaVersion: currentVersion, match }
}

// The whole way in: migrate, then check. Returns the match data, ready for
// World.restoreSave; throws SaveError if it can't be used.
export function unpackSave(doc) {
  const { match } = migrateSave(doc)
  const errors = validateSave(match)
  if (errors.length) throw new SaveError(`invalid save:\n  ${errors.slice(0, 10).join('\n  ')}`)
  return match
}

// ---- checking ---------------------------------------------------------

const KINDS = new Set(['hero', 'mob', 'tower', 'base'])
const TEAMS = new Set(Object.values(TEAM))
const ROLES = new Set(Object.values(HERO_ROLES))

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isTime = (v) => v === null || isNum(v) // saveData.js: null = never
const isVec = (v) => Array.isArray(v) && v.length === 3 && v.every(isNum)

// Returns a list of problems with a current-version match (empty = fine
// to restore). It checks what restoreSave relies on — types, and that
// every reference between units points at a unit in the save — not
// gameplay sense. A kit's own state is only checked for being an object:
// it goes back into its kit only if the kit id still matches.
export function validateSave(match) {
  const errors = []
  const fail = (msg) => errors.push(msg)
  if (!isObject(match)) return ['match is not an object']

  if (!Array.isArray(match.units)) return ['units is not a list']
  const ids = new Set()
  for (const u of match.units) {
    if (!isObject(u)) return ['a unit is not an object']
    if (!Number.isInteger(u.id) || u.id < 1) fail(`unit id ${JSON.stringify(u.id)} is not a positive integer`)
    else if (ids.has(u.id)) fail(`unit id ${u.id} appears twice`)
    else ids.add(u.id)
  }
  const isRef = (v) => v === null || ids.has(v)

  for (const u of match.units) checkUnit(u, isRef, (msg) => fail(`unit ${u.id} (${u.kind}): ${msg}`))

  const players = match.units.filter((u) => u.kind === 'hero' && u.isPlayer === true)
  if (players.length !== 1) fail(`expected one player hero, found ${players.length}`)
  for (const team of TEAMS) {
    if (match.units.filter((u) => u.kind === 'base' && u.team === team).length !== 1) fail(`expected one ${team} base`)
  }

  if (!Number.isInteger(match.nextUnitId) || match.nextUnitId <= Math.max(0, ...ids)) fail('nextUnitId must be above every unit id')
  if (!isObject(match.waveTimer) || ![...TEAMS].every((t) => isNum(match.waveTimer[t]))) fail('waveTimer needs a number per team')
  if (!Array.isArray(match.pendingSpawns)) fail('pendingSpawns is not a list')
  else if (!match.pendingSpawns.every((s) => isObject(s) && TEAMS.has(s.team) && Number.isInteger(s.lane) && isNum(s.at))) fail('a pending spawn is malformed')
  if (typeof match.matchOver !== 'boolean') fail('matchOver is not a boolean')
  if (match.winner !== null && !TEAMS.has(match.winner)) fail('winner is not a team or null')
  if (!Number.isInteger(match.rng)) fail('rng is not an integer')

  if (!Array.isArray(match.projectiles)) fail('projectiles is not a list')
  else {
    for (const p of match.projectiles) {
      if (!isObject(p) || !ids.has(p.owner) || !isVec(p.position) || !isVec(p.velocity) || !isNum(p.remaining)) fail('a projectile is malformed')
      else if (p.homing && !isRef(p.homing.target)) fail('a projectile homes on a unit not in the save')
    }
  }

  // World's part.
  if (!isNum(match.time) || match.time < 0) fail('time is not a non-negative number')
  if (!Array.isArray(match.eventLog)) fail('eventLog is not a list')
  if (!Number.isInteger(match.eventLogVersion)) fail('eventLogVersion is not an integer')
  if (!Number.isInteger(match.nextLogId)) fail('nextLogId is not an integer')
  return errors
}

function checkUnit(u, isRef, fail) {
  if (!KINDS.has(u.kind)) return fail('unknown kind')
  if (!TEAMS.has(u.team)) fail('unknown team')
  if (!isVec(u.position)) fail('position is not 3 numbers')
  for (const key of ['hp', 'shield', 'stunnedUntil', 'damageReductionUntil', 'attackAimStart']) if (!isNum(u[key])) fail(`${key} is not a number`)
  for (const key of ['alive', 'outOfReach']) if (typeof u[key] !== 'boolean') fail(`${key} is not a boolean`)
  if (!isTime(u.lastAttackAt)) fail('lastAttackAt is not a time')
  if (u.attackLastTickAt !== null && !isNum(u.attackLastTickAt)) fail('attackLastTickAt is not a number or null')
  for (const key of ['lastDamagedBy', 'currentTarget', 'attackTarget', 'tauntedBy']) {
    if (!isRef(u[key])) fail(`${key} points at a unit not in the save`)
  }
  if (u.motion !== null && !(isObject(u.motion) && isVec(u.motion.velocity) && isVec(u.motion.aimVelocity) && isVec(u.motion.prevPos))) {
    fail('motion is malformed')
  }
  if (u.aiTree !== undefined && u.aiTree !== null && typeof u.aiTree !== 'string') fail('aiTree is not a tree id')

  if (u.kind === 'mob' && !isNum(u.laneX)) fail('laneX is not a number')
  if (u.kind === 'tower' && !isRef(u.guardedBy)) fail('guardedBy points at a unit not in the save')
  if (u.kind === 'hero') checkHero(u, fail)
}

function checkHero(h, fail) {
  if (!ROLES.has(h.role)) fail('unknown role')
  if (typeof h.isPlayer !== 'boolean') fail('isPlayer is not a boolean')
  const l = h.loadout
  if (!isObject(l) || !['gold', 'xp', 'level', 'abilityPoints'].every((k) => isNum(l[k])) || !isObject(l.abilityTiers) || !Array.isArray(l.modules)) {
    fail('loadout is malformed')
  } else if (!l.modules.every((m) => m === null || (isObject(m) && typeof m.id === 'string' && isNum(m.paid)))) {
    fail('a module is malformed')
  }
  for (const key of ['yaw', 'pitch', 'turboUntil', 'deadUntil', 'actionLockedUntil', 'bounceFromYaw', 'bounceToYaw']) {
    if (!isNum(h[key])) fail(`${key} is not a number`)
  }
  for (const key of ['lastAbilityAt', 'bounceStart']) if (!isTime(h[key])) fail(`${key} is not a time`)
  if (!isObject(h.lastSpecialAt) || !Object.values(h.lastSpecialAt).every(isTime)) fail('lastSpecialAt is malformed')
  if (!isObject(h.steer) || !isNum(h.steer.x) || !isNum(h.steer.y)) fail('steer is malformed')
  if (!isVec(h.spawnPoint)) fail('spawnPoint is not 3 numbers')
  if (!isObject(h.speedBoost) || !isNum(h.speedBoost.mult) || !isNum(h.speedBoost.until)) fail('speedBoost is malformed')
  if (h.dash !== null && !(isObject(h.dash) && isVec(h.dash.dir) && isNum(h.dash.speed) && isNum(h.dash.until))) fail('dash is malformed')
  if (h.decoy !== null && !(isObject(h.decoy) && isVec(h.decoy.point) && isNum(h.decoy.until))) fail('decoy is malformed')
  if (h.shipFamilyId !== null && typeof h.shipFamilyId !== 'string') fail('shipFamilyId is not a string or null')
  if (!isObject(h.kit) || typeof h.kit.id !== 'string' || (h.kit.state !== null && !isObject(h.kit.state))) fail('kit is malformed')
}
