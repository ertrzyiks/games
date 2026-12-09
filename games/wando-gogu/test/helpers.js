// Shared test fixtures: the committed AI trees/assignments, resolved the
// same way scripts/simulate-match.js does it, for both teams.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateTree } from '../src/aiTrees/schema.js'
import { tagTreeRoot } from '../src/aiTrees/treeIds.js'
import { steerToward } from '../src/ai.js'
import { SPECIAL_SLOTS, otherTeam } from '../src/config.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const TREES_DIR = path.join(ROOT, 'src/aiTrees/trees')

export function readTree(id) {
  return migrateTree(JSON.parse(fs.readFileSync(path.join(TREES_DIR, `${id}.json`), 'utf-8')))
}

export function allTrees() {
  return fs
    .readdirSync(TREES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ file: f, tree: JSON.parse(fs.readFileSync(path.join(TREES_DIR, f), 'utf-8')) }))
}

export function defaultAssignments() {
  const enabled = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/aiTrees/assignments.json'), 'utf-8'))
  const slot = (key) => enabled[key].map((id) => tagTreeRoot(readTree(id).root, id))
  const side = () => ({ mob: slot('mob'), tower: slot('tower'), hero: slot('hero') })
  return { ally: side(), enemy: side() }
}

// A scripted pilot for the player's hero, for one 50 ms tick: flies at the
// enemy base, fires the gun in bursts and uses every special the moment
// it's ready, on the nearest enemy, then steps the match. Only reads the
// match, so the same match always gets the same inputs. Returns the next
// tick's time.
export const PILOT_DT_MS = 50
export function pilotTick(sim, now) {
  const hero = sim.heroes.find((h) => h.isPlayer)
  if (!hero.alive && now >= hero.deadUntil) hero.respawn(now) // pilotCamera's job in the live game
  if (hero.alive) {
    steerToward(hero, sim.strongholds[otherTeam(hero.team)].position)
    if (Math.round(now / PILOT_DT_MS) % 80 < 25) sim.fireGun(hero, now, null)
    const target = sim.nearestEnemyInRadius(hero, 60)
    for (const slot of SPECIAL_SLOTS) sim.useSpecial(hero, slot, now, { target })
  }
  sim.update(PILOT_DT_MS / 1000, now)
  return now + PILOT_DT_MS
}

// A small, fast match: one lane, one tower per side, 30 sim-seconds.
export const QUICK_MATCH = { maxDurationMs: 30_000, laneIndices: [1], towersPerLane: 1 }
