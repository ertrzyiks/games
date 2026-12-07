// Match Sim page (match-sim.html) — dev-only full-page front end for
// src/aiTrees/matchSim.js. Pick one or more AI trees per unit type per
// side, run a batch of headless matches across a pool of Web Workers
// (matchSim.worker.js), and read the results as tiles and charts that
// update live while the batch runs. Talks to the same dev-server API as
// editor.html (vite.config.js): /api/ai-trees, /api/ai-assignments,
// /api/ai-profiles. Same engine as scripts/simulate-match.js.
import { TEAM, LANE_X } from './src/config.js'

const TEAMS = [TEAM.ALLY, TEAM.ENEMY]
const TEAM_LABEL = { [TEAM.ALLY]: 'Ally', [TEAM.ENEMY]: 'Enemy' }
const TEAM_COLOR = { [TEAM.ALLY]: 'var(--ally)', [TEAM.ENEMY]: 'var(--enemy)' }

// The lineup slots — the same unit types as assignments.json (one hero
// category, see entities/Hero.js). Bases have no tree.
const SLOTS = [
  {
    key: 'hero',
    label: 'Hero',
    icon: '🚀',
    hint: 'Each side has 3 heroes: Vanguard, Marksman, Sentinel. They take the ticked trees in order (numbers on the right), going round again if there are fewer than 3.',
  },
  { key: 'mob', label: 'Mob', icon: '👾', hint: 'Each mob picks one of the ticked trees at random when it spawns.' },
  { key: 'tower', label: 'Tower', icon: '🗼', hint: 'Each tower picks one of the ticked trees at random.' },
]

// matchSim.js's lineup size (Vanguard, Marksman, Sentinel) — ticked hero
// trees past this many never get a hero.
const HEROES_PER_SIDE = 3

const ROLE_LABEL = (role) => role.charAt(0).toUpperCase() + role.slice(1)

const $ = (id) => document.getElementById(id)
const slotCards = $('slot-cards')
const runBtn = $('run-btn')
const stopBtn = $('stop-btn')
const statusEl = $('status')
const progressFill = $('progress-fill')
const resultsEl = $('results')
const tooltip = $('tooltip')

let treeList = [] // [{ id, name, unitType }]
// slot -> team -> ordered array of ticked tree ids (tick order = hero order)
const selection = {}

// --- Form ------------------------------------------------------------

// Which unit type a tree is for: its own unitType tag, then its
// profiles.json entry, then this repo's id-prefix convention. A tree
// that matches none is offered under every unit type.
function guessUnitType(tree, profileTypes) {
  if (tree.unitType) return tree.unitType
  if (profileTypes[tree.id]) return profileTypes[tree.id]
  const id = tree.id
  if (id.startsWith('mob')) return 'mob'
  if (id.startsWith('tower')) return 'tower'
  if (id.startsWith('ace') || id.startsWith('bot-hero') || id.startsWith('hero')) return 'hero'
  return null
}

async function buildForm() {
  const [trees, assignments, profiles] = await Promise.all([
    fetch('/api/ai-trees').then((r) => r.json()),
    fetch('/api/ai-assignments').then((r) => r.json()),
    fetch('/api/ai-profiles')
      .then((r) => r.json())
      .catch(() => []),
  ])
  treeList = trees
  const profileTypes = Object.fromEntries(profiles.map((p) => [p.treeId, p.unitType]))

  slotCards.innerHTML = ''
  for (const slot of SLOTS) {
    const options = trees.filter((t) => {
      const type = guessUnitType(t, profileTypes)
      return type === slot.key || type === null
    })
    selection[slot.key] = {}
    for (const team of TEAMS) {
      selection[slot.key][team] = (assignments[slot.key] ?? []).filter((id) => options.some((t) => t.id === id))
    }

    const card = document.createElement('div')
    card.className = 'card'
    card.innerHTML = `<h2>${slot.icon} ${slot.label}</h2><div class="hint">${slot.hint}</div>`
    const grid = document.createElement('div')
    grid.className = 'slot-grid'
    for (const team of TEAMS) grid.appendChild(buildSideColumn(slot, team, options))
    card.appendChild(grid)
    slotCards.appendChild(card)
  }
}

