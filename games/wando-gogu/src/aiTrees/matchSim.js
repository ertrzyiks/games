// Headless full-match simulator — runs an entire Wando & Gogu match (both
// bases, every tower, both sides' mob waves, 3 tree-driven heroes per
// side) with no rendering and no wall clock, as fast as the CPU allows,
// and reports who won plus kill-count stats.
//
// Used by scripts/simulate-match.js (CLI, for batch runs while tuning AI
// trees), the Match Sim page (match-sim.html / matchSimMain.js, via
// matchSim.worker.js) and the dev server's /api/simulate-match. No DOM/fs/
// server dependency, so it runs the same way in Node and in the browser.
//
// The match itself is sim/Simulation.js — the same rules class the live
// game's World extends — so tuning results reflect the real game: same
// setup, waves, rewards and AI-hero levelling. Both sides are AI here, so
// the only thing missing is the player's own gold/shop.
import { Simulation, TEAMS } from '../sim/Simulation.js'
import { seedRandom, randomSeed } from '../rng.js'
import { TEAM, LANE_X, otherTeam } from '../config.js'

// `assignments` is `{ [team]: { mob, tower, hero } }`, each value a
// resolved tree root node (a trees/*.json file's `.root`) or an array of
// them. This engine never resolves tree ids itself; callers (the CLI, the
// Match Sim page, the dev server) decide what each slot runs. An empty
// slot means those units never act.
function normalizeAssignments(assignments) {
  const slot = (team, key) => {
    const value = assignments?.[team]?.[key]
    if (!value) return []
    return (Array.isArray(value) ? value : [value]).filter(Boolean)
  }
  return Object.fromEntries(TEAMS.map((team) => [team, { mob: slot(team, 'mob'), tower: slot(team, 'tower'), hero: slot(team, 'hero') }]))
}

function emptyTally() {
  return { byTower: 0, byHero: 0, byMob: 0, byBase: 0, byEnvironment: 0, total: 0 }
}

const TALLY_KEY = { tower: 'byTower', hero: 'byHero', mob: 'byMob', base: 'byBase' }

// Runs one full match to completion (or until `maxDurationMs` of simulated
// time passes, counted as a draw) and returns a plain, JSON-serializable
// result.
//
// `dt` is the fixed timestep in seconds (default 30Hz, the live game's
// typical frame time). `seed` makes the match reproducible: the same seed
// and inputs give the same result (it is returned, so any run can be
// replayed).
//
// The remaining options shrink the map for fast AI-tuning iteration (a
// full 3-lane, 2-tower match is very hard to actually win within 15
// sim-minutes): `laneIndices` picks which LANE_X lanes exist, `towersPerLane`
// is 2 (the guarded pair) or 1, and `towerHp`/`baseHp` override the config
// values. None of this changes the live game's balance.
export function simulateMatch({
  assignments,
  dt = 1 / 30,
  maxDurationMs = 15 * 60 * 1000,
  laneIndices = LANE_X.map((_, i) => i),
  towersPerLane = 2,
  towerHp,
  baseHp,
  seed = randomSeed(),
} = {}) {
  seedRandom(seed)
  const trees = normalizeAssignments(assignments)
  const sim = new Simulation({ trees, laneIndices })

  const kills = { [TEAM.ALLY]: emptyTally(), [TEAM.ENEMY]: emptyTally() }
  const lost = {
    [TEAM.ALLY]: { mobs: 0, towers: 0, heroes: 0, baseDestroyed: false },
    [TEAM.ENEMY]: { mobs: 0, towers: 0, heroes: 0, baseDestroyed: false },
  }

  // Credits `victim`'s death to whoever landed the killing blow
  // (victim.lastDamagedBy); a death with no recorded attacker counts as
  // byEnvironment for the other side.
  sim.onUnitDeath = (victim) => {
    const killer = victim.lastDamagedBy
    if (killer) {
      if (killer.kind === 'hero') killer.simKills = (killer.simKills ?? 0) + 1
      kills[killer.team][TALLY_KEY[killer.kind]] += 1
      kills[killer.team].total += 1
    } else {
      kills[otherTeam(victim.team)].byEnvironment += 1
      kills[otherTeam(victim.team)].total += 1
    }
    const victimLoss = lost[victim.team]
    if (victim.kind === 'mob') victimLoss.mobs += 1
    else if (victim.kind === 'tower') victimLoss.towers += 1
    else if (victim.kind === 'hero') {
      victimLoss.heroes += 1
      victim.simDeaths = (victim.simDeaths ?? 0) + 1
    } else if (victim.kind === 'base') victimLoss.baseDestroyed = true
  }

  sim.buildMap({ towersPerLane, towerHp, baseHp })
  // Heroes take the side's hero trees in lineup order (3 heroes + 3 trees
  // = one of each), so batch comparisons are even.
  sim.spawnHeroes({ byLineup: true })

  let now = 0
  const dtMs = dt * 1000
  let ticks = 0
  const maxTicks = Math.ceil(maxDurationMs / dtMs)
  for (; ticks < maxTicks && !sim.matchOver; ticks++) {
    sim.update(dt, now)
    now += dtMs
  }

  const { towers, heroes, strongholds } = sim
  return {
    seed,
    winner: sim.winner,
    draw: !sim.matchOver,
    durationMs: now,
    ticks,
    finalBaseHp: { [TEAM.ALLY]: strongholds[TEAM.ALLY].hp, [TEAM.ENEMY]: strongholds[TEAM.ENEMY].hp },
    towersStanding: {
      [TEAM.ALLY]: towers.filter((t) => t.team === TEAM.ALLY && t.alive).length,
      [TEAM.ENEMY]: towers.filter((t) => t.team === TEAM.ENEMY && t.alive).length,
    },
    kills: { [TEAM.ALLY]: kills[TEAM.ALLY], [TEAM.ENEMY]: kills[TEAM.ENEMY] },
    // Projectile shots fired/landed per shooter kind (projectiles.js).
    shots: { fired: { ...sim.projectiles.stats.fired }, hit: { ...sim.projectiles.stats.hit } },
    lost: { [TEAM.ALLY]: lost[TEAM.ALLY], [TEAM.ENEMY]: lost[TEAM.ENEMY] },
    // One entry per hero, in lineup order per team — kills landed, times
    // died, final level, and which entry of the side's hero list it ran
    // (null with no trees).
    heroStats: heroes.map((h) => ({
      team: h.team,
      role: h.role,
      treeIndex: trees[h.team].hero.length ? h.treeIndex % trees[h.team].hero.length : null,
      kills: h.simKills ?? 0,
      deaths: h.simDeaths ?? 0,
      level: h.level,
      gold: h.loadout.gold,
    })),
  }
}
