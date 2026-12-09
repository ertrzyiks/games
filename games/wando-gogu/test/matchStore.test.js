import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { World } from '../src/World.js'
import { Hero } from '../src/entities/Hero.js'
import { createMatchStore, MATCH_STORAGE_KEY } from '../src/game/matchStore.js'
import { createPilotCamera } from '../src/game/pilotCamera.js'
import { HERO_ROLES, TEAM, RESPAWN_MS, CRASH_FALL_MS } from '../src/config.js'
import { SAVE_SCHEMA_VERSION } from '../src/sim/saveSchema.js'
import { seedRandom } from '../src/rng.js'
import { defaultAssignments, pilotTick } from './helpers.js'

// The live game's save between page loads (game/matchStore.js), and
// picking a dead player's respawn back up after one (pilotCamera.resume).

function fakeStorage() {
  const items = new Map()
  return {
    items,
    getItem: (k) => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => items.set(k, String(v)),
    removeItem: (k) => items.delete(k),
  }
}

function quietLog() {
  const warnings = []
  return { warnings, warn: (...args) => warnings.push(args.join(' ')) }
}

const newWorld = () => new World(new THREE.Scene(), { trees: defaultAssignments() })

function liveMatch(ticks = 300) {
  seedRandom(5)
  const world = newWorld()
  world.buildMap()
  const player = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 40, { isPlayer: true })
  world.spawnHeroes({ player })
  player.applyShipArchetype('siphon')
  for (let i = 0; i < ticks; i++) world.time = pilotTick(world, world.time)
  return world
}

test('a saved match loads back, ready to restore exactly', () => {
  const storage = fakeStorage()
  const store = createMatchStore(storage)
  const world = liveMatch()
  assert.equal(store.save(world), true)
  assert.equal(JSON.parse(storage.items.get(MATCH_STORAGE_KEY)).schemaVersion, SAVE_SCHEMA_VERSION)

  const copy = newWorld().restoreSave(store.load())
  assert.equal(JSON.stringify(copy.toSave()), JSON.stringify(world.toSave()))
  assert.equal(copy.player.shipFamilyId, 'siphon')
})

test('nothing saved loads as nothing', () => {
  assert.equal(createMatchStore(fakeStorage()).load(), null)
})

test('a save that cannot be used is discarded, so it cannot break the next load too', () => {
  const unusable = {
    'not JSON': '{"schemaVersion":',
    'from newer code': JSON.stringify({ schemaVersion: SAVE_SCHEMA_VERSION + 1, match: {} }),
    'failing the checks': JSON.stringify({ schemaVersion: SAVE_SCHEMA_VERSION, match: { units: [] } }),
  }
  for (const [label, raw] of Object.entries(unusable)) {
    const storage = fakeStorage()
    storage.setItem(MATCH_STORAGE_KEY, raw)
    const log = quietLog()
    assert.equal(createMatchStore(storage, { log }).load(), null, label)
    assert.equal(storage.items.has(MATCH_STORAGE_KEY), false, `${label}: removed`)
    assert.equal(log.warnings.length, 1, `${label}: reported`)
  }
})

test('storage that fails or is missing never stops the game', () => {
  const broken = {
    getItem() {
      throw new Error('denied')
    },
    setItem() {
      throw new Error('quota')
    },
    removeItem() {
      throw new Error('denied')
    },
  }
  const log = quietLog()
  const store = createMatchStore(broken, { log })
  assert.equal(store.load(), null)
  assert.equal(store.save(liveMatch(10)), false)
  assert.doesNotThrow(() => store.clear())

  const none = createMatchStore(undefined, { log })
  assert.equal(none.load(), null)
  assert.doesNotThrow(() => none.clear())
})

test('clear removes the save', () => {
  const storage = fakeStorage()
  const store = createMatchStore(storage)
  store.save(liveMatch(10))
  store.clear()
  assert.equal(store.load(), null)
})

// ---- resuming the player's respawn -------------------------------------

function deadPlayer(diedAt) {
  const hero = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })
  hero.position.y = 12
  hero.takeDamage(hero.hp, null, diedAt)
  assert.equal(hero.alive, false)
  return hero
}

test('a player restored mid-countdown keeps the time she had left', () => {
  const diedAt = 10_000
  const hero = deadPlayer(diedAt)
  const loadedAt = diedAt + CRASH_FALL_MS + 2000 // 2 s into the countdown
  const cam = createPilotCamera(new THREE.PerspectiveCamera(), hero)
  cam.resume(loadedAt)
  assert.equal(cam.crashed, true)
  assert.equal(cam.respawnSeconds(loadedAt), Math.ceil((RESPAWN_MS - 2000) / 1000))

  cam.update(loadedAt + RESPAWN_MS - 2000 - 50, 0.05)
  assert.equal(hero.alive, false, 'not yet')
  cam.update(loadedAt + RESPAWN_MS - 2000, 0.05)
  assert.equal(hero.alive, true, 'respawned on time')
  assert.equal(cam.crashed, false)
})

test('a player restored mid-fall carries on falling, then counts down', () => {
  const diedAt = 10_000
  const hero = deadPlayer(diedAt)
  const loadedAt = diedAt + CRASH_FALL_MS / 2
  const cam = createPilotCamera(new THREE.PerspectiveCamera(), hero)
  cam.resume(loadedAt)
  assert.equal(cam.crashed, true)
  assert.equal(cam.respawnSeconds(loadedAt), null, 'still falling')
  let now = loadedAt
  while (now < diedAt + CRASH_FALL_MS) cam.update((now += 50), 0.05)
  assert.ok(hero.position.y < 1, 'on the ground')
  assert.equal(cam.respawnSeconds(now), Math.ceil(RESPAWN_MS / 1000))
})

test('resume does nothing for a living player', () => {
  const hero = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0, { isPlayer: true })
  const cam = createPilotCamera(new THREE.PerspectiveCamera(), hero)
  cam.resume(5000)
  assert.equal(cam.crashed, false)
})
