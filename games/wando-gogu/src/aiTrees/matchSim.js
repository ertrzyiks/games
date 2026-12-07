// Headless full-match simulator — runs an entire Wando & Gogu match (both
// bases, every tower, both sides' mob waves, 3 tree-driven heroes per
// side) with no rendering and no wall clock,
// as fast as the CPU allows, and reports who won plus kill-count stats.
//
// Used by scripts/simulate-match.js (CLI, for batch runs while tuning AI
// trees) and by the Match Sim page (match-sim.html / matchSimMain.js) — see
// both for how `assignments` gets built. This file itself has no DOM/fs/
// server dependency, so it runs the same way in Node and in the browser.
//
// Deliberately NOT built on World.js: World.js is the live single-player
// game's orchestrator, wired for exactly one human-piloted hero (gold, a
// shop, modules) — generalizing that to two fully-AI, symmetric sides
// would mean reworking code the live game depends on. Both sides here are
// plain AI, so there's no shop/gold to begin with, and no leveling either
// (see Hero.recomputeStats/addXp — nothing in this file ever calls them,
// so every hero just keeps its base stats for the whole match); what's
// reused is the real entity classes (Hero/Mob/Tower/Stronghold) and the
// real tree interpreter, so combat plays out exactly like the live game
// would, module for module.
import { Hero } from '../entities/Hero.js'
import { Mob, randomLaneX } from '../entities/Mob.js'
import { Tower } from '../entities/Tower.js'
import { Stronghold } from '../entities/Stronghold.js'
import { runTree } from './interpreter.js'
import { attackOnlyStep } from '../ai.js'
import { createProjectileSystem } from '../projectiles.js'
import {
  TEAM,
  TOWER_Z,
  LANE_X,
  HERO_ROLES,
  MOB_WAVE_SIZE,
  MOB_WAVE_INTERVAL_MS,
  MOB_SPAWN_STAGGER_MS,
  MOB_SEPARATION_RADIUS,
  randomHeroSpawn,
  otherTeam,
} from '../config.js'

const TEAMS = [TEAM.ALLY, TEAM.ENEMY]

// Every attack/ability in the game routes a purely cosmetic callback
// through `world.effects` (projectile meshes, aim-line telegraphs,
// shield/boost particles) — see effects.js. None of it has gameplay
// weight: projectile flight and hits live in `world.projectiles`
// (projectiles.js), which this sim ticks exactly like World.js does, so
// shots travel and miss here just as they do in the live game.
function createNullEffects() {
  return {
    triggerAttackEffect() {},
    trackProjectile() {},
    spawnExplosion() {},
    setShieldActive() {},
    setBoosting() {},
    startAimLine() {},
    updateAimLine() {},
    cancelAimLine() {},
    update() {},
  }
}

// Same filtering semantics as World.js's nearestEnemyInRadius/unitsInRadius
// (kept as its own copy rather than imported — World.js's version is an
// instance method tied to its own gold/xp side effects elsewhere in that
// class, and this engine deliberately doesn't share that class; see the
// header comment above).
class MatchWorld {
  constructor() {
    this.units = []
    this.effects = createNullEffects()
    this.projectiles = createProjectileSystem(this)
  }

  allAlive() {
    return this.units.filter((u) => u.alive)
  }

