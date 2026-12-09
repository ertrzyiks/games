import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { World } from '../src/World.js'
import { Hero } from '../src/entities/Hero.js'
import { KIT_IDS } from '../src/specials/index.js'
import { HERO_ROLES, TEAM, SPECIAL_SLOTS, ABILITY_MAX_TIER } from '../src/config.js'
import { seedRandom } from '../src/rng.js'
import { SAVE_SCHEMA_VERSION, SaveError, packSave, migrateSave, validateSave, unpackSave } from '../src/sim/saveSchema.js'
import { defaultAssignments, pilotTick } from './helpers.js'

const SHAPE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/save-shape.json')

// A live-game match (World, with a real scene and effects) flown by the
// scripted pilot on `familyId`'s ship, every special at full tier.
function liveMatch(familyId = 'armor', seed = 77) {
  seedRandom(seed)
  const world = new World(new THREE.Scene(), { trees: defaultAssignments() })
  world.buildMap()
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 40, { isPlayer: true })
  world.spawnHeroes({ player })
  player.applyShipArchetype(familyId)
  for (const slot of SPECIAL_SLOTS) player.loadout.abilityTiers[slot] = ABILITY_MAX_TIER
  return world
}

function play(world, ticks) {
  for (let i = 0; i < ticks; i++) world.time = pilotTick(world, world.time)
  return world
}

const throughJson = (data) => JSON.parse(JSON.stringify(data))

// ---- shape guard --------------------------------------------------------

// Every field path in a save ('units[].kit.state.charge'), so a change to
// what toSave writes shows up as a diff.
function collectPaths(value, at, out) {
  if (Array.isArray(value)) {
    for (const item of value) collectPaths(item, `${at}[]`, out)
  } else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      const p = at ? `${at}.${key}` : key
      out.add(p)
      collectPaths(v, p, out)
    }
  }
  return out
}

test('the shape of a save only changes with a schema version bump', () => {
  // Fights with every kit, sampled often enough to see each kit's optional
  // parts (shields, dives, bombs...) in use.
  const paths = new Set()
  for (const familyId of KIT_IDS.filter((id) => id !== 'standard')) {
    const world = liveMatch(familyId)
    for (let i = 0; i < 120; i++) {
      play(world, 10)
      collectPaths(packSave(world.toSave()), '', paths)
    }
  }
  const shape = { schemaVersion: SAVE_SCHEMA_VERSION, paths: [...paths].sort() }

  if (process.env.UPDATE_SAVE_SHAPE) {
    fs.mkdirSync(path.dirname(SHAPE_FILE), { recursive: true })
    fs.writeFileSync(SHAPE_FILE, JSON.stringify(shape, null, 2) + '\n')
    return
  }
  const howToUpdate = 'then run: UPDATE_SAVE_SHAPE=1 node --test test/saveSchema.test.js'
  assert.ok(fs.existsSync(SHAPE_FILE), `no ${SHAPE_FILE} yet — ${howToUpdate}`)
  const committed = JSON.parse(fs.readFileSync(SHAPE_FILE, 'utf-8'))
  const added = shape.paths.filter((p) => !committed.paths.includes(p))
  const removed = committed.paths.filter((p) => !shape.paths.includes(p))
  if (committed.schemaVersion === SAVE_SCHEMA_VERSION) {
    assert.deepEqual(
      { added, removed },
      { added: [], removed: [] },
      'The save format changed without a version bump. Bump SAVE_SCHEMA_VERSION in src/sim/saveSchema.js, ' +
        `add a migration that turns old saves into the new shape, ${howToUpdate}`
    )
  } else {
    assert.fail(`SAVE_SCHEMA_VERSION is ${SAVE_SCHEMA_VERSION} but the recorded shape is for ${committed.schemaVersion} — ${howToUpdate}`)
  }
})

// ---- migrating -----------------------------------------------------------

test('a save at the current version comes through untouched', () => {
  const doc = packSave({ units: [] })
  assert.equal(migrateSave(doc), doc)
})

test('saves from newer code, unknown versions and non-saves are refused', () => {
  const refused = [
    { schemaVersion: SAVE_SCHEMA_VERSION + 1, match: {} },
    { schemaVersion: 0, match: {} },
    { schemaVersion: '1', match: {} },
    { match: {} },
    { schemaVersion: 1 },
    null,
    'a string',
    [],
  ]
  for (const doc of refused) assert.throws(() => migrateSave(doc), SaveError, JSON.stringify(doc))
})

test('an old save is migrated one version at a time, without touching the original', () => {
  const migrations = {
    1: (m) => ({ ...m, renamed: m.old, old: undefined }),
    2: (m) => {
      m.added = 'default'
    },
  }
  const doc = { schemaVersion: 1, match: { old: 5, keep: [1, 2] } }
  const before = structuredClone(doc)
  const out = migrateSave(doc, migrations, 3)
  assert.deepEqual(out, { schemaVersion: 3, match: { renamed: 5, old: undefined, keep: [1, 2], added: 'default' } })
  assert.deepEqual(doc, before)
  // A version with no migration step can't be brought up to date.
  assert.throws(() => migrateSave({ schemaVersion: 1, match: {} }, { 2: (m) => m }, 3), /no migration from version 1/)
})

// ---- checking ------------------------------------------------------------

test('a real save passes the checks', () => {
  assert.deepEqual(validateSave(throughJson(play(liveMatch(), 600).toSave())), [])
})

test('the checks catch a save restoreSave could not use', () => {
  const good = throughJson(play(liveMatch(), 400).toSave())
  const player = (m) => m.units.find((u) => u.isPlayer)
  const cases = {
    'points at a unit not in the save': (m) => (player(m).currentTarget = 999999),
    'appears twice': (m) => (m.units[1].id = m.units[0].id),
    'expected one player hero': (m) => (player(m).isPlayer = false),
    'position is not 3 numbers': (m) => (m.units[0].position = [0, 'x', 0]),
    'nextUnitId must be above every unit id': (m) => (m.nextUnitId = 1),
    'kit is malformed': (m) => (player(m).kit = { id: 7 }),
    'loadout is malformed': (m) => delete player(m).loadout.gold,
    'unknown kind': (m) => (m.units[0].kind = 'dragon'),
    'time is not a non-negative number': (m) => delete m.time,
    'a projectile is malformed': (m) => m.projectiles.push({ owner: 999999 }),
  }
  for (const [expected, breakIt] of Object.entries(cases)) {
    const m = structuredClone(good)
    breakIt(m)
    const errors = validateSave(m)
    assert.ok(errors.some((e) => e.includes(expected)), `${expected}: got ${JSON.stringify(errors)}`)
  }
})

// ---- the whole way in ----------------------------------------------------

test('pack, JSON and unpack give back a match that restores exactly', () => {
  const world = play(liveMatch('wingman'), 500)
  const stored = JSON.stringify(packSave(world.toSave()))
  const match = unpackSave(JSON.parse(stored))
  const copy = new World(new THREE.Scene(), { trees: defaultAssignments() }).restoreSave(match)
  assert.equal(JSON.stringify(copy.toSave()), JSON.stringify(world.toSave()))
})

test('unpack refuses a save that fails the checks', () => {
  const doc = throughJson(packSave(play(liveMatch(), 100).toSave()))
  doc.match.units = doc.match.units.filter((u) => !u.isPlayer)
  assert.throws(() => unpackSave(doc), (e) => e instanceof SaveError && /expected one player hero/.test(e.message))
})
