#!/usr/bin/env node
// CLI front end for src/aiTrees/matchSim.js — runs one or more full headless
// matches and reports who won plus kill stats, so AI trees can be compared
// and tuned without opening the game or the editor. Run from this package's
// directory (games/wando-gogu):
//
//   node scripts/simulate-match.js
//   node scripts/simulate-match.js --matches=20
//   node scripts/simulate-match.js --ally-mob=mob-aggressive --matches=50 --json
//   node scripts/simulate-match.js --ally-hero=hero-offensive,hero-defensive
//
// Every --<team>-<slot> flag takes one or more comma-separated tree ids —
// the filenames (without .json) of src/aiTrees/trees/*.json, exactly as
// editor.html saves them. Slots are the same unit types as
// assignments.json: mob, tower, hero (one hero category — see
// entities/Hero.js). With several trees, a side's 3 heroes cycle through
// them in order and each mob/tower picks one at random (see matchSim.js's
// pickTree). Any slot not passed on the command line defaults to every
// tree assignments.json currently enables for it, applied to both teams —
// i.e. with no flags at all, both sides run identically, which is the
// useful baseline to diff a candidate tree against.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { simulateMatch } from '../src/aiTrees/matchSim.js'
import { TEAM } from '../src/config.js'
import { migrateTree } from '../src/aiTrees/schema.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const TREES_DIR = path.join(ROOT, 'src/aiTrees/trees')
const ASSIGNMENTS_PATH = path.join(ROOT, 'src/aiTrees/assignments.json')

const SLOTS = ['mob', 'tower', 'hero']

function parseArgs(argv) {
  const args = {
    matches: 1,
    json: false,
    dt: 1 / 30,
    maxDurationMs: 15 * 60 * 1000,
    singleLane: false,
    towerHp: undefined,
    baseHp: undefined,
    overrides: { ally: {}, enemy: {} },
  }
  for (const raw of argv) {
    const [flag, value] = raw.replace(/^--/, '').split(/=(.*)/s)
    if (flag === 'matches') args.matches = Math.max(1, parseInt(value, 10) || 1)
    else if (flag === 'json') args.json = true
    else if (flag === 'dt') args.dt = parseFloat(value)
    else if (flag === 'max-duration-ms') args.maxDurationMs = parseInt(value, 10)
    else if (flag === 'single-lane') args.singleLane = true
    else if (flag === 'tower-hp') args.towerHp = parseInt(value, 10)
    else if (flag === 'base-hp') args.baseHp = parseInt(value, 10)
    else if (flag === 'help' || flag === 'h') args.help = true
    else {
      const match = flag.match(/^(ally|enemy)-(mob|tower|hero)$/i)
      if (!match) {
        throw new Error(`Unknown flag --${flag} (see --help)`)
      }
      const [, team, slot] = match
      args.overrides[team.toLowerCase()][slot.toLowerCase()] = value.split(',').map((id) => id.trim()).filter(Boolean)
    }
  }
  return args
}

function printHelp() {
  console.log(`Usage: node scripts/simulate-match.js [options]

  --matches=N             Run N matches and report aggregate stats (default 1)
  --dt=SECONDS            Fixed tick timestep in seconds (default 1/30)
  --max-duration-ms=MS    Simulated-time cap before a stalemate counts as a draw (default 900000)
  --single-lane           Shrink the map to one lane with one unguarded tower per side
                          instead of 3 lanes x 2 towers each (see matchSim.js's
                          laneIndices/towersPerLane) -- a full map rarely resolves
                          to a winner within any reasonable time, which makes it a
                          poor sandbox for comparing two trees' win rates.
  --tower-hp=N            Override every tower's HP (default: config.js's TOWER_STATS.hp)
  --base-hp=N             Override every base's HP (default: config.js's BASE_STATS.hp)
  --ally-<slot>=ID[,ID]   Override the tree(s) for the ally side
  --enemy-<slot>=ID[,ID]  Override the tree(s) for the enemy side
                          <slot> is one of: mob, tower, hero. With several ids,
                          heroes cycle through them; mobs/towers pick at random.
  --json                  Print raw JSON instead of a formatted summary
  --help                  Show this message

Tree ids are filenames under src/aiTrees/trees/ (without .json). Unset slots
fall back to every tree src/aiTrees/assignments.json enables for them,
applied to both teams.`)
}