function buildSideColumn(slot, team, options) {
  const col = document.createElement('div')
  col.className = 'side-col'
  col.innerHTML = `<h3><span class="swatch" style="background:${TEAM_COLOR[team]}"></span>${TEAM_LABEL[team]}</h3>`
  const list = document.createElement('div')
  list.className = 'tree-list'
  col.appendChild(list)

  const render = () => {
    const picked = selection[slot.key][team]
    list.innerHTML = ''
    for (const tree of options) {
      const row = document.createElement('label')
      const index = picked.indexOf(tree.id)
      row.className = 'tree-option' + (index >= 0 ? ' checked' : '')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = index >= 0
      box.addEventListener('change', () => {
        const ids = selection[slot.key][team]
        if (box.checked) ids.push(tree.id)
        else ids.splice(ids.indexOf(tree.id), 1)
        render()
      })
      const name = document.createElement('span')
      name.textContent = tree.name || tree.id
      name.title = tree.id
      row.append(box, name)
      if (slot.key === 'hero' && index >= 0 && picked.length > 1) {
        const order = document.createElement('span')
        order.className = 'order'
        order.textContent = index < HEROES_PER_SIDE ? `#${index + 1}` : `#${index + 1} · unused`
        row.appendChild(order)
      }
      list.appendChild(row)
    }
    if (!options.length) list.innerHTML = '<div class="hint">No trees for this unit type yet.</div>'
  }
  col.rerender = render
  render()

  const actions = document.createElement('div')
  actions.className = 'slot-actions'
  const other = team === TEAM.ALLY ? TEAM.ENEMY : TEAM.ALLY
  const copyBtn = document.createElement('button')
  copyBtn.className = 'small'
  copyBtn.textContent = `Copy to ${TEAM_LABEL[other]}`
  copyBtn.addEventListener('click', () => {
    selection[slot.key][other] = [...selection[slot.key][team]]
    col.parentElement.querySelectorAll('.side-col').forEach((c) => c.rerender())
  })
  const clearBtn = document.createElement('button')
  clearBtn.className = 'small'
  clearBtn.textContent = 'Clear'
  clearBtn.addEventListener('click', () => {
    selection[slot.key][team] = []
    render()
  })
  actions.append(copyBtn, clearBtn)
  col.appendChild(actions)
  return col
}

// --- Running ---------------------------------------------------------

const treeRootCache = new Map()
async function fetchTreeRoot(id) {
  if (!treeRootCache.has(id)) {
    const data = await fetch(`/api/ai-trees/${id}`).then((r) => r.json())
    treeRootCache.set(id, data.root)
  }
  return treeRootCache.get(id)
}

function splitMatchCounts(total, poolSize) {
  const counts = Array(poolSize).fill(Math.floor(total / poolSize))
  for (let i = 0; i < total % poolSize; i++) counts[i]++
  return counts.filter((n) => n > 0)
}

let workers = []
let run = null // the batch currently shown: { total, results, heroTreeIds, ... }

function setRunning(running) {
  runBtn.style.display = running ? 'none' : ''
  stopBtn.style.display = running ? '' : 'none'
  runBtn.disabled = running
}

function stopWorkers() {
  for (const worker of workers) worker.terminate()
  workers = []
  setRunning(false)
}

