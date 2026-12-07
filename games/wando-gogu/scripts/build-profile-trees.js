#!/usr/bin/env node
// Generates the AI tuning system's profile trees + catalog
// (src/aiTrees/profiles.json) from the declarative definitions below. Run
// after editing a profile's design here, or to add a new one:
//
//   node scripts/build-profile-trees.js
//
// This is the "easy to iterate on" seam for the profile system (see
// ai-tuning.html/aiTuningMain.js, scripts/evaluate-profile.js, and
// src/aiTrees/fitness.js): add/change a PROFILES entry below, re-run, then
// evaluate it — no hand-written tree JSON required. Re-running always
// overwrites every generated tree + the whole catalog, so hand-editing a
// generated tree via editor.html will be lost on the next run; treat
// editor.html edits to these specific trees as temporary experiments, or
// give them a new id here instead.
//
// Three profiles per movable unit type (mob/hero — towers never move, so
// there's nothing to tune there; see entities/Hero.js's header comment for
// why there's one "hero" type — any hero can be assigned any tree): 'defensive' (stay
// near home, peel back to defend a tower under attack, farm what's
// close), 'offensive' (hunt and kill anything, preferring heroes and
// weak/kill-steal targets), 'objective' (beeline for the enemy's
// structures — the only one of the three that can actually win a match on
// its own). See src/aiTrees/fitness.js for how each category's success is
// scored from a match result — towers survived / kills / win rate
// respectively.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TREE_SCHEMA_VERSION } from '../src/aiTrees/schema.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const TREES_DIR = path.join(ROOT, 'src/aiTrees/trees')
const PROFILES_PATH = path.join(ROOT, 'src/aiTrees/profiles.json')

// --- tiny tree-building helpers (mirror the JSON shape interpreter.js/
// blockLibrary.js expect — see src/aiTrees/trees/*.json for the by-hand
// equivalent) -------------------------------------------------------------

function action(id, block, params = {}) {
  return { id, type: 'action', params, block }
}
function condition(id, block, params = {}, children) {
  const node = { id, type: 'condition', params, block }
  if (children) node.children = children
  return node
}
function composite(id, type, children) {
  return { id, type, params: {}, children }
}
// sequence[move(filter), has-target] -- real pass/fail priority-chaining.
// A bare `move` action always returns SUCCESS (it falls back to advancing
// toward the objective when its own filter finds nothing), so a selector
// of plain Move branches would always stop at the first one regardless of
// whether it actually matched anything. Wrapping it with has-target (which
// reads unit.currentTarget -- the same field Move just set, to null when
// its filter found nothing) turns "found nothing" into a real FAILURE, so
// the outer selector correctly falls through to the next priority branch.
function priorityMove(prefix, moveParams) {
  return composite(`${prefix}-seq`, 'sequence', [
    action(`${prefix}-move`, 'move', moveParams),
    condition(`${prefix}-ht`, 'has-target'),
  ])
}

const MOVE_DEFAULTS = { radiusMode: 'custom', unitType: 'any', attackingKind: 'any', hpBelowPct: '100', orbit: 'true', orbitDistanceFrac: 0.6, steerGain: 2.5 }
const move = (overrides) => ({ ...MOVE_DEFAULTS, ...overrides })
const ATTACK_DEFAULTS = { radiusMode: 'withinAttackRange', unitType: 'any', attackingKind: 'any', hpBelowPct: '100' }
const attack = (overrides) => ({ ...ATTACK_DEFAULTS, ...overrides })

// --- shared priority-selector shapes, parameterized by unit type ---------
// A hero gets fly-forward + flee/rocket/turbo/role-ability wiring a ground
// mob doesn't have (see buildHeroTree) — every hero tree gets the full
// kit, since every hero is the same kind of unit;
// `attackSelector`/`moveFallback` are shared with mobs.

function attackSelector(order) {
  return composite('sel-attack', 'selector', order.map((params, i) => action(`atk-${i}`, 'attack', attack(params))))
}

// Each returns the move-selector's CHILDREN (plain node array), not a
// wrapped composite -- buildMobTree/buildHeroTree below wrap them into
// their own 'sel-move' selector, and buildHeroTree needs to prepend a flee
// check ahead of them for heroes.
function defensiveMoveChildren() {
  return [
    priorityMove('defend', move({ radius: 80, attackingKind: 'tower' })), // peel back to whoever's hitting an own tower
    priorityMove('farm', move({ radius: 40, unitType: 'mob' })), // else clear what's actually nearby
    priorityMove('bonus', move({ radius: 40, unitType: 'hero' })), // else a nearby hero, opportunistically
    action('move-fallback', 'move', move({ radiusMode: 'unlimited' })),
  ]
}
function defensiveAttackOrder() {
  return [{ attackingKind: 'tower' }, { unitType: 'mob' }, {}]
}