function loadTree(id) {
  const file = path.join(TREES_DIR, `${id}.json`)
  if (!fs.existsSync(file)) throw new Error(`No such tree "${id}" (expected ${file})`)
  return migrateTree(JSON.parse(fs.readFileSync(file, 'utf-8'))).root
}

function buildAssignments(overrides) {
  const defaults = JSON.parse(fs.readFileSync(ASSIGNMENTS_PATH, 'utf-8'))
  const result = { [TEAM.ALLY]: {}, [TEAM.ENEMY]: {} }
  for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
    for (const slot of SLOTS) {
      const ids = overrides[team][slot] ?? defaults[slot] ?? []
      result[team][slot] = ids.map(loadTree)
    }
  }
  return result
}

function emptyTally() {
  return { byTower: 0, byHero: 0, byMob: 0, byBase: 0, byEnvironment: 0, total: 0 }
}

function addTally(into, from) {
  for (const key of Object.keys(into)) into[key] += from[key]
}

function aggregate(results) {
  const summary = {
    matches: results.length,
    wins: { [TEAM.ALLY]: 0, [TEAM.ENEMY]: 0 },
    draws: 0,
    avgDurationMs: 0,
    kills: { [TEAM.ALLY]: emptyTally(), [TEAM.ENEMY]: emptyTally() },
    lost: {
      [TEAM.ALLY]: { mobs: 0, towers: 0, heroes: 0, baseDestroyedCount: 0 },
      [TEAM.ENEMY]: { mobs: 0, towers: 0, heroes: 0, baseDestroyedCount: 0 },
    },
  }
  for (const r of results) {
    if (r.draw) summary.draws++
    else summary.wins[r.winner]++
    summary.avgDurationMs += r.durationMs
    for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
      addTally(summary.kills[team], r.kills[team])
      summary.lost[team].mobs += r.lost[team].mobs
      summary.lost[team].towers += r.lost[team].towers
      summary.lost[team].heroes += r.lost[team].heroes
      if (r.lost[team].baseDestroyed) summary.lost[team].baseDestroyedCount++
    }
  }
  summary.avgDurationMs /= results.length
  return summary
}

function formatTally(t) {
  return `tower ${t.byTower}, hero ${t.byHero}, mob ${t.byMob}, base ${t.byBase}${t.byEnvironment ? `, env ${t.byEnvironment}` : ''} (total ${t.total})`
}

function printSummary(summary, args) {
  console.log(`Ran ${summary.matches} match(es)`)
  console.log(
    `Wins — ally: ${summary.wins[TEAM.ALLY]}, enemy: ${summary.wins[TEAM.ENEMY]}, draws: ${summary.draws}` +
      ` (avg duration ${(summary.avgDurationMs / 1000).toFixed(1)}s of simulated time)`
  )
  for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
    console.log(`${team} kills by: ${formatTally(summary.kills[team])}`)
  }
  for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
    const l = summary.lost[team]
    console.log(
      `${team} lost: ${l.mobs} mobs, ${l.towers} towers, ${l.heroes} heroes, base destroyed in ${l.baseDestroyedCount}/${summary.matches} match(es)`
    )
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }
  const assignments = buildAssignments(args.overrides)

  const simOptions = { assignments, dt: args.dt, maxDurationMs: args.maxDurationMs }
  if (args.singleLane) {
    simOptions.laneIndices = [1] // center lane only (LANE_X[1] === 0)
    simOptions.towersPerLane = 1
  }
  if (args.towerHp) simOptions.towerHp = args.towerHp
  if (args.baseHp) simOptions.baseHp = args.baseHp

  const results = []
  for (let i = 0; i < args.matches; i++) {
    results.push(simulateMatch(simOptions))
  }

  if (args.json) {
    console.log(JSON.stringify(args.matches === 1 ? results[0] : { summary: aggregate(results), results }, null, 2))
    return
  }

  if (args.matches === 1) {
    const r = results[0]
    console.log(r.draw ? 'Draw (hit the time cap)' : `Winner: ${r.winner}`)
    console.log(`Duration: ${(r.durationMs / 1000).toFixed(1)}s of simulated time (${r.ticks} ticks)`)
    console.log(`Towers standing — ally: ${r.towersStanding[TEAM.ALLY]}, enemy: ${r.towersStanding[TEAM.ENEMY]}`)
    for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
      console.log(`${team} kills by: ${formatTally(r.kills[team])}`)
    }
  } else {
    printSummary(aggregate(results), args)
  }
}

try {
  main()
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
