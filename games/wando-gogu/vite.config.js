import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import crypto from 'node:crypto'
import { simulateMatch } from './src/aiTrees/matchSim.js'
import { computeFitness } from './src/aiTrees/fitness.js'
import { validateTree } from './src/aiTrees/validate.js'
import { migrateTree } from './src/aiTrees/schema.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TREES_DIR = path.resolve(__dirname, 'src/aiTrees/trees')
const ASSIGNMENTS_PATH = path.resolve(__dirname, 'src/aiTrees/assignments.json')
const PROFILES_PATH = path.resolve(__dirname, 'src/aiTrees/profiles.json')
const TRAINING_LOGS_PATH = path.resolve(__dirname, 'src/aiTrees/trainingLogs.json')
const MODEL_ASSIGNMENTS_PATH = path.resolve(__dirname, 'src/modelAssignments.json')
const MODELS_DIR = path.resolve(__dirname, 'src/models')
// Special-attack design rounds (special-attacks.html): the proposed sets,
// and the user's verdict/notes per set kept in a separate file so the
// design content itself is never rewritten by reviewing it.
const SPECIAL_ATTACK_SETS_PATH = path.resolve(__dirname, 'design/special-attacks/sets.json')
const SPECIAL_ATTACK_REVIEWS_PATH = path.resolve(__dirname, 'design/special-attacks/reviews.json')
const MODEL_FAMILY_IDS = ['armor', 'sleek', 'drone']
const ID_PATTERN = /^[\w-]+$/ // guards against path traversal via the :id segment

// Lineup slots for the match simulator (src/aiTrees/matchSim.js) — the
// same unit types as assignments.json, one 'hero' slot for every hero
// (see entities/Hero.js). Mirrors scripts/evaluate-profile.js and
// scripts/simulate-match.js.
const SIM_SLOTS = ['mob', 'tower', 'hero']

function readJsonFile(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'))
}

function loadProfileById(profileId) {
  const profiles = readJsonFile(PROFILES_PATH, [])
  const profile = profiles.find((p) => p.id === profileId)
  if (!profile) throw new Error(`No such profile "${profileId}"`)
  return profile
}

function buildEvalAssignments(profile) {
  const defaults = JSON.parse(fs.readFileSync(ASSIGNMENTS_PATH, 'utf-8'))
  // Each assignments.json slot is an array of every enabled tree id (the
  // game picks one at random per unit — Simulation.pickTree); "the
  // default" for a single-tree baseline lineup is just the first one.
  const defaultTrees = Object.fromEntries(SIM_SLOTS.map((slot) => [slot, loadTreeRootById(defaults[slot]?.[0])]))
  return {
    ally: { ...defaultTrees, [profile.unitType]: loadTreeRootById(profile.treeId) },
    enemy: { ...defaultTrees },
  }
}

function average(values) {
  return values.reduce((sum, v) => sum + v, 0) / (values.length || 1)
}


