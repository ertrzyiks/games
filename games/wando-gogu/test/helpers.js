// Shared test fixtures: the committed AI trees/assignments, resolved the
// same way scripts/simulate-match.js does it, for both teams.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateTree } from '../src/aiTrees/schema.js'
import { tagTreeRoot } from '../src/aiTrees/treeIds.js'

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

// A small, fast match: one lane, one tower per side, 30 sim-seconds.
export const QUICK_MATCH = { maxDurationMs: 30_000, laneIndices: [1], towersPerLane: 1 }