function readPositiveInt(id) {
  const n = parseInt($(id).value, 10)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

async function runBatch() {
  treeRootCache.clear()
  const assignments = { [TEAM.ALLY]: {}, [TEAM.ENEMY]: {} }
  for (const slot of SLOTS) {
    for (const team of TEAMS) {
      assignments[team][slot.key] = await Promise.all(selection[slot.key][team].map(fetchTreeRoot))
    }
  }

  const total = Math.max(1, Math.min(500, readPositiveInt('matches') ?? 1))
  const maxDurationMs = Math.max(10, readPositiveInt('max-duration') ?? 180) * 1000
  const options = {}
  if ($('single-lane').checked) {
    options.laneIndices = [LANE_X.indexOf(0) >= 0 ? LANE_X.indexOf(0) : 1]
    options.towersPerLane = 1
  }
  const towerHp = readPositiveInt('tower-hp')
  const baseHp = readPositiveInt('base-hp')
  if (towerHp) options.towerHp = towerHp
  if (baseHp) options.baseHp = baseHp

  run = {
    total,
    results: [],
    heroTreeIds: Object.fromEntries(TEAMS.map((t) => [t, [...selection.hero[t]]])),
  }
  const poolSize = Math.max(1, Math.min(total, navigator.hardwareConcurrency || 4))
  const counts = splitMatchCounts(total, poolSize)

  setRunning(true)
  statusEl.textContent = `Running… 0/${total} (${counts.length} workers)`
  progressFill.style.width = '0%'
  renderResults()

  let finished = 0
  workers = counts.map((count) => {
    const worker = new Worker(new URL('./src/aiTrees/matchSim.worker.js', import.meta.url), { type: 'module' })
    worker.onerror = (err) => {
      statusEl.textContent = `Error: ${err.message}`
      stopWorkers()
    }
    worker.onmessage = ({ data }) => {
      if (data.type === 'result') {
        run.results.push(data.result)
        statusEl.textContent = `Running… ${run.results.length}/${total} (${counts.length} workers)`
        progressFill.style.width = `${(run.results.length / total) * 100}%`
        scheduleRender()
      } else if (data.type === 'done' && ++finished === counts.length) {
        statusEl.textContent = `Done: ${run.results.length} match(es).`
        progressFill.style.width = '100%'
        stopWorkers()
        renderResults()
      }
    }
    worker.postMessage({ assignments, maxDurationMs, matches: count, options })
    return worker
  })
}

// --- Aggregation -----------------------------------------------------

function aggregate(results) {
  const n = results.length
  const sum = (f) => results.reduce((s, r) => s + f(r), 0)
  const perTeam = (f) => Object.fromEntries(TEAMS.map((t) => [t, f(t)]))
  const wins = perTeam((t) => results.filter((r) => !r.draw && r.winner === t).length)
  const draws = results.filter((r) => r.draw).length

  const killKeys = [
    ['byHero', 'Heroes'],
    ['byMob', 'Mobs'],
    ['byTower', 'Towers'],
    ['byBase', 'Base'],
    ['byEnvironment', 'Environment'],
  ]
  const kills = killKeys
    .map(([key, label]) => ({ label, values: perTeam((t) => sum((r) => r.kills[t][key]) / n), totals: perTeam((t) => sum((r) => r.kills[t][key])) }))
    .filter((row) => row.label !== 'Environment' || hasAny(row))

  const lossKeys = [
    ['mobs', 'Mobs lost'],
    ['heroes', 'Hero deaths'],
    ['towers', 'Towers lost'],
  ]
  const losses = lossKeys.map(([key, label]) => ({ label, values: perTeam((t) => sum((r) => r.lost[t][key]) / n), totals: perTeam((t) => sum((r) => r.lost[t][key])) }))

  // Per hero: lineup position is stable per team across matches, so
  // average by (team, index-within-team).
  const heroes = []
  for (const team of TEAMS) {
    const lineups = results.map((r) => (r.heroStats ?? []).filter((h) => h.team === team))
    const size = Math.max(0, ...lineups.map((l) => l.length))
    for (let i = 0; i < size; i++) {
      const first = lineups.find((l) => l[i])?.[i]
      if (!first) continue
      const treeId = first.treeIndex == null ? null : run.heroTreeIds[team][first.treeIndex]
      const tree = treeList.find((t) => t.id === treeId)
      heroes.push({
        team,
        role: ROLE_LABEL(first.role),
        tree: tree ? tree.name || tree.id : 'no tree',
        kills: lineups.reduce((s, l) => s + (l[i]?.kills ?? 0), 0) / n,
        deaths: lineups.reduce((s, l) => s + (l[i]?.deaths ?? 0), 0) / n,
      })
    }
  }

  return {
    n,
    wins,
    draws,
    avgDurationS: sum((r) => r.durationMs) / n / 1000,
    towersStanding: perTeam((t) => sum((r) => r.towersStanding[t]) / n),
    kills,
    losses,
    heroes,
  }
}

function hasAny(row) {
  return TEAMS.some((t) => row.totals[t] > 0)
}

// --- Rendering -------------------------------------------------------

let renderQueued = false
function scheduleRender() {
  if (renderQueued) return
  renderQueued = true
  requestAnimationFrame(() => {
    renderQueued = false
    renderResults()
  })
}

const fmt = (v, digits = 1) => (Number.isInteger(v) ? String(v) : v.toFixed(digits))
const pct = (part, n) => (n ? Math.round((part / n) * 100) : 0)

function el(html) {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  return t.content.firstChild
}

function legend(items) {
  return `<div class="legend">${items.map(([label, color]) => `<span><span class="swatch" style="background:${color}"></span>${label}</span>`).join('')}</div>`
}

const TEAM_LEGEND = legend(TEAMS.map((t) => [TEAM_LABEL[t], TEAM_COLOR[t]]))

// Grouped horizontal bars: one row per category, one bar per team, all on
// one shared scale starting at zero. `tip(row, team)` builds the tooltip.
function groupedBars(rows, { tip, max } = {}) {
  const top = max ?? Math.max(1e-9, ...rows.flatMap((r) => (r.teams ?? TEAMS).map((t) => r.values[t] ?? 0)))
  const chart = el('<div class="bar-chart"></div>')
  for (const row of rows) {
    chart.appendChild(el(`<div class="row-label">${row.label}${row.meta ? `<span class="meta">${row.meta}</span>` : ''}</div>`))
    const group = el('<div class="bar-group"></div>')
    for (const team of row.teams ?? TEAMS) {
      const v = row.values[team]
      const line = el(
        `<div class="bar-line"><div class="bar" style="width:${(v / top) * 85}%;background:${TEAM_COLOR[team]}"></div><span class="bar-value">${fmt(v)}</span></div>`
      )
      attachTip(line, () => tip(row, team))
      group.appendChild(line)
    }
    chart.appendChild(group)
  }
  return chart
}

function dataTable(headers, rows) {
  return `<details><summary>Show as table</summary><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></details>`
}

function attachTip(target, build) {
  target.addEventListener('mousemove', (e) => {
    tooltip.innerHTML = build()
    tooltip.style.display = 'block'
    const x = Math.min(e.clientX + 14, window.innerWidth - tooltip.offsetWidth - 8)
    tooltip.style.left = `${x}px`
    tooltip.style.top = `${e.clientY + 14}px`
  })
  target.addEventListener('mouseleave', () => {
    tooltip.style.display = 'none'
  })
}

function tipLine(team, text) {
  return `<span class="swatch" style="background:${TEAM_COLOR[team]}"></span> <b>${TEAM_LABEL[team]}</b><br>${text}`
}

function renderResults() {
  resultsEl.innerHTML = ''
  if (!run || !run.results.length) {
    resultsEl.appendChild(
      el(
        `<div class="card" id="empty-state">${
          run ? 'Waiting for the first match to finish…' : 'Pick trees for each side and press <b>Run matches</b>. Results and charts appear here and update live while matches run.'
        }</div>`
      )
    )
    return
  }
  const a = aggregate(run.results)

  // Outcome tiles + win split.
  const outcome = el('<div class="card"></div>')
  outcome.innerHTML = `<h2>Outcome</h2><div class="hint">${a.n} of ${run.total} match(es) finished. A draw means the time cap was hit.</div>
    <div class="tiles">
      <div class="tile"><div class="label"><span class="swatch" style="background:var(--ally)"></span>Ally wins</div><div class="value">${pct(a.wins[TEAM.ALLY], a.n)}%</div><div class="detail">${a.wins[TEAM.ALLY]} match(es)</div></div>
      <div class="tile"><div class="label"><span class="swatch" style="background:var(--enemy)"></span>Enemy wins</div><div class="value">${pct(a.wins[TEAM.ENEMY], a.n)}%</div><div class="detail">${a.wins[TEAM.ENEMY]} match(es)</div></div>
      <div class="tile"><div class="label"><span class="swatch" style="background:var(--draw)"></span>Draws</div><div class="value">${pct(a.draws, a.n)}%</div><div class="detail">${a.draws} match(es)</div></div>
      <div class="tile"><div class="label">Avg length</div><div class="value">${fmt(a.avgDurationS, 0)}s</div><div class="detail">towers left: ${fmt(a.towersStanding[TEAM.ALLY])} vs ${fmt(a.towersStanding[TEAM.ENEMY])}</div></div>
    </div>`
  const split = el('<div class="split-bar"></div>')
  for (const [label, count, color] of [
    ['Ally wins', a.wins[TEAM.ALLY], 'var(--ally)'],
    ['Draws', a.draws, 'var(--draw)'],
    ['Enemy wins', a.wins[TEAM.ENEMY], 'var(--enemy)'],
  ]) {
    if (!count) continue
    const seg = el(`<div style="flex:${count};background:${color}"></div>`)
    attachTip(seg, () => `<b>${label}</b><br>${count} of ${a.n} (${pct(count, a.n)}%)`)
    split.appendChild(seg)
  }
  outcome.appendChild(split)
  resultsEl.appendChild(outcome)

  // Kills by unit type.
  const killsCard = el('<div class="card"><h2>Kills by unit type</h2><div class="hint">Average enemies killed per match, by the kind of unit that landed the kill.</div></div>')
  killsCard.insertAdjacentHTML('beforeend', TEAM_LEGEND)
  killsCard.appendChild(
    groupedBars(a.kills, {
      tip: (row, team) => tipLine(team, `${row.label}: ${fmt(row.values[team])} kills per match<br>${row.totals[team]} in total`),
    })
  )
  killsCard.insertAdjacentHTML(
    'beforeend',
    dataTable(['Killed by', 'Ally / match', 'Enemy / match', 'Ally total', 'Enemy total'], a.kills.map((r) => [r.label, fmt(r.values[TEAM.ALLY]), fmt(r.values[TEAM.ENEMY]), r.totals[TEAM.ALLY], r.totals[TEAM.ENEMY]]))
  )
  resultsEl.appendChild(killsCard)

  // Kills per hero.
  if (a.heroes.length) {
    const heroCard = el('<div class="card"><h2>Kills per hero</h2><div class="hint">Average kills per match for each hero, with the AI tree it ran.</div></div>')
    heroCard.insertAdjacentHTML('beforeend', TEAM_LEGEND)
    const rows = a.heroes.map((h) => ({ label: `${TEAM_LABEL[h.team]} ${h.role}`, meta: h.tree, values: { [h.team]: h.kills }, teams: [h.team], hero: h }))
    heroCard.appendChild(
      groupedBars(rows, {
        tip: (row, team) => tipLine(team, `${row.hero.role} · ${row.hero.tree}<br>${fmt(row.hero.kills)} kills, ${fmt(row.hero.deaths)} deaths per match`),
      })
    )
    heroCard.insertAdjacentHTML(
      'beforeend',
      dataTable(['Hero', 'Tree', 'Kills / match', 'Deaths / match'], a.heroes.map((h) => [`${TEAM_LABEL[h.team]} ${h.role}`, h.tree, fmt(h.kills), fmt(h.deaths)]))
    )
    resultsEl.appendChild(heroCard)
  }

  // Losses — small multiples, each on its own scale (mobs run in the
  // hundreds, towers in single digits).
  const lossCard = el('<div class="card"><h2>Losses per match</h2><div class="hint">Average per match. Each chart has its own scale.</div></div>')
  lossCard.insertAdjacentHTML('beforeend', TEAM_LEGEND)
  const multiples = el('<div class="multiples"></div>')
  for (const row of a.losses) {
    const box = el(`<div><h3>${row.label}</h3></div>`)
    box.appendChild(groupedBars([{ ...row, label: '' }], { tip: (r, team) => tipLine(team, `${row.label}: ${fmt(row.values[team])} per match<br>${row.totals[team]} in total`) }))
    multiples.appendChild(box)
  }
  lossCard.appendChild(multiples)
  lossCard.insertAdjacentHTML(
    'beforeend',
    dataTable(['', 'Ally / match', 'Enemy / match'], a.losses.map((r) => [r.label, fmt(r.values[TEAM.ALLY]), fmt(r.values[TEAM.ENEMY])]))
  )
  resultsEl.appendChild(lossCard)

  // Match log.
  const logCard = el('<div class="card"><h2>Matches</h2></div>')
  const logRows = run.results
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${r.draw ? 'Draw' : TEAM_LABEL[r.winner]}</td><td>${fmt(r.durationMs / 1000, 0)}s</td><td>${r.towersStanding[TEAM.ALLY]} / ${r.towersStanding[TEAM.ENEMY]}</td><td>${r.kills[TEAM.ALLY].total} / ${r.kills[TEAM.ENEMY].total}</td><td>${r.lost[TEAM.ALLY].heroes} / ${r.lost[TEAM.ENEMY].heroes}</td></tr>`
    )
    .join('')
  logCard.insertAdjacentHTML(
    'beforeend',
    `<div class="table-scroll"><table><thead><tr><th>#</th><th>Result</th><th>Length</th><th>Towers left (A / E)</th><th>Kills (A / E)</th><th>Hero deaths (A / E)</th></tr></thead><tbody>${logRows}</tbody></table></div>`
  )
  resultsEl.appendChild(logCard)
}

// --- Wiring ----------------------------------------------------------

runBtn.addEventListener('click', () => {
  runBatch().catch((err) => {
    statusEl.textContent = `Error: ${err.message}`
    stopWorkers()
  })
})
stopBtn.addEventListener('click', () => {
  stopWorkers()
  statusEl.textContent = `Stopped: ${run?.results.length ?? 0} of ${run?.total ?? 0} match(es) finished.`
  renderResults()
})

buildForm().catch((err) => {
  slotCards.innerHTML = `<div class="card">Couldn't load trees (${err.message}). This page needs the dev server: <code>npm run dev</code>.</div>`
})