function offensiveMoveChildren() {
  return [
    priorityMove('hunt', move({ radiusMode: 'unlimited', unitType: 'hero' })), // heroes are the biggest kill value
    priorityMove('farm', move({ radiusMode: 'unlimited', unitType: 'mob' })),
    action('move-fallback', 'move', move({ radiusMode: 'unlimited' })),
  ]
}
function offensiveAttackOrder() {
  return [{ hpBelowPct: '50' }, {}] // finish weak/kill-steal targets first -- maximizes raw kill count
}

function objectiveMoveChildren() {
  return [
    priorityMove('siege-tower', move({ radiusMode: 'unlimited', unitType: 'tower' })), // beeline for a structure --
    priorityMove('siege-base', move({ radiusMode: 'unlimited', unitType: 'base' })), // -- the only path to an actual win
    action('move-fallback', 'move', move({ radiusMode: 'unlimited' })),
  ]
}
function objectiveAttackOrder() {
  return [{}] // don't be picky -- fight whatever's blocking the path to the objective
}

const MOVE_CHILDREN = { defensive: defensiveMoveChildren, offensive: offensiveMoveChildren, objective: objectiveMoveChildren }
const ATTACK_ORDER = { defensive: defensiveAttackOrder, offensive: offensiveAttackOrder, objective: objectiveAttackOrder }

function buildMobTree(category) {
  // Mobs have no fly-forward/ability kit -- just move-decide then attack,
  // same shape as mob-default.json.
  return composite('ROOT', 'all', [
    composite('sel-move', 'selector', MOVE_CHILDREN[category]()),
    attackSelector(ATTACK_ORDER[category]()),
  ])
}

function buildHeroTree(category) {
  const moveChildren = MOVE_CHILDREN[category]()
  moveChildren.unshift(
    condition('flee-cond', 'distance-to-target-below', { distance: 6 }, [action('flee', 'flee-target', { distance: 20 })])
  )
  return composite('ROOT', 'all', [
    action('collision', 'collision-death', { radius: 2.2 }),
    composite('sel-move', 'selector', moveChildren),
    action('fly', 'fly-forward'),
    attackSelector(ATTACK_ORDER[category]()),
    action('ability', 'use-role-ability'),
    condition('rocket-cond', 'distance-to-target-below', { distance: 26 }, [action('rocket', 'fire-rocket', { cooldownMs: 6000 })]),
    action('turbo', 'activate-turbo', { cooldownMs: 7000 }),
  ])
}

const CATEGORY_LABEL = { defensive: 'Defensive', offensive: 'Offensive', objective: 'Objective' }
const CATEGORY_DESCRIPTION = {
  defensive: 'Stays home: peels back to defend an own tower under attack, farms whatever mobs are actually nearby, bonus-kills a hero only if one wanders close. Scored on how many own towers survive.',
  offensive: 'Hunts aggressively: chases heroes first (biggest kill value), then mobs, and always finishes off the weakest target in range. Scored on total kills.',
  objective: "Beelines for the enemy's towers then base, fighting only what's actually blocking the path. The only profile shaped to actually win a match. Scored on win rate.",
}

// unitType (this system's slot name) -> { treeIdPrefix (matches this repo's
// existing file-naming convention), build(category) }
const UNIT_TYPES = {
  mob: { treeIdPrefix: 'mob', label: 'Mob', build: (category) => buildMobTree(category) },
  hero: { treeIdPrefix: 'hero', label: 'Hero', build: (category) => buildHeroTree(category) },
}

const profiles = []
for (const [unitType, { treeIdPrefix, label, build }] of Object.entries(UNIT_TYPES)) {
  for (const category of ['defensive', 'offensive', 'objective']) {
    const treeId = `${treeIdPrefix}-${category}`
    const name = `${label} — ${CATEGORY_LABEL[category]}`
    const tree = { schemaVersion: TREE_SCHEMA_VERSION, id: treeId, name, root: build(category) }
    fs.writeFileSync(path.join(TREES_DIR, `${treeId}.json`), JSON.stringify(tree, null, 2) + '\n')
    profiles.push({
      id: treeId,
      unitType,
      category,
      treeId,
      name,
      description: CATEGORY_DESCRIPTION[category],
    })
  }
}

fs.writeFileSync(PROFILES_PATH, JSON.stringify(profiles, null, 2) + '\n')
console.log(`Wrote ${profiles.length} profile trees + ${path.relative(ROOT, PROFILES_PATH)}`)