  nearestEnemyInRadius(unit, radius, unitType, attackingKind, hpBelowPct) {
    let nearest = null
    let nearestDist = radius
    for (const other of this.allAlive()) {
      if (other.team === unit.team || other === unit) continue
      if (unitType && unitType !== 'any') {
        const matches = unitType === 'player' ? other.isPlayer : other.kind === unitType
        if (!matches) continue
      }
      if (attackingKind && attackingKind !== 'any' && other.currentTarget?.kind !== attackingKind) continue
      if (hpBelowPct && hpBelowPct !== '100' && (other.hp / other.maxHp) * 100 > Number(hpBelowPct)) continue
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
}

// `assignments` is `{ [team]: { mob, tower, hero } }`, each value either a
// resolved tree **root node** (the same shape as a trees/*.json file's
// `.root`) or an array of them — several AIs attached to the same unit
// type, the same way assignments.json enables more than one tree per
// type in the live game. See pickTree for how a unit gets one. This engine never resolves a tree id or touches the
// filesystem/network itself — on purpose, so it behaves identically in
// Node and in the browser; it's the caller's job to decide what each slot
// should run (the CLI reads src/aiTrees/assignments.json and trees/*.json
// off disk and applies --ally-*/--enemy-* overrides, the editor fetches the
// same files over its dev-server API or serializes whatever's live in its
// own node graph) and pass a fully-resolved object in. A slot left
// unset/null/empty just means that unit's tree never runs (runTree already
// no-ops on a null tree), so a caller that wants "default behavior" must
// resolve that default itself rather than relying on one baked in here.
function treesForSlot(assignments, team, slot) {
  const value = assignments?.[team]?.[slot]
  if (!value) return []
  return (Array.isArray(value) ? value : [value]).filter(Boolean)
}

// One tree out of a slot's list. Heroes pass their lineup index so a
// side's heroes cycle through the list in order (3 heroes + 3 trees = one
// of each, every match) — a deterministic split keeps batch comparisons
// meaningful. Mobs/towers pass nothing and get one at random, same as the
// live game's World._pickTree.
function pickTree(trees, index) {
  if (!trees.length) return null
  if (index === undefined) return trees[Math.floor(Math.random() * trees.length)]
  return trees[index % trees.length]
}

const OUTER_HERO_ROLES = [HERO_ROLES.MARKSMAN, HERO_ROLES.SENTINEL]
const OUTER_LANE_X = [LANE_X[0], LANE_X[LANE_X.length - 1]]

// One hero category (see entities/Hero.js): every hero below is the same
// kind of unit, differing only in role stats, spawn point and whichever
// tree it drew from the side's 'hero' list — so kills are tallied under a
// single byHero, never split by lineup position.
function emptyTally() {
  return { byTower: 0, byHero: 0, byMob: 0, byBase: 0, byEnvironment: 0, total: 0 }
}

const TALLY_KEY = { tower: 'byTower', hero: 'byHero', mob: 'byMob', base: 'byBase' }

// Runs one full match to completion (or until `maxDurationMs` of simulated
// time passes, counted as a draw) and returns a plain, JSON-serializable
// result — no entity objects, no THREE references — so callers (the CLI's
// --json output, the editor's results panel) can do whatever they want with
// it without pulling in the simulation's own classes.
//
// `dt` is the fixed per-tick timestep in seconds (default: a 30Hz tick,
// matching the live game's typical frame time) — smaller is more accurate
// but slower to simulate; this never actually paces itself against the
// wall clock, so "slower" only means more loop iterations, not more real
// time, aside from the CPU cost of each one. `maxDurationMs` of simulated
// time (default 15 sim-minutes, well above how long an evenly-matched pair
// of trees tends to take to actually break a base per manual testing)
// caps a genuine stalemate as a draw rather than looping forever.
//
// The remaining options shrink the map itself, for fast AI-tuning
// iteration rather than full-fidelity play: a full 3-lane, 2-tower-per-lane,
// 2200hp-base match is extremely resistant to ever actually being won (see
// .scratch/wando-gogu-arts/ — manual testing never broke a base within 15
// sim-minutes even with a decisive hero-AI edge, only against a fully inert
// opponent), which makes it a poor sandbox for comparing two trees' win
// rates. `laneIndices` picks which of config.js's LANE_X lanes exist at all
// (default all 3; [1] alone gives a single center lane, closer to this
// game's original pre-3-lane shape); `towersPerLane` is 2 (the normal
// [nearBase, nearMid] guarded pair) or 1 (a single, unguarded tower);
// `towerHp`/`baseHp` override TOWER_STATS.hp/BASE_STATS.hp for every
// tower/stronghold built this match, left at their normal values when
// omitted. None of this touches config.js, so the live game's own balance
// is untouched either way.
export function simulateMatch({
  assignments,
  dt = 1 / 30,
  maxDurationMs = 15 * 60 * 1000,
  laneIndices = LANE_X.map((_, i) => i),
  towersPerLane = 2,
  towerHp,
  baseHp,
} = {}) {
  const world = new MatchWorld()
  const strongholds = {}
  const towers = []
  const heroes = []
  let mobs = []

  const kills = { [TEAM.ALLY]: emptyTally(), [TEAM.ENEMY]: emptyTally() }
  const lost = {
    [TEAM.ALLY]: { mobs: 0, towers: 0, heroes: 0, baseDestroyed: false },
    [TEAM.ENEMY]: { mobs: 0, towers: 0, heroes: 0, baseDestroyed: false },
  }

  // Records `victim`'s death against whoever's credited with killing it
  // (victim.lastDamagedBy, same convention World.js's _logKill uses) —
  // environment/self-inflicted deaths (collision-death with no recorded
  // attacker, which can't happen in practice, but stay defensive) count
  // under byEnvironment rather than being dropped.
  function recordKill(victim) {
    const killer = victim.lastDamagedBy
    if (killer) {
      if (killer.kind === 'hero') killer.simKills = (killer.simKills ?? 0) + 1
      const tally = kills[killer.team]
      const key = TALLY_KEY[killer.kind]
      tally[key] += 1
      tally.total += 1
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
    }
    else if (victim.kind === 'base') victimLoss.baseDestroyed = true
  }

  for (const team of TEAMS) {
    const stronghold = new Stronghold(team)
    if (baseHp) {
      stronghold.maxHp = baseHp
      stronghold.hp = baseHp
    }
    stronghold.onDeath = () => recordKill(stronghold)
    strongholds[team] = stronghold
    world.units.push(stronghold)

    laneIndices.forEach((lane) => {
      const x = LANE_X[lane]
      const [nearBaseZ, nearMidZ] = TOWER_Z[team]
      const laneTowers =
        towersPerLane >= 2
          ? (() => {
              const nearMidTower = new Tower(team, x, nearMidZ)
              const nearBaseTower = new Tower(team, x, nearBaseZ, { guardedBy: nearMidTower })
              return [nearBaseTower, nearMidTower]
            })()
          : [new Tower(team, x, nearBaseZ)]
      for (const tower of laneTowers) {
        tower.lane = lane
        if (towerHp) {
          tower.maxHp = towerHp
          tower.hp = towerHp
        }
        tower.onDeath = () => recordKill(tower)
        towers.push(tower)
        world.units.push(tower)
      }
    })

    // Same 3-hero lineup and spawn points as the live game (main.js): a
    // Vanguard at a random spawn plus a Marksman and a Sentinel near the
    // base on the outer lanes.
    const roamSpawn = randomHeroSpawn(team)
    const baseZ = strongholds[team].position.z
    const lineup = [
      { role: HERO_ROLES.VANGUARD, x: roamSpawn.x, z: roamSpawn.z },
      ...OUTER_HERO_ROLES.map((role, i) => ({ role, x: OUTER_LANE_X[i], z: baseZ - Math.sign(baseZ) * 6 })),
    ]
    const heroTrees = treesForSlot(assignments, team, 'hero')
    lineup.forEach(({ role, x, z }, i) => {
      const hero = new Hero(role, team, x, z)
      hero.aiTree = pickTree(heroTrees, i)
      // Which entry of the side's hero list this hero runs (null with no
      // trees) — lets a caller map heroStats back to the tree ids it sent.
      hero.simTreeIndex = heroTrees.length ? i % heroTrees.length : null
      hero.onDeath = () => recordKill(hero)
      heroes.push(hero)
      world.units.push(hero)
    })
  }

  const trees = Object.fromEntries(
    TEAMS.map((team) => [team, { mob: treesForSlot(assignments, team, 'mob'), tower: treesForSlot(assignments, team, 'tower') }])
  )
  for (const tower of towers) tower.aiTree = pickTree(trees[tower.team].tower)

  const waveTimer = { [TEAM.ALLY]: MOB_WAVE_INTERVAL_MS, [TEAM.ENEMY]: MOB_WAVE_INTERVAL_MS }
  let pendingSpawns = []

  function spawnMob(team, lane) {
    const laneX = randomLaneX(lane)
    const points = [{ x: 0, z: strongholds[team].position.z }]
    for (const tower of towers) {
      if (tower.team === team && tower.alive && Math.abs(tower.mesh.position.x - LANE_X[lane]) < 1) {
        points.push({ x: laneX, z: tower.mesh.position.z })
      }
    }
    const spawn = points[Math.floor(Math.random() * points.length)]
    const mob = new Mob(team, spawn.x, spawn.z, laneX)
    mob.aiTree = pickTree(trees[team].mob)
    mob.onDeath = () => recordKill(mob)
    mobs.push(mob)
    world.units.push(mob)
  }

  function spawnWaves(dtMs) {
    for (const team of TEAMS) {
      waveTimer[team] -= dtMs
      if (waveTimer[team] <= 0) {
        waveTimer[team] = MOB_WAVE_INTERVAL_MS
        for (let i = 0; i < MOB_WAVE_SIZE; i++) {
          pendingSpawns.push({ team, lane: laneIndices[i % laneIndices.length], at: i * MOB_SPAWN_STAGGER_MS })
        }
      }
    }
    pendingSpawns = pendingSpawns.filter((spawn) => {
      spawn.at -= dtMs
      if (spawn.at > 0) return true
      spawnMob(spawn.team, spawn.lane)
      return false
    })
  }

  // Mirrors World.js's _separateMobs exactly — see that file for why.
  function separateMobs() {
    const minDist = MOB_SEPARATION_RADIUS * 2
    for (let i = 0; i < mobs.length; i++) {
      const a = mobs[i]
      if (!a.alive) continue
      for (let j = i + 1; j < mobs.length; j++) {
        const b = mobs[j]
        if (!b.alive) continue
        const dx = b.position.x - a.position.x
        const dz = b.position.z - a.position.z
        const dist = Math.hypot(dx, dz)
        if (dist >= minDist) continue
        const nx = dist > 1e-6 ? dx / dist : 1
        const nz = dist > 1e-6 ? dz / dist : 0
        const push = (minDist - dist) / 2
        a.mesh.position.x -= nx * push
        a.mesh.position.z -= nz * push
        b.mesh.position.x += nx * push
        b.mesh.position.z += nz * push
      }
    }
  }

  function cleanupDeadMobs() {
    mobs = mobs.filter((mob) => mob.alive)
  }

  let matchOver = false
  let winner = null
  function checkWinCondition() {
    for (const team of TEAMS) {
      if (strongholds[team].hp <= 0) {
        matchOver = true
        winner = otherTeam(team)
      }
    }
  }

  let now = 0
  const dtMs = dt * 1000
  let ticks = 0
  const maxTicks = Math.ceil(maxDurationMs / dtMs)

  for (; ticks < maxTicks && !matchOver; ticks++) {
    for (const hero of heroes) {
      if (!hero.alive) {
        if (now >= hero.deadUntil) hero.respawn(now)
        continue
      }
      runTree(hero.aiTree, hero, world, now, dt)
    }

    for (const mob of mobs) {
      runTree(mob.aiTree, mob, world, now, dt)
      mob.followTerrain()
    }
    separateMobs()

    for (const tower of towers) {
      runTree(tower.aiTree, tower, world, now, dt)
    }
    for (const stronghold of Object.values(strongholds)) {
      attackOnlyStep(stronghold, world, now)
    }

    world.projectiles.update(dt, now)
    cleanupDeadMobs()
    spawnWaves(dtMs)
    checkWinCondition()

    now += dtMs
  }

  return {
    winner,
    draw: !matchOver,
    durationMs: now,
    ticks,
    finalBaseHp: { [TEAM.ALLY]: strongholds[TEAM.ALLY].hp, [TEAM.ENEMY]: strongholds[TEAM.ENEMY].hp },
    towersStanding: {
      [TEAM.ALLY]: towers.filter((t) => t.team === TEAM.ALLY && t.alive).length,
      [TEAM.ENEMY]: towers.filter((t) => t.team === TEAM.ENEMY && t.alive).length,
    },
    kills: { [TEAM.ALLY]: kills[TEAM.ALLY], [TEAM.ENEMY]: kills[TEAM.ENEMY] },
    // Projectile shots fired/landed per shooter kind (projectiles.js).
    shots: { fired: { ...world.projectiles.stats.fired }, hit: { ...world.projectiles.stats.hit } },
    lost: { [TEAM.ALLY]: lost[TEAM.ALLY], [TEAM.ENEMY]: lost[TEAM.ENEMY] },
    // One entry per hero, in lineup order per team — kills landed (any
    // victim) and times died, plus which hero-list entry it ran.
    heroStats: heroes.map((h) => ({
      team: h.team,
      role: h.role,
      treeIndex: h.simTreeIndex,
      kills: h.simKills ?? 0,
      deaths: h.simDeaths ?? 0,
    })),
  }
}