function loadTreeRootById(id) {
  const filePath = path.join(TREES_DIR, `${id}.json`)
  if (!ID_PATTERN.test(id) || !fs.existsSync(filePath)) {
    throw new Error(`No such tree "${id}"`)
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')).root
}

// `overrides` is `{ ally: { mob?, tower?, hero? }, enemy: {...} }`, each
// present value a tree id or an array of them — same shape the CLI's
// --ally-<slot>/--enemy-<slot> flags build. An unset slot falls back to
// every tree assignments.json enables for it, applied to both teams.
function buildServerAssignments(overrides = {}) {
  const defaults = JSON.parse(fs.readFileSync(ASSIGNMENTS_PATH, 'utf-8'))
  const result = { ally: {}, enemy: {} }
  for (const team of ['ally', 'enemy']) {
    for (const slot of SIM_SLOTS) {
      const override = overrides?.[team]?.[slot]
      const ids = override ? [override].flat() : defaults[slot] ?? []
      result[team][slot] = ids.map(loadTreeRootById)
    }
  }
  return result
}

function emptySimTally() {
  return { byTower: 0, byHero: 0, byMob: 0, byBase: 0, byEnvironment: 0, total: 0 }
}

// Same aggregation shape as scripts/simulate-match.js's own `aggregate` —
// kept as its own small copy here rather than imported, since that script
// is written to run standalone from argv, not as a library.
function aggregateSimResults(results) {
  const summary = {
    matches: results.length,
    wins: { ally: 0, enemy: 0 },
    draws: 0,
    avgDurationMs: 0,
    kills: { ally: emptySimTally(), enemy: emptySimTally() },
    lost: {
      ally: { mobs: 0, towers: 0, heroes: 0, baseDestroyedCount: 0 },
      enemy: { mobs: 0, towers: 0, heroes: 0, baseDestroyedCount: 0 },
    },
  }
  for (const r of results) {
    if (r.draw) summary.draws++
    else summary.wins[r.winner]++
    summary.avgDurationMs += r.durationMs
    for (const team of ['ally', 'enemy']) {
      for (const key of Object.keys(summary.kills[team])) summary.kills[team][key] += r.kills[team][key]
      summary.lost[team].mobs += r.lost[team].mobs
      summary.lost[team].towers += r.lost[team].towers
      summary.lost[team].heroes += r.lost[team].heroes
      if (r.lost[team].baseDestroyed) summary.lost[team].baseDestroyedCount++
    }
  }
  summary.avgDurationMs /= results.length || 1
  return summary
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => (data += chunk))
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

// Dev-only API backing editor.html's "CMS-like" persistence — reads/writes
// the same JSON files the game itself statically imports (aiTrees/trees/*,
// aiTrees/assignments.json), so saving from the editor immediately affects
// both the live dev server and the committed source (git diff shows exactly
// what changed, same as any other source edit). Only registered via
// configureServer, so it never exists in the production build — editor.html
// is an authoring tool for this repo's maintainer, not something shipped to
// players.
function aiTreesApiPlugin() {
  return {
    name: 'ai-trees-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (
          !req.url.startsWith('/api/ai-trees') &&
          !req.url.startsWith('/api/ai-assignments') &&
          !req.url.startsWith('/api/ai-profiles') &&
          !req.url.startsWith('/api/ai-training-logs') &&
          !req.url.startsWith('/api/model-assignments') &&
          !req.url.startsWith('/api/model-families') &&
          !req.url.startsWith('/api/special-attacks') &&
          req.url !== '/api/simulate-match' &&
          req.url !== '/api/evaluate-profile'
        ) {
          return next()
        }
        try {
          // Runs a batch of full headless matches (src/aiTrees/matchSim.js)
          // in this dev-server process — the same engine the CLI
          // (scripts/simulate-match.js) and the Match Sim page (match-sim.html)
          // use, just reachable over HTTP so a match never depends on a
          // browser tab being open. Body: `{ ally?, enemy?, matches?,
          // maxDurationMs? }` — ally/enemy are `{ mob?, tower?, hero? }`, each
          // a tree id or array of ids (same slot names as the CLI's
          // --ally-<slot> flags); an unset slot falls back to every tree
          // assignments.json enables for it, for both teams.
          if (req.url === '/api/simulate-match' && req.method === 'POST') {
            const body = await readJsonBody(req)
            const matches = Math.max(1, Math.min(500, parseInt(body.matches, 10) || 1))
            const maxDurationMs = Number.isFinite(body.maxDurationMs) ? body.maxDurationMs : 15 * 60 * 1000
            const assignments = buildServerAssignments({ ally: body.ally, enemy: body.enemy })
            const results = []
            for (let i = 0; i < matches; i++) results.push(simulateMatch({ assignments, maxDurationMs }))
            return sendJson(res, 200, { summary: aggregateSimResults(results), results })
          }

          // AI tuning page (ai-tuning.html/aiTuningMain.js) — the profile
          // catalog (generated by scripts/build-profile-trees.js) and the
          // training log (appended to by this same evaluate endpoint and
          // by scripts/evaluate-profile.js directly).
          if (req.url === '/api/ai-profiles' && req.method === 'GET') {
            return sendJson(res, 200, readJsonFile(PROFILES_PATH, []))
          }

          if (req.url.startsWith('/api/ai-training-logs') && req.method === 'GET') {
            const logs = readJsonFile(TRAINING_LOGS_PATH, [])
            const profileId = new URL(req.url, 'http://localhost').searchParams.get('profileId')
            return sendJson(res, 200, profileId ? logs.filter((l) => l.profileId === profileId) : logs)
          }

          // Runs scripts/evaluate-profile.js's own logic over HTTP — same
          // engine, same "ally's unitType slot only, enemy stays default"
          // harness, same training-log shape, so a page can trigger a run
          // and refresh the same log the CLI appends to. Body: `{
          // profileId, matches?, maxDurationMs?, singleLane?, towerHp?,
          // baseHp? }`.
          if (req.url === '/api/evaluate-profile' && req.method === 'POST') {
            const body = await readJsonBody(req)
            const profile = loadProfileById(body.profileId)
            const matches = Math.max(1, Math.min(200, parseInt(body.matches, 10) || 10))
            const maxDurationMs = Number.isFinite(body.maxDurationMs) ? body.maxDurationMs : 5 * 60 * 1000
            const simOptions = { assignments: buildEvalAssignments(profile), maxDurationMs }
            if (body.singleLane) {
              simOptions.laneIndices = [1]
              simOptions.towersPerLane = 1
            }
            if (body.towerHp) simOptions.towerHp = body.towerHp
            if (body.baseHp) simOptions.baseHp = body.baseHp

            const results = []
            for (let i = 0; i < matches; i++) results.push(simulateMatch(simOptions))
            const towersTotal = (simOptions.laneIndices?.length ?? 3) * (simOptions.towersPerLane ?? 2)
            const fitness = computeFitness(profile.category, results, 'ally', towersTotal)
            const wins = results.filter((r) => r.winner === 'ally').length
            const losses = results.filter((r) => r.winner === 'enemy').length

            const entry = {
              id: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              profileId: profile.id,
              unitType: profile.unitType,
              category: profile.category,
              matches,
              config: {
                singleLane: !!body.singleLane,
                towerHp: body.towerHp ?? null,
                baseHp: body.baseHp ?? null,
                maxDurationMs,
              },
              fitness,
              summary: {
                wins,
                losses,
                draws: results.length - wins - losses,
                avgTowersStanding: average(results.map((r) => r.towersStanding.ally)),
                avgKills: average(results.map((r) => r.kills.ally.total)),
                avgTowersLost: average(results.map((r) => r.lost.ally.towers)),
              },
            }
            const logs = readJsonFile(TRAINING_LOGS_PATH, [])
            logs.push(entry)
            fs.writeFileSync(TRAINING_LOGS_PATH, JSON.stringify(logs, null, 2) + '\n')
            return sendJson(res, 200, entry)
          }

          if (req.url === '/api/ai-trees' && req.method === 'GET') {
            const files = fs.readdirSync(TREES_DIR).filter((f) => f.endsWith('.json'))
            const list = files.map((f) => {
              const data = JSON.parse(fs.readFileSync(path.join(TREES_DIR, f), 'utf-8'))
              // `unitType`, when a tree has one, is a manually-set display
              // tag (editor.html lets you classify a tree with no other
              // way to tell what it's for) — purely for grouping the tree
              // list, never load-bearing for which tree actually runs in
              // the game (see src/aiTrees/assignments.json for that).
              return { id: data.id, name: data.name, unitType: data.unitType ?? null }
            })
            return sendJson(res, 200, list)
          }

          const treeMatch = req.url.match(/^\/api\/ai-trees\/([^/?]+)/)
          if (treeMatch) {
            const id = decodeURIComponent(treeMatch[1])
            if (!ID_PATTERN.test(id)) return sendJson(res, 400, { error: 'invalid id' })
            const filePath = path.join(TREES_DIR, `${id}.json`)
            if (req.method === 'GET') {
              if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: 'not found' })
              return sendJson(res, 200, migrateTree(JSON.parse(fs.readFileSync(filePath, 'utf-8'))))
            }
            if (req.method === 'PUT') {
              // Upgrade whatever the editor sent (it may predate a schema
              // change) and refuse a tree the game couldn't run (unknown
              // block, bad param) — see src/aiTrees/schema.js/validate.js.
              let tree
              try {
                tree = migrateTree(await readJsonBody(req))
              } catch (err) {
                return sendJson(res, 400, { error: 'invalid tree', errors: [err.message] })
              }
              const errors = validateTree(tree)
              if (errors.length) return sendJson(res, 400, { error: 'invalid tree', errors })
              fs.writeFileSync(filePath, JSON.stringify(tree, null, 2) + '\n')
              return sendJson(res, 200, { ok: true })
            }
            if (req.method === 'DELETE') {
              if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
              return sendJson(res, 200, { ok: true })
            }
          }

          if (req.url === '/api/ai-assignments') {
            if (req.method === 'GET') {
              return sendJson(res, 200, JSON.parse(fs.readFileSync(ASSIGNMENTS_PATH, 'utf-8')))
            }
            if (req.method === 'PUT') {
              const body = await readJsonBody(req)
              fs.writeFileSync(ASSIGNMENTS_PATH, JSON.stringify(body, null, 2) + '\n')
              return sendJson(res, 200, { ok: true })
            }
          }

          // Which model family (src/models/*) is effective for each unit
          // type that actually uses one (mob/tower/base/fighter — see
          // visuals.js's familyFor) — the visual equivalent of
          // /api/ai-assignments above, same read/write shape, just for
          // appearance instead of behavior.
          if (req.url === '/api/model-assignments') {
            if (req.method === 'GET') {
              return sendJson(res, 200, JSON.parse(fs.readFileSync(MODEL_ASSIGNMENTS_PATH, 'utf-8')))
            }
            if (req.method === 'PUT') {
              const body = await readJsonBody(req)
              fs.writeFileSync(MODEL_ASSIGNMENTS_PATH, JSON.stringify(body, null, 2) + '\n')
              return sendJson(res, 200, { ok: true })
            }
          }

          // Special-attack design review (special-attacks.html). GET returns
          // every set plus the saved reviews; PUT .../reviews/<setId> saves
          // one set's `{ verdict, notes }` (verdict: like | maybe | pass |
          // null to clear).
          if (req.url === '/api/special-attacks' && req.method === 'GET') {
            const data = readJsonFile(SPECIAL_ATTACK_SETS_PATH, { sets: [], rounds: [] })
            return sendJson(res, 200, { ...data, reviews: readJsonFile(SPECIAL_ATTACK_REVIEWS_PATH, {}) })
          }
          if (req.url.startsWith('/api/special-attacks/reviews/') && req.method === 'PUT') {
            const setId = decodeURIComponent(req.url.slice('/api/special-attacks/reviews/'.length))
            if (!ID_PATTERN.test(setId)) return sendJson(res, 400, { error: 'Bad set id' })
            const body = await readJsonBody(req)
            const reviews = readJsonFile(SPECIAL_ATTACK_REVIEWS_PATH, {})
            const verdict = ['like', 'maybe', 'pass'].includes(body.verdict) ? body.verdict : null
            const notes = typeof body.notes === 'string' ? body.notes.slice(0, 4000) : ''
            if (!verdict && !notes) delete reviews[setId]
            else reviews[setId] = { verdict, notes, updatedAt: new Date().toISOString() }
            fs.writeFileSync(SPECIAL_ATTACK_REVIEWS_PATH, JSON.stringify(reviews, null, 2) + '\n')
            return sendJson(res, 200, reviews[setId] ?? {})
          }

          // Every available model family's own metadata (src/models/*.js's
          // own id/name/blurb exports) — read by dynamic import rather than
          // hand-duplicated here, so it can never drift from the source.
          if (req.url === '/api/model-families' && req.method === 'GET') {
            const families = await Promise.all(
              MODEL_FAMILY_IDS.map(async (id) => {
                const mod = await import(pathToFileURL(path.join(MODELS_DIR, `${id}.js`)).href)
                return { id: mod.id, name: mod.name, blurb: mod.blurb }
              })
            )
            return sendJson(res, 200, families)
          }

          return next()
        } catch (err) {
          return sendJson(res, 500, { error: String(err) })
        }
      })
    },
  }
}

export default defineConfig({
  base: '/games/wando-gogu/',
  plugins: [aiTreesApiPlugin()],
  // Without this, writing a tree/assignments file from the API above makes
  // Vite's own watcher see a changed module (these are statically imported
  // by aiTrees/registry.js) and issue a full-reload to every connected
  // client — including editor.html's own tab, wiping its in-memory state
  // right after every save. The game picking up a saved change still just
  // needs a manual refresh, same as any other source edit.
  server: {
    // Listen on every interface (not just localhost) so the dev server is
    // reachable from other devices on the network.
    host: '0.0.0.0',
    watch: {
      ignored: [
        '**/src/aiTrees/trees/**',
        '**/src/aiTrees/assignments.json',
        '**/src/aiTrees/profiles.json',
        '**/src/aiTrees/trainingLogs.json',
        '**/src/modelAssignments.json',
        '**/design/**',
      ],
    },
  },
})
