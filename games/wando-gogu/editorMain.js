// AI decision-tree editor (dev tool — see vite.config.js's aiTreesApiPlugin
// for the dev-server API this talks to, and .scratch/wando-gogu-arts/
// issues/09-ai-decision-trees.md for the overall design). A drag-and-drop
// node graph: nodes are positioned boxes, a node's top "in" port is dragged
// onto another node to make that the parent (appends to its children
// array). Composite node types (sequence/selector/all) can have any number
// of children, evaluated in array order — see src/aiTrees/interpreter.js.
import * as THREE from 'three'
import { BLOCK_CATALOG, STATUS } from './src/aiTrees/blockLibrary.js'
import { runTree } from './src/aiTrees/interpreter.js'
import { createProjectileSystem } from './src/projectiles.js'
import { getTreesForUnitType } from './src/aiTrees/registry.js'
import {
  TEAM,
  otherTeam,
  HERO_ROLES,
  HERO_STATS,
  HERO_ABILITY,
  MOB_STATS,
  TOWER_STATS,
  BASE_STATS,
  STEER_TURN_RATE,
  PITCH_LIMIT,
  TURBO_SPEED_MULTIPLIER,
  SHIELD_DAMAGE_REDUCTION,
  TOWER_PROTECTED_DAMAGE_REDUCTION,
} from './src/config.js'

const BLOCKS_BY_ID = Object.fromEntries(BLOCK_CATALOG.map((b) => [b.id, b]))

let nodes = new Map() // id -> { id, type, block, params, children: [id...], x, y }
let rootId = null
let currentTreeId = null
let currentTreeName = ''
let nextId = 1
// The node currently showing its editable form in #node-config-panel (see
// renderNode/renderNodeSidebar) — null when nothing's selected/the panel
// is closed.
let selectedNodeId = null

// Tidy-tree layout constants — depth -> x (so an edge only ever runs
// strictly left to right, deeper nodes further right) and a dedicated
// vertical band per subtree -> y (see tidyLayout, below). Declared here
// (rather than down by tidyLayout) so the fixed root's own position, right
// below, can line up with where depth 0 lands.
const LAYOUT_LEFT_MARGIN = 80
const LAYOUT_COLUMN_WIDTH = 230
const LAYOUT_TOP_MARGIN = 40
const LAYOUT_ROW_GAP = 24

// The tree's root is a single fixed node, not something picked via a
// "Set As Root" button — every tree has exactly one, always type "all" (run
// every child regardless of success/failure), permanently at this id and
// position so it can't be dragged, deleted, or reparented out from under
// the tree. To make a node part of the tree, connect it (or a chain leading
// to it) onto this node the same way you'd connect onto any other composite.
const ROOT_ID = 'ROOT'
const ROOT_X = LAYOUT_LEFT_MARGIN
const ROOT_Y = LAYOUT_TOP_MARGIN

// Guarantees `nodes` has the fixed root node and `rootId` points at it —
// called for a brand-new tree and as the landing spot for whatever a
// loaded tree's own top node turns out to be (see loadTreeFromJson).
function ensureRootNode() {
  if (!nodes.has(ROOT_ID)) {
    nodes.set(ROOT_ID, { id: ROOT_ID, type: 'all', block: null, params: {}, children: [], x: ROOT_X, y: ROOT_Y })
  }
  rootId = ROOT_ID
}

const canvas = document.getElementById('canvas')
const wiresSvg = document.getElementById('wires')
const statusEl = document.getElementById('status')
const unitTypesPage = document.getElementById('unit-types-page')
const unitTypesGrid = document.getElementById('unit-types-grid')
const uncategorizedSection = document.getElementById('uncategorized-section')
const uncategorizedList = document.getElementById('uncategorized-list')
const unitProfilePage = document.getElementById('unit-profile-page')
const unitProfileBackBtn = document.getElementById('unit-profile-back-btn')
const unitProfileHeader = document.getElementById('unit-profile-header')
const unitProfileAi = document.getElementById('unit-profile-ai')
const unitProfileModel = document.getElementById('unit-profile-model')
const editorPage = document.getElementById('editor-page')
const treeBackBtn = document.getElementById('tree-back-btn')
const currentTreeNameEl = document.getElementById('current-tree-name')
let treeListCache = []
// Which unit type's profile screen "← Back" (both the editor's and, once
// opened, a tune prompt's) should return to — set by showUnitProfilePage
// and by jumping straight into the editor from one of its slot sections.
let currentUnitTypeKey = null

// The 4 real unit types this game has (see entities/ — mobs, towers,
// heroes, bases). `aiSlots` is empty for base (attackOnlyStep, never a
// tree — see World.js) and has a single flat entry for hero —
// assignments.json's one 'hero' pool, shared by every hero regardless of
// aiTreeKey ('ace' roaming vs 'hero' lane-patrol is just a reward/spawn
// label now, see entities/Hero.js). `modelKey` is visuals.js's own key
// for src/modelAssignments.json (and gallery.html's UNIT_TYPES) —
// 'fighter' there is this screen's "Hero", same unit, different file's
// naming.
const UNIT_TYPE_DEFS = [
  {
    key: 'mob',
    label: 'Mob',
    icon: '👾',
    desc: 'Lane units — a wave of 12 per side every 8s.',
    aiSlots: [{ assignmentKey: 'mob', label: 'Mob', groupKeys: ['mob'] }],
    modelKey: 'mob',
  },
  {
    key: 'tower',
    label: 'Tower',
    icon: '🗼',
    desc: '2 per lane per side — the inner one takes reduced damage while the outer one still stands.',
    aiSlots: [{ assignmentKey: 'tower', label: 'Tower', groupKeys: ['tower'] }],
    modelKey: 'tower',
  },
  {
    key: 'hero',
    label: 'Hero',
    icon: '🚀',
    desc: 'The player is one of these; every other hero (either team) is just an AI-controlled one — see entities/Hero.js.',
    aiSlots: [{ assignmentKey: 'hero', label: 'Hero', groupKeys: ['hero'] }],
    modelKey: 'fighter',
  },
  {
    key: 'base',
    label: 'Base',
    icon: '🏰',
    desc: 'One per side. Always auto-attacks anything in range (World.js\'s attackOnlyStep) — no AI tree to assign.',
    aiSlots: [],
    modelKey: 'base',
  },
]
// treeId -> profile, for trees generated by scripts/build-profile-trees.js
// (src/aiTrees/profiles.json) — gives those cards an authoritative
// unitType plus a category pill; see loadProfilesCache below. Empty for a
// project that hasn't generated any profiles yet, which just means every
// card falls back to guessUnitType's id-prefix heuristic.
let profilesByTreeId = {}

const UNIT_TYPE_META = {
  mob: { icon: '👾', label: 'Mob' },
  tower: { icon: '🗼', label: 'Tower' },
  hero: { icon: '🚀', label: 'Hero' },
}
const UNKNOWN_UNIT_TYPE_META = { icon: '📄', label: 'Unknown' }

// Best-effort guess for a tree with no profiles.json entry (e.g. the
// hand-authored ace-default/mob-default/tower-default/bot-hero-default, or
// a tree someone created fresh in this editor) — matches this repo's own
// id-naming convention rather than inspecting the tree's actual nodes, so
// it's only ever a hint for the card, never load-bearing. A profile-
// generated tree (scripts/build-profile-trees.js) always has its own
// profiles.json entry already, so this never has to guess 'hero-*'.
function guessUnitType(id) {
  if (id.startsWith('mob')) return 'mob'
  if (id.startsWith('tower')) return 'tower'
  // ace-default/bot-hero-default are just hero trees with older names —
  // one hero category (see entities/Hero.js).
  if (id.startsWith('ace') || id.startsWith('bot-hero') || id.startsWith('hero')) return 'hero'
  return null
}

async function loadProfilesCache() {
  try {
    const profiles = await fetch('/api/ai-profiles').then((r) => r.json())
    profilesByTreeId = Object.fromEntries(profiles.map((p) => [p.treeId, p]))
  } catch {
    profilesByTreeId = {} // fine without it -- every card just falls back to guessUnitType
  }
}

// --- Three top-level pages --------------------------------------------------
// Unit Types (the landing screen and "← Back"'s ultimate target) -> a unit
// type's own profile page (reached by clicking its card; "← Back" from
// here, or from the editor, returns here) -> the actual tree editor
// (palette/canvas/toolbar/side panels), which only ever renders once a
// tree is actually open. loadTree/newTree are the only things that ever
// call showEditorPage; showUnitProfilePage/showUnitTypesPage cover the
// other two.

// profiles.json is authoritative when a tree has an entry there; next is
// the tree's own manually-set `unitType` tag (editor.html's classifier,
// below — persisted on the tree file itself via PUT /api/ai-trees/:id);
// last is the id-prefix guess. null (not even a guess) means "Unknown".
function resolveUnitType(t) {
  return profilesByTreeId[t.id]?.unitType ?? t.unitType ?? guessUnitType(t.id) ?? null
}

// A tree card for one of a unit type's AI slot sections: any number of a
// slot's cards can be enabled at once (World.js's _pickTree picks one at
// random per unit instance from whichever are enabled for its slot) —
// toggled right on the card, plus Edit (opens the tree editor) and Tune
// (opens the Claude-prompt panel) — see wireTreeCardActions below.
function renderSlotCard(t, isEnabled) {
  const profile = profilesByTreeId[t.id]
  const resolvedType = resolveUnitType(t) ?? 'unknown'
  const meta = UNIT_TYPE_META[resolvedType] ?? UNKNOWN_UNIT_TYPE_META
  const categoryPill = profile ? `<span class="category-pill category-${profile.category}">${profile.category}</span>` : ''
  return `<div class="tree-card${isEnabled ? ' enabled' : ''}" data-id="${t.id}">
    <div class="tree-card-icon">${meta.icon}</div>
    <div class="tree-card-name">${t.name}</div>
    <div class="tree-card-meta"><span class="tree-card-type">${meta.label}</span>${categoryPill}</div>
    <div class="tree-card-id">${t.id}</div>
    <div class="actions">
      <button class="toggle-enabled-btn${isEnabled ? ' on' : ''}" data-id="${t.id}">${isEnabled ? '✓ Enabled' : 'Disabled'}</button>
      <button class="edit-btn" data-id="${t.id}">Edit</button>
      <button class="tune-btn" data-id="${t.id}">Tune</button>
    </div>
  </div>`
}

// A card in the Unit Types page's "Uncategorized trees" section — no
// slot/effective concept applies (it isn't assigned anywhere yet), just
// the classifier (see classifyTree) plus a plain Edit.
function renderUnknownCard(t) {
  return `<div class="tree-card" data-id="${t.id}">
    <div class="tree-card-icon">${UNKNOWN_UNIT_TYPE_META.icon}</div>
    <div class="tree-card-name">${t.name}</div>
    <div class="tree-card-meta"><span class="tree-card-type">${UNKNOWN_UNIT_TYPE_META.label}</span></div>
    <div class="tree-card-id">${t.id}</div>
    <div class="tree-card-classify">Classify as
      <select data-id="${t.id}">
        <option value="">—</option>
        <option value="mob">Mob</option>
        <option value="tower">Tower</option>
        <option value="hero">Hero</option>
      </select>
    </div>
    <div class="actions"><button class="edit-btn" data-id="${t.id}">Edit</button></div>
  </div>`
}

// Tags `id`'s own tree file with `unitType` (fetch-then-PUT, so root/
// layout survive untouched) purely so it resolves to a real unit type from
// now on — never touches src/aiTrees/assignments.json, so it has zero
// effect on which tree actually runs in the game (see the Assignments
// panel for that).
async function classifyTree(id, unitType) {
  const data = await fetch(`/api/ai-trees/${id}`).then((r) => r.json())
  data.unitType = unitType
  await fetch(`/api/ai-trees/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const cached = treeListCache.find((t) => t.id === id)
  if (cached) cached.unitType = unitType
  renderUnitTypesGrid()
}

// Edit/Tune/Use-this/classify, shared by every grid this file renders
// (a unit type's slot sections, the uncategorized section) — called once
// right after setting `.innerHTML` on a container, since that destroys
// whatever listeners were on the elements it replaced.
function wireTreeCardActions(container, { onToggle } = {}) {
  container.querySelectorAll('.edit-btn[data-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      loadTree(btn.dataset.id)
    })
  })
  container.querySelectorAll('.tune-btn[data-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const tree = treeListCache.find((t) => t.id === btn.dataset.id)
      if (tree) openTunePrompt(tree)
    })
  })
  if (onToggle) {
    container.querySelectorAll('.toggle-enabled-btn[data-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        onToggle(btn.dataset.id)
      })
    })
  }
  container.querySelectorAll('.tree-card-classify select[data-id]').forEach((select) => {
    select.addEventListener('click', (e) => e.stopPropagation())
    select.addEventListener('change', () => {
      if (select.value) classifyTree(select.dataset.id, select.value)
    })
  })
}

// --- Unit Types page (the landing screen) ---------------------------------

async function renderUnitTypesGrid() {
  const [assignments, modelAssignments, families] = await Promise.all([
    fetch('/api/ai-assignments').then((r) => r.json()),
    fetch('/api/model-assignments').then((r) => r.json()),
    fetch('/api/model-families').then((r) => r.json()),
  ])
  const treeName = (id) => treeListCache.find((t) => t.id === id)?.name ?? id
  const familyName = (id) => families.find((f) => f.id === id)?.name ?? id
  // A slot can have more than one tree enabled (the game picks one at
  // random per unit — see World.js's _pickTree); list every enabled name.
  const enabledNames = (ids) => ((ids ?? []).length ? ids.map(treeName).join(', ') : '— nothing enabled')

  unitTypesGrid.innerHTML = UNIT_TYPE_DEFS.map((def) => {
    const aiRows = def.aiSlots.length
      ? def.aiSlots
          .map((slot) => `<div class="unit-type-card-row"><b>${slot.label}:</b> ${enabledNames(assignments[slot.assignmentKey])}</div>`)
          .join('')
      : `<div class="unit-type-card-row"><b>AI:</b> none — always attacks in range</div>`
    return `<div class="unit-type-card" data-key="${def.key}">
      <div class="unit-type-card-title"><span class="icon">${def.icon}</span><span>${def.label}</span></div>
      ${aiRows}
      <div class="unit-type-card-row"><b>Model:</b> ${familyName(modelAssignments[def.modelKey])}</div>
    </div>`
  }).join('')
  unitTypesGrid.querySelectorAll('.unit-type-card[data-key]').forEach((el) => {
    el.addEventListener('click', () => showUnitProfilePage(el.dataset.key))
  })

  const unknowns = treeListCache.filter((t) => !resolveUnitType(t))
  uncategorizedSection.style.display = unknowns.length ? '' : 'none'
  if (unknowns.length) {
    uncategorizedList.innerHTML = unknowns.map(renderUnknownCard).join('')
    wireTreeCardActions(uncategorizedList)
  }
}

function showUnitTypesPage() {
  currentUnitTypeKey = null
  editorPage.classList.remove('open')
  unitProfilePage.classList.remove('open')
  unitTypesPage.classList.remove('hidden')
  renderUnitTypesGrid()
}

// --- Unit profile page (one unit type's own screen) -----------------------

async function renderAiSlotSection(container, slot) {
  const assignments = await fetch('/api/ai-assignments').then((r) => r.json())
  const enabledIds = new Set(assignments[slot.assignmentKey] ?? [])
  const matches = treeListCache.filter((t) => slot.groupKeys.includes(resolveUnitType(t)))
  const grid = document.createElement('div')
  grid.className = 'grid'
  grid.innerHTML = matches.length
    ? matches.map((t) => renderSlotCard(t, enabledIds.has(t.id))).join('')
    : `<div class="tree-list-empty">No trees tagged for this slot yet — create one.</div>`

  const h2 = document.createElement('h2')
  h2.innerHTML = `<span>${slot.label}</span>`
  const newBtn = document.createElement('button')
  newBtn.textContent = '+ New Tree'
  newBtn.addEventListener('click', () => newTreeForSlot(slot))
  h2.appendChild(newBtn)

  // Any number of a slot's trees can be enabled at once — the live game
  // picks one at random per unit instance (World.js's _pickTree), not "the
  // effective one", so this spells that resolution out rather than
  // leaving a bare count to guess at.
  const hint = document.createElement('div')
  hint.className = 'ai-slot-hint'
  hint.textContent =
    enabledIds.size > 1
      ? `${enabledIds.size} enabled — each unit in this slot gets one at random.`
      : enabledIds.size === 1
        ? '1 enabled.'
        : 'Nothing enabled — this slot will stand idle in-game.'

  container.innerHTML = ''
  container.append(h2, hint, grid)
  wireTreeCardActions(grid, {
    onToggle: async (id) => {
      const list = assignments[slot.assignmentKey] ?? (assignments[slot.assignmentKey] = [])
      const idx = list.indexOf(id)
      if (idx === -1) list.push(id)
      else list.splice(idx, 1)
      await fetch('/api/ai-assignments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(assignments),
      })
      renderAiSlotSection(container, slot)
    },
  })
}

// Embeds gallery.html itself (scoped to this one unit type via its own
// embed=1&type=<key> mode — see galleryMain.js) rather than duplicating
// its live Three.js preview rendering here. "Use this" inside the frame
// writes straight to /api/model-assignments, same as everywhere else this
// screen reads/writes it, so nothing here needs to react to it.
function renderUnitProfileModel(def) {
  unitProfileModel.innerHTML = `
    <h2>Model</h2>
    <iframe class="model-gallery-frame" src="gallery.html?type=${def.modelKey}&embed=1" title="${def.label} models"></iframe>
  `
}

function showUnitProfilePage(key) {
  const def = UNIT_TYPE_DEFS.find((d) => d.key === key)
  if (!def) return
  currentUnitTypeKey = key
  unitTypesPage.classList.add('hidden')
  editorPage.classList.remove('open')
  unitProfilePage.classList.add('open')

  unitProfileHeader.innerHTML = `<span>${def.icon}</span><span>${def.label}</span><span class="desc">${def.desc}</span>`
  unitProfileAi.innerHTML = ''
  if (def.aiSlots.length) {
    for (const slot of def.aiSlots) {
      const section = document.createElement('div')
      section.className = 'ai-slot-section'
      unitProfileAi.appendChild(section)
      renderAiSlotSection(section, slot)
    }
  } else {
    unitProfileAi.innerHTML = `<div style="color: #8fa0b8; font-size: 13px">No AI tree — this unit type always just attacks whatever's in range (World.js's attackOnlyStep).</div>`
  }
  renderUnitProfileModel(def)
}

unitProfileBackBtn.addEventListener('click', showUnitTypesPage)

// --- Editor page (the tree canvas) -----------------------------------------

function showEditorPage() {
  unitTypesPage.classList.add('hidden')
  unitProfilePage.classList.remove('open')
  editorPage.classList.add('open')
}

function showCurrentTree(name) {
  currentTreeNameEl.textContent = name
}

// "← Back" from the editor returns to whichever unit type's profile page
// it was opened from, not always the Unit Types landing screen.
treeBackBtn.addEventListener('click', () => {
  if (currentUnitTypeKey) showUnitProfilePage(currentUnitTypeKey)
  else showUnitTypesPage()
})

function setStatus(text) {
  statusEl.textContent = text
}

function freshId() {
  return `n${nextId++}`
}

// --- Custom tooltip (native `title` has a ~1s+ browser delay; this one
// shows almost immediately) ---------------------------------------------

const tooltip = document.createElement('div')
tooltip.style.cssText =
  'position:fixed;z-index:1000;max-width:260px;background:#0a0f17;border:1px solid #3a4356;' +
  'border-radius:6px;padding:8px 10px;font-size:12px;line-height:1.4;color:#e8ecf1;' +
  'pointer-events:none;opacity:0;transition:opacity 100ms;box-shadow:0 4px 12px rgba(0,0,0,0.4)'
document.body.appendChild(tooltip)

let tooltipTimer = null

function positionTooltip(e) {
  const pad = 14
  const w = 260
  const h = tooltip.offsetHeight || 60
  let x = e.clientX + pad
  let y = e.clientY + pad
  if (x + w > window.innerWidth) x = e.clientX - w - pad
  if (y + h > window.innerHeight) y = e.clientY - h - pad
  tooltip.style.left = `${Math.max(4, x)}px`
  tooltip.style.top = `${Math.max(4, y)}px`
}

// Attaches a fast custom tooltip to `el` showing `text`, instead of the
// native `title` attribute's slow browser-default delay.
function attachTooltip(el, text) {
  el.addEventListener('mouseenter', (e) => {
    clearTimeout(tooltipTimer)
    tooltipTimer = setTimeout(() => {
      tooltip.textContent = text
      tooltip.style.opacity = '1'
      positionTooltip(e)
    }, 120)
  })
  el.addEventListener('mousemove', (e) => {
    if (tooltip.style.opacity === '1') positionTooltip(e)
  })
  el.addEventListener('mouseleave', () => {
    clearTimeout(tooltipTimer)
    tooltip.style.opacity = '0'
  })
}

// --- Palette -----------------------------------------------------------

function buildPalette() {
  for (const category of ['composite', 'condition', 'action']) {
    const container = document.querySelector(`#palette [data-category="${category}"]`)
    for (const block of BLOCK_CATALOG.filter((b) => b.kind === category)) {
      const btn = document.createElement('button')
      btn.className = 'palette-block'
      btn.textContent = block.label
      if (block.description) {
        const info = document.createElement('span')
        info.className = 'info-icon'
        info.textContent = 'ⓘ' // ⓘ
        attachTooltip(info, block.description)
        info.addEventListener('click', (e) => e.stopPropagation())
        btn.appendChild(info)
      }
      btn.addEventListener('click', () => addNode(block.id, 60 + Math.random() * 40, 60 + Math.random() * 300))
      container.appendChild(btn)
    }
  }
}

// Fixed box size assumption used throughout this file's layout code (the
// same 190px width renderWires and tidyLayout already assume) — params push
// a node taller, so the estimate grows with how many it has instead of a
// single flat height that undercounts and lets param-heavy nodes overlap
// the row below them. Params themselves no longer render inline (see
// renderNode/renderNodeSidebar) — just one summary line at most, so height
// only ever grows by that one fixed line, not per param.
const NODE_WIDTH = 190
function estimatedNodeHeight(node) {
  const def = BLOCKS_BY_ID[node.type] || BLOCKS_BY_ID[node.block]
  const hasVisibleParams = (def?.params || []).some((p) => !p.showIf || p.showIf(node.params))
  return 54 + (hasVisibleParams ? 18 : 0)
}

function nodeBox(node) {
  return { x: node.x, y: node.y, w: NODE_WIDTH, h: estimatedNodeHeight(node) }
}

function boxesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

// Keeps "no two nodes overlap" true after placing/moving a single node:
// nudges it straight down, just past whatever it still overlaps, until
// clear of every other node. Doesn't touch anyone else's position, so a
// manual drag only ever gets deflected the minimum needed instead of the
// whole tree re-flowing around it.
const OVERLAP_GAP = 16
function resolveOverlap(id) {
  const node = nodes.get(id)
  if (!node) return
  let moved = true
  let guard = 0
  while (moved && guard++ < 200) {
    moved = false
    const box = nodeBox(node)
    for (const other of nodes.values()) {
      if (other.id === id) continue
      if (boxesOverlap(box, nodeBox(other))) {
        node.y = nodeBox(other).y + nodeBox(other).h + OVERLAP_GAP
        moved = true
        break
      }
    }
  }
}

function addNode(blockId, x, y) {
  const def = BLOCKS_BY_ID[blockId]
  if (!def) return
  const id = freshId()
  const params = {}
  for (const p of def.params) params[p.key] = p.default
  const node = { id, type: def.kind === 'composite' ? blockId : def.kind, block: def.kind === 'composite' ? null : blockId, params, children: [], x, y }
  nodes.set(id, node)
  resolveOverlap(id)
  renderAll()
  return id
}

function findParent(id) {
  for (const node of nodes.values()) {
    if (node.children.includes(id)) return node
  }
  return null
}

// Swaps `id` with the sibling `delta` positions away in its parent's
// `children` array — the actual execution order (sequence/selector try
// children in this order and stop at the first failure/success; `all`
// still runs them in this order, which matters whenever an earlier one
// sets state — e.g. Acquire's target — a later one reads). A no-op past
// either end, and for the root (no parent to reorder within).
function moveSibling(id, delta) {
  const parent = findParent(id)
  if (!parent) return
  const i = parent.children.indexOf(id)
  const j = i + delta
  if (j < 0 || j >= parent.children.length) return
  ;[parent.children[i], parent.children[j]] = [parent.children[j], parent.children[i]]
  // Swapping the data alone wouldn't move anything on screen — snap the
  // whole canvas back into the tidy depth-column arrangement so the new
  // order is immediately visible (band position increases with children
  // index — see tidyLayout), not just reflected in the edge numbers.
  tidyLayout()
  renderAll()
}

// Small floating menu (palette, grouped the same way as the sidebar one)
// anchored under the clicked "+" button. Picking a block creates it and
// splices it into `afterId`'s parent's children array right after `afterId`
// — a quick way to grow a sequence/selector one step at a time without
// dragging a fresh node in and then dragging its port onto the parent. A
// root node has no parent to splice into, so it falls back to appending the
// new node as the root's own child instead (only ever meaningful for a
// composite root, which is all the default trees use).
function openBlockPicker(e, afterId) {
  e.stopPropagation()
  document.querySelector('.block-picker')?.remove()
  const menu = document.createElement('div')
  menu.className = 'block-picker'
  menu.style.cssText =
    `position:fixed;left:${e.clientX}px;top:${e.clientY}px;z-index:1001;` +
    'background:#0a0f17;border:1px solid #3a4356;border-radius:6px;padding:6px;' +
    'max-height:60vh;overflow-y:auto;box-shadow:0 4px 12px rgba(0,0,0,0.4)'
  for (const category of ['composite', 'condition', 'action']) {
    const group = document.createElement('div')
    group.style.cssText = 'font-size:10px;color:#8fa0b8;text-transform:uppercase;margin:4px 6px 2px'
    group.textContent = category
    menu.appendChild(group)
    for (const block of BLOCK_CATALOG.filter((b) => b.kind === category)) {
      const item = document.createElement('button')
      item.className = 'palette-block'
      item.style.cssText = 'display:block;width:100%;text-align:left;margin:2px 0'
      item.textContent = block.label
      item.addEventListener('click', () => {
        insertAfter(afterId, block.id)
        menu.remove()
      })
      menu.appendChild(item)
    }
  }
  document.body.appendChild(menu)
  const closeOnOutsideClick = (ev) => {
    if (!menu.contains(ev.target)) {
      menu.remove()
      window.removeEventListener('pointerdown', closeOnOutsideClick)
    }
  }
  window.addEventListener('pointerdown', closeOnOutsideClick)
}

function insertAfter(afterId, blockId) {
  const afterNode = nodes.get(afterId)
  if (!afterNode) return
  const newId = addNode(blockId, afterNode.x, afterNode.y + 140)
  const parent = findParent(afterId)
  if (parent) {
    const i = parent.children.indexOf(afterId)
    parent.children.splice(i + 1, 0, newId)
  } else if (afterNode.children) {
    // afterId is the root (or otherwise parentless) — nothing to splice
    // after, so just attach the new node as its child instead.
    afterNode.children.push(newId)
  }
  renderAll()
}

// --- Tree <-> flat node map conversion ----------------------------------

function loadTreeFromJson(data) {
  nodes = new Map()
  nextId = 1
  selectedNodeId = null
  renderNodeSidebar(null)
  const layout = data.layout || {}

  function walk(jsonNode) {
    const id = jsonNode.id || freshId()
    if (jsonNode.id) {
      const n = parseInt(jsonNode.id.replace(/^n/, ''), 10)
      if (!Number.isNaN(n)) nextId = Math.max(nextId, n + 1)
    }
    const pos = layout[id] || { x: 80, y: 80 }
    const isComposite = jsonNode.type === 'sequence' || jsonNode.type === 'selector' || jsonNode.type === 'all'
    const node = {
      id,
      type: jsonNode.type,
      block: isComposite ? null : jsonNode.block,
      params: jsonNode.params || {},
      children: (jsonNode.children || []).map(walk),
      x: pos.x,
      y: pos.y,
    }
    nodes.set(id, node)
    return id
  }

  const loadedRootId = data.root ? walk(data.root) : null
  // Fold whatever the loaded JSON's top node was into the fixed ROOT node.
  // Older/hand-written trees (see tower-default.json) saved an arbitrary
  // node — often not even type "all" — as the top of the tree; a tree saved
  // since this fixed root was introduced already has `ROOT` as that top
  // node's id. Reuse it in place when it's already the right shape, or wrap
  // it as ROOT's one child otherwise, so a loaded tree's behavior never
  // changes just from gaining the fixed root.
  if (loadedRootId === ROOT_ID) {
    rootId = ROOT_ID
    const root = nodes.get(ROOT_ID)
    root.x = ROOT_X
    root.y = ROOT_Y
  } else if (loadedRootId && nodes.get(loadedRootId).type === 'all') {
    const node = nodes.get(loadedRootId)
    nodes.delete(loadedRootId)
    node.id = ROOT_ID
    node.x = ROOT_X
    node.y = ROOT_Y
    nodes.set(ROOT_ID, node)
    rootId = ROOT_ID
  } else {
    ensureRootNode()
    const root = nodes.get(ROOT_ID)
    root.children = loadedRootId ? [loadedRootId] : []
  }
  // Lay the whole tree out fresh every time it's opened — position is
  // derived from the tree's own shape (depth, children order), not
  // preserved from a stale save (see tidyLayout), so the edge-order badges
  // always agree with top-to-bottom position right from the first render,
  // not just after an explicit reorder. Runs only here, on load, not on
  // every render: a manual drag during the current session is unaffected.
  tidyLayout()
  currentTreeId = data.id
  currentTreeName = data.name
  renderAll()
  syncSimToCurrentTree()
}

// How many vertical px a subtree needs, in real (param-count-aware) node
// heights rather than a fixed per-node unit — a leaf needs its own
// estimatedNodeHeight (see NODE_WIDTH, above) plus a gap, a composite needs
// the sum of its children's (its own box, estimated or not, always fits
// inside that — see place's `total >= ownHeight` below). Using real heights
// here, instead of a single flat band height for every node, is what makes
// the reservations actually non-overlapping for a param-heavy node like
// Acquire Nearest Enemy or Seek — a flat band shorter than such a node's
// real height let it spill into the next sibling's band, which is what was
// producing crossed edges once resolveOverlap's sweep (below) then shoved
// the spilling node down and out of its tidy slot.
function subtreeHeight(id, cache) {
  if (cache.has(id)) return cache.get(id)
  const node = nodes.get(id)
  const ownHeight = estimatedNodeHeight(node) + LAYOUT_ROW_GAP
  const height = node.children.length
    ? Math.max(ownHeight, node.children.reduce((sum, c) => sum + subtreeHeight(c, cache), 0))
    : ownHeight
  cache.set(id, height)
  return height
}

// Tidy-tree layout, using the LAYOUT_* constants declared up top alongside
// the fixed root. depth -> x (so an edge only ever runs strictly left to
// right, deeper nodes further right) and a dedicated, non-overlapping
// vertical band per subtree -> y, centered over whatever it contains (so a
// parent sits between its first and last child) and assigned in the same
// order as `children` — first child always ends up above the second, etc.
// (see moveSibling and the edge-order badges in renderWires) — so position
// always agrees with the order badges, both right after a reorder and the
// first time a tree is opened. Both x and y are fully recomputed every
// time this runs, from the tree's own shape (depth, children order), not
// preserved from a stale save — a node's canvas position is derived data,
// not something to remember across loads. Dragging during a live session
// is unaffected (tidyLayout only ever runs at load and right after a
// reorder click, never on every render, so it never fights a drag in
// progress) — it just doesn't survive the next load or reorder.
function tidyLayout() {
  if (!rootId) return
  const heightCache = new Map()
  const seen = new Set()
  function place(id, depth, top) {
    if (seen.has(id)) return
    seen.add(id)
    const node = nodes.get(id)
    const total = subtreeHeight(id, heightCache)
    const ownHeight = estimatedNodeHeight(node)
    node.x = LAYOUT_LEFT_MARGIN + depth * LAYOUT_COLUMN_WIDTH
    node.y = top + (total - ownHeight) / 2
    let childTop = top
    for (const childId of node.children) {
      place(childId, depth + 1, childTop)
      childTop += subtreeHeight(childId, heightCache)
    }
  }
  place(rootId, 0, LAYOUT_TOP_MARGIN)
  // Belt-and-suspenders: a bug in the height estimate (see
  // estimatedNodeHeight) could still in principle undercount and leave two
  // reserved bands overlapping. Sweep every node through the same
  // single-node resolver addNode/drag use.
  for (const id of nodes.keys()) resolveOverlap(id)
}

function nodeToJson(id) {
  const node = nodes.get(id)
  if (!node) return null
  const isComposite = node.type === 'sequence' || node.type === 'selector' || node.type === 'all'
  const out = { id: node.id, type: node.type, params: node.params }
  if (!isComposite) out.block = node.block
  // A condition also carries a (single) child — see interpreter.js — not
  // just composites.
  if (isComposite || node.type === 'condition') out.children = node.children.map(nodeToJson).filter(Boolean)
  return out
}

function buildLayout() {
  const layout = {}
  for (const [id, node] of nodes) layout[id] = { x: node.x, y: node.y }
  return layout
}

// --- Rendering -----------------------------------------------------------

function renderAll() {
  canvas.querySelectorAll('.node').forEach((el) => el.remove())
  for (const node of nodes.values()) renderNode(node)
  renderWires()
}

function paramFieldHtml(node, paramDef) {
  const value = node.params[paramDef.key] ?? paramDef.default
  if (paramDef.type === 'select') {
    const options = paramDef.options
      .map((o) => `<option value="${o}" ${o === value ? 'selected' : ''}>${o}</option>`)
      .join('')
    return `<div class="param-row"><label>${paramDef.key}</label><select data-param="${paramDef.key}">${options}</select></div>`
  }
  return `<div class="param-row"><label>${paramDef.key}</label><input type="text" data-param="${paramDef.key}" value="${value}"></div>`
}

// One compact line for the node's own canvas box — the live, editable
// form for these lives only in #node-config-panel now (renderNodeSidebar,
// opened by clicking the node) so a node's footprint stays constant
// regardless of how many params its block has. Same showIf filtering as
// the sidebar form, so a hidden field never shows up here either.
function paramSummaryText(node, def) {
  const parts = []
  for (const paramDef of def?.params || []) {
    if (paramDef.showIf && !paramDef.showIf(node.params)) continue
    parts.push(`${paramDef.key}: ${node.params[paramDef.key] ?? paramDef.default}`)
  }
  return parts.join(' · ')
}

function renderNode(node) {
  const isRoot = node.id === ROOT_ID
  const def = BLOCKS_BY_ID[node.type] || BLOCKS_BY_ID[node.block]
  const el = document.createElement('div')
  el.className = `node kind-${def?.kind || 'composite'}${isRoot ? ' root locked' : ''}${node.id === selectedNodeId ? ' selected' : ''}`
  el.style.left = `${node.x}px`
  el.style.top = `${node.y}px`
  el.dataset.id = node.id

  const label = document.createElement('div')
  label.className = 'label'
  label.textContent = (isRoot ? '🔒 ROOT — ' : '') + (def ? def.label : node.type)
  if (def?.description) {
    const info = document.createElement('span')
    info.className = 'info-icon'
    info.textContent = 'ⓘ' // ⓘ
    attachTooltip(info, def.description)
    label.appendChild(info)
  }
  el.appendChild(label)

  const summaryText = paramSummaryText(node, def)
  if (summaryText) {
    const summary = document.createElement('div')
    summary.className = 'param-summary'
    summary.textContent = summaryText
    summary.title = summaryText
    el.appendChild(summary)
  }

  if (!isRoot) {
    const delBtn = document.createElement('button')
    delBtn.className = 'delete-btn'
    delBtn.textContent = '×'
    delBtn.title = 'Delete this node and its subtree'
    delBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    delBtn.addEventListener('click', () => deleteSubtree(node.id))
    el.appendChild(delBtn)
  }

  const addBtn = document.createElement('button')
  addBtn.className = 'delete-btn'
  addBtn.style.cssText = 'right:22px;background:#3ddc73'
  addBtn.textContent = '+'
  addBtn.title = 'Insert a new node right after this one'
  addBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
  addBtn.addEventListener('click', (e) => openBlockPicker(e, node.id))
  el.appendChild(addBtn)

  // Execution order comes from a parent's `children` array index, not from
  // canvas position — dragging a node around only moves where it's drawn.
  // These are the only way to actually reorder siblings (e.g. an Acquire
  // before the Seek that reads what it found), since reparenting via the
  // "in" port always appends at the end of the new parent's list.
  const parentForOrder = findParent(node.id)
  if (parentForOrder) {
    const idx = parentForOrder.children.indexOf(node.id)
    const upBtn = document.createElement('button')
    upBtn.className = 'delete-btn'
    upBtn.style.cssText = `left:-8px;right:auto;background:#2a3344${idx === 0 ? ';opacity:0.35;cursor:default' : ''}`
    upBtn.textContent = '▲'
    upBtn.title = 'Move earlier among its siblings (runs sooner)'
    upBtn.disabled = idx === 0
    upBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    upBtn.addEventListener('click', () => moveSibling(node.id, -1))
    el.appendChild(upBtn)

    const downBtn = document.createElement('button')
    downBtn.className = 'delete-btn'
    const isLast = idx === parentForOrder.children.length - 1
    downBtn.style.cssText = `left:16px;right:auto;background:#2a3344${isLast ? ';opacity:0.35;cursor:default' : ''}`
    downBtn.textContent = '▼'
    downBtn.title = 'Move later among its siblings (runs later)'
    downBtn.disabled = isLast
    downBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    downBtn.addEventListener('click', () => moveSibling(node.id, 1))
    el.appendChild(downBtn)
  }

  if (!isRoot) {
    const inPort = document.createElement('div')
    inPort.className = 'port in'
    inPort.title = 'Drag onto another node to make it this node\'s parent'
    inPort.addEventListener('pointerdown', (e) => startConnectionDrag(e, node.id))
    el.appendChild(inPort)
  }

  if (!isRoot) el.addEventListener('pointerdown', (e) => startNodeDrag(e, node.id))
  // ROOT never drags (see above), so there's no click-vs-drag ambiguity to
  // resolve the way onDragEnd does for every other node — a plain click
  // is unambiguous here.
  else el.addEventListener('click', () => selectNode(node.id))
  canvas.appendChild(el)
}

const nodeConfigPanel = document.getElementById('node-config-panel')
const nodeConfigTitle = document.getElementById('node-config-title')
const nodeConfigDescription = document.getElementById('node-config-description')
const nodeConfigFields = document.getElementById('node-config-fields')
const nodeConfigEmpty = document.getElementById('node-config-empty')
const nodeConfigCloseBtn = document.getElementById('node-config-close-btn')

function selectNode(id) {
  selectedNodeId = id
  renderAll()
  renderNodeSidebar(id)
}

function deselectNode() {
  if (!selectedNodeId) return
  selectedNodeId = null
  renderAll()
  renderNodeSidebar(null)
}

// The sidebar's own editable param form — same paramFieldHtml the canvas
// node used to render inline (see renderNode's param-summary for why that
// moved here). `id` rather than reading `node` from the closure directly
// so a param change's own re-render (showIf can hide/reveal other fields)
// re-fetches the live node by id instead of risking a stale reference.
function renderNodeSidebar(id) {
  const node = id ? nodes.get(id) : null
  if (!node) {
    nodeConfigPanel.classList.remove('open')
    return
  }
  const def = BLOCKS_BY_ID[node.type] || BLOCKS_BY_ID[node.block]
  nodeConfigPanel.classList.add('open')
  nodeConfigTitle.textContent = (node.id === ROOT_ID ? '🔒 ROOT — ' : '') + (def ? def.label : node.type)
  nodeConfigDescription.textContent = def?.description || ''
  nodeConfigFields.innerHTML = ''

  const visibleParams = (def?.params || []).filter((p) => !p.showIf || p.showIf(node.params))
  nodeConfigEmpty.style.display = visibleParams.length ? 'none' : ''
  for (const paramDef of visibleParams) {
    const wrap = document.createElement('div')
    wrap.innerHTML = paramFieldHtml(node, paramDef)
    const field = wrap.firstElementChild
    field.querySelector('[data-param]').addEventListener('change', (e) => {
      node.params[paramDef.key] = paramDef.type === 'select' ? e.target.value : Number(e.target.value) || e.target.value
      // A changed param (e.g. radiusMode) can change some other field's
      // showIf result, and always changes the node's own on-canvas
      // summary — re-render both right away instead of waiting for an
      // unrelated render to catch up.
      renderAll()
      renderNodeSidebar(id)
    })
    nodeConfigFields.appendChild(field)
  }
}

nodeConfigCloseBtn.addEventListener('click', deselectNode)
canvas.addEventListener('click', (e) => {
  if (e.target === canvas) deselectNode()
})

// Right-angle "elbow" edges (parent's right-middle -> straight across ->
// straight down/up -> straight across -> child's left-middle) instead of a
// flowing bezier — plainer to read once every depth is already a single
// vertical column (see tidyLayout), and each gets a small numbered badge at
// its child end showing that child's 1-based position in the parent's
// `children` array — the actual execution order (see moveSibling) — right
// where it's unambiguous which sibling it belongs to.
function renderWires() {
  wiresSvg.innerHTML = ''
  for (const node of nodes.values()) {
    node.children.forEach((childId, i) => {
      const child = nodes.get(childId)
      if (!child) return
      const x1 = node.x + NODE_WIDTH
      const y1 = node.y + estimatedNodeHeight(node) / 2
      const x2 = child.x
      const y2 = child.y + estimatedNodeHeight(child) / 2
      const elbowX = (x1 + x2) / 2
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('d', `M ${x1} ${y1} L ${elbowX} ${y1} L ${elbowX} ${y2} L ${x2} ${y2}`)
      path.setAttribute('stroke', '#5ad1ff')
      path.setAttribute('stroke-width', '2')
      path.setAttribute('fill', 'none')
      wiresSvg.appendChild(path)

      // Sits in the open gap between columns, not on the child's own
      // border — nodes paint over the wires layer (they're later in the
      // DOM), so a badge placed right at x2 would have its near half
      // hidden under the node's opaque background.
      const badgeX = x2 - 11
      const badge = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      badge.setAttribute('cx', badgeX)
      badge.setAttribute('cy', y2)
      badge.setAttribute('r', 8)
      badge.setAttribute('fill', '#0a0f17')
      badge.setAttribute('stroke', '#5ad1ff')
      badge.setAttribute('stroke-width', '1.5')
      wiresSvg.appendChild(badge)

      const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
      label.setAttribute('x', badgeX)
      label.setAttribute('y', y2)
      label.setAttribute('text-anchor', 'middle')
      label.setAttribute('dominant-baseline', 'central')
      label.setAttribute('font-size', '11')
      label.setAttribute('fill', '#5ad1ff')
      label.textContent = String(i + 1)
      wiresSvg.appendChild(label)
    })
  }
}

function deleteSubtree(id) {
  if (id === ROOT_ID) return
  const toDelete = new Set()
  function collect(nid) {
    toDelete.add(nid)
    const n = nodes.get(nid)
    n?.children.forEach(collect)
  }
  collect(id)
  for (const node of nodes.values()) {
    node.children = node.children.filter((c) => !toDelete.has(c))
  }
  toDelete.forEach((nid) => nodes.delete(nid))
  if (toDelete.has(selectedNodeId)) {
    selectedNodeId = null
    renderNodeSidebar(null)
  }
  renderAll()
}

// --- Dragging ------------------------------------------------------------

let dragState = null

function startNodeDrag(e, id) {
  if (
    e.target.closest('.port') ||
    e.target.closest('button') ||
    e.target.closest('input') ||
    e.target.closest('select') ||
    e.target.closest('.info-icon')
  )
    return
  const node = nodes.get(id)
  dragState = { mode: 'move', id, startX: e.clientX, startY: e.clientY, origX: node.x, origY: node.y }
  e.target.closest('.node').style.cursor = 'grabbing'
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd, { once: true })
}

function startConnectionDrag(e, id) {
  e.stopPropagation()
  e.preventDefault()
  dragState = { mode: 'connect', id, x: e.clientX, y: e.clientY }
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd, { once: true })
}

function onDragMove(e) {
  if (!dragState) return
  if (dragState.mode === 'move') {
    const node = nodes.get(dragState.id)
    node.x = dragState.origX + (e.clientX - dragState.startX)
    node.y = dragState.origY + (e.clientY - dragState.startY)
    const el = canvas.querySelector(`.node[data-id="${node.id}"]`)
    if (el) {
      el.style.left = `${node.x}px`
      el.style.top = `${node.y}px`
    }
    renderWires()
  }
}

function onDragEnd(e) {
  window.removeEventListener('pointermove', onDragMove)
  if (dragState?.mode === 'connect') {
    const targetEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('.node')
    if (targetEl) {
      const targetId = targetEl.dataset.id
      if (targetId !== dragState.id && !isDescendant(dragState.id, targetId)) {
        for (const node of nodes.values()) {
          node.children = node.children.filter((c) => c !== dragState.id)
        }
        const target = nodes.get(targetId)
        // A condition only ever runs its first child (see
        // interpreter.js) — replace rather than accumulate, so dropping
        // a second node onto it doesn't silently create a dead one.
        if (target.type === 'condition') target.children = []
        target.children.push(dragState.id)
      }
    }
    renderAll()
  } else if (dragState?.mode === 'move') {
    // A manual drag can land right on top of another node — pull it clear
    // instead of leaving the overlap in place.
    resolveOverlap(dragState.id)
    // Below the threshold counts as a click rather than a drag (pointerdown
    // and pointerup landed in basically the same spot) — select the node
    // and open its config in the sidebar instead of just repositioning it.
    const moved = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY)
    if (moved < 4) {
      selectedNodeId = dragState.id
      renderAll()
      renderNodeSidebar(dragState.id)
    } else {
      renderAll()
    }
  }
  dragState = null
}

function isDescendant(ancestorId, maybeDescendantId) {
  const ancestor = nodes.get(ancestorId)
  if (!ancestor) return false
  if (ancestor.children.includes(maybeDescendantId)) return true
  return ancestor.children.some((c) => isDescendant(c, maybeDescendantId))
}

// --- API -------------------------------------------------------------

async function refreshTreeList() {
  const list = await fetch('/api/ai-trees').then((r) => r.json())
  treeListCache = list
  return list
}

async function loadTree(id) {
  const data = await fetch(`/api/ai-trees/${id}`).then((r) => r.json())
  loadTreeFromJson(data)
  showCurrentTree(data.name)
  showEditorPage()
  setStatus(`Loaded "${data.name}"`)
}

async function saveTree() {
  if (!rootId) {
    setStatus('Nothing to save — add a root node first')
    return
  }
  const body = {
    id: currentTreeId,
    name: currentTreeName,
    root: nodeToJson(rootId),
    layout: buildLayout(),
  }
  const res = await fetch(`/api/ai-trees/${currentTreeId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  setStatus(res.ok ? `Saved "${currentTreeName}" ✓` : 'Save failed')
}

// `unitTypeTag`, when given, is saved as the new tree's own `unitType`
// (see classifyTree) so it immediately resolves/groups correctly — used
// when creating a tree from inside a specific unit type's slot section
// (see newTreeForSlot) rather than generically.
async function newTree(unitTypeTag) {
  const name = prompt('Tree name?')
  if (!name) return
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
  nodes = new Map()
  nextId = 1
  ensureRootNode()
  currentTreeId = id
  currentTreeName = name
  const body = { id, name, root: nodeToJson(rootId), layout: buildLayout() }
  if (unitTypeTag) body.unitType = unitTypeTag
  await fetch(`/api/ai-trees/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  await refreshTreeList()
  showCurrentTree(name)
  showEditorPage()
  renderAll()
  syncSimToCurrentTree()
  setStatus(`Created "${name}" — drag blocks onto ROOT to build the tree`)
}

// `slot.groupKeys[0]` is the slot's own real resolved unit type (e.g.
// 'hero') — see UNIT_TYPE_DEFS.
function newTreeForSlot(slot) {
  return newTree(slot.groupKeys[0])
}

// --- Tune prompt -----------------------------------------------------------
// Prepares a ready-to-paste prompt for an actual Claude session rather
// than attempting automated tuning from this page itself — see
// scripts/simulate-match.js/evaluate-profile.js, which the prompt points
// at. Mirrors gallery.html's "New iteration" overlay for models.

const tuneOverlay = document.getElementById('tune-overlay')
const tuneTitle = document.getElementById('tune-title')
const tuneCriteria = document.getElementById('tune-criteria')
const tuneCustomRow = document.getElementById('tune-custom-row')
const tuneCustomInput = document.getElementById('tune-custom-input')
const tuneGenerateBtn = document.getElementById('tune-generate-btn')
const tuneTextarea = document.getElementById('tune-textarea')
const tuneActions = document.getElementById('tune-actions')
const tuneCloseBtn = document.getElementById('tune-close-btn')
const tuneCopyBtn = document.getElementById('tune-copy-btn')

const TUNE_CRITERIA_TEXT = {
  objective: 'maximize win rate (how often it actually destroys the enemy base)',
  defensive: 'maximize how many of its own towers survive to the end of a match',
  offensive: 'maximize total kills landed',
}

let tuneTree = null
let tuneCliSlot = 'hero' // scripts/simulate-match.js's --ally-<slot> flag for this tree

// Which lineup slot this tree belongs in, to suggest the right
// --ally-<slot> flag in the generated prompt below. Slots are the unit
// types themselves (mob/tower/hero); an untagged tree defaults to hero.
function guessCliSlot(tree) {
  const resolved = resolveUnitType(tree)
  return resolved === 'mob' || resolved === 'tower' ? resolved : 'hero'
}

function openTunePrompt(tree) {
  tuneTree = tree
  tuneCliSlot = guessCliSlot(tree)
  tuneTitle.textContent = `Tune "${tree.name}"`
  tuneCriteria.value = 'objective'
  tuneCustomRow.style.display = 'none'
  tuneCustomInput.value = ''
  tuneTextarea.style.display = 'none'
  tuneActions.style.display = 'none'
  tuneOverlay.classList.add('open')
}

tuneCriteria.addEventListener('change', () => {
  tuneCustomRow.style.display = tuneCriteria.value === 'custom' ? '' : 'none'
})

tuneGenerateBtn.addEventListener('click', () => {
  if (!tuneTree) return
  const criteriaText =
    tuneCriteria.value === 'custom' ? tuneCustomInput.value.trim() || 'describe what success looks like' : TUNE_CRITERIA_TEXT[tuneCriteria.value]
  tuneTextarea.value = `Tune the AI tree "${tuneTree.id}" (${tuneTree.name}) at src/aiTrees/trees/${tuneTree.id}.json for the Wando & Gogu game (games/wando-gogu).

Success criteria: ${criteriaText}.

Use \`node scripts/simulate-match.js\` (see --help for every flag) to compare "${tuneTree.id}" against the current default lineup — a reasonable starting point, since a full-size map rarely resolves to a winner at all:

node scripts/simulate-match.js --matches=20 --single-lane --tower-hp=300 --base-hp=600 --ally-${tuneCliSlot}=${tuneTree.id}

Iterate on the tree's own JSON (hand-edit it, or use editor.html) to improve it against the success criteria above, then report the before/after comparison.`
  tuneTextarea.style.display = ''
  tuneActions.style.display = 'flex'
})

tuneCopyBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(tuneTextarea.value)
  tuneCopyBtn.textContent = 'Copied ✓'
  setTimeout(() => (tuneCopyBtn.textContent = 'Copy'), 1200)
})
tuneCloseBtn.addEventListener('click', () => tuneOverlay.classList.remove('open'))

// --- Wire up -----------------------------------------------------------

buildPalette()
document.getElementById('save-tree-btn').addEventListener('click', saveTree)
document.getElementById('autolayout-btn').addEventListener('click', () => {
  tidyLayout()
  renderAll()
})
Promise.all([refreshTreeList(), loadProfilesCache()]).then(() => {
  showUnitTypesPage()
})

window.__editorDebug = {
  getNodes: () => nodes,
  nodeToJson: () => (rootId ? nodeToJson(rootId) : null),
  getRootId: () => rootId,
  addNode,
}

// --- Simulate mode -------------------------------------------------------
//
// Moves AI tree testing out of the live game entirely (it used to be an
// in-game "AI Debug" spectator mode) and into a self-contained sandbox
// here: spawn a unit running whatever tree is currently open, place any
// other unit kind against it, and watch the tree evaluate against that
// sandbox every frame — highlighting (in green, via the .sim-active class
// added in editor.html) exactly the nodes this tick's traversal actually
// reached. Editing the tree while simulating takes effect immediately
// (simTick re-serializes the live node graph every frame via nodeToJson),
// so tweaking a node's params and watching the sandbox react is the point.
//
// This sandbox is a plain 2D top-down field, independent of the real
// game's lane geometry — it only needs to be "real enough" for the tree
// blocks (acquire/seek/attack/ability/etc.) to behave authentically, which
// they do by sharing the exact same block implementations
// (blockLibrary.js) and the same balance numbers (config.js) as the real
// game. SimUnit below is a from-scratch stand-in for Hero/Mob/Tower/
// Stronghold — not a subclass of any of them — because those classes build
// a real three.js mesh (visuals.js) for the live 3D scene, which this 2D
// canvas has no use for.

const SIM_HALF = { x: 90, z: 120 } // sandbox half-extents; canvas is 360x480, same 0.75 aspect

const ROLE_PRESETS = [
  { id: 'vanguard', label: 'Hero — Vanguard', kind: 'hero', role: HERO_ROLES.VANGUARD },
  { id: 'mystic', label: 'Hero — Mystic', kind: 'hero', role: HERO_ROLES.MYSTIC },
  { id: 'marksman', label: 'Hero — Marksman', kind: 'hero', role: HERO_ROLES.MARKSMAN },
  { id: 'skirmisher', label: 'Hero — Skirmisher', kind: 'hero', role: HERO_ROLES.SKIRMISHER },
  { id: 'sentinel', label: 'Hero — Sentinel', kind: 'hero', role: HERO_ROLES.SENTINEL },
  // No separate "ace" unit kind (see entities/Hero.js) — this is a plain
  // Vanguard-stat hero, just preset to run the Ace tree (aiTreeKey) for
  // convenience when testing that tree specifically.
  { id: 'ace', label: 'Hero — Ace', kind: 'hero', role: HERO_ROLES.VANGUARD, aiTreeKey: 'ace' },
  { id: 'mob', label: 'Mob', kind: 'mob' },
  { id: 'tower', label: 'Tower', kind: 'tower' },
  { id: 'base', label: 'Base', kind: 'base' },
]
const PRESETS_BY_ID = Object.fromEntries(ROLE_PRESETS.map((p) => [p.id, p]))

function statsFor(preset) {
  if (preset.kind === 'hero') return HERO_STATS[preset.role]
  if (preset.kind === 'mob') return MOB_STATS
  if (preset.kind === 'tower') return TOWER_STATS
  return BASE_STATS
}

// A from-scratch stand-in for Hero/Mob/Tower/Stronghold (see header
// comment above) exposing exactly the surface blockLibrary.js's
// CONDITIONS/ACTIONS and ai.js's steerToward actually touch. `mesh` is a
// minimal shim (not a real three.js object) because blockLibrary.js's own
// ground-unit moveToward reaches through unit.mesh.position/rotation.y the
// same way the real Unit class does (there, `position` is a getter onto
// the mesh) — aliasing it to the same Vector3 keeps both access paths in
// sync for free.
class SimUnit {
  constructor(preset, team, x, z) {
    const stats = statsFor(preset)
    this.kind = preset.kind
    this.role = preset.role
    this.aiTreeKey = preset.aiTreeKey ?? 'hero'
    this.isPlayer = false
    this.team = team
    this.position = new THREE.Vector3(x, 0, z)
    this.mesh = { position: this.position, rotation: { y: 0 } }
    this.yaw = team === TEAM.ALLY ? 0 : Math.PI
    this.pitch = 0
    this.steer = { x: 0, y: 0 }
    this.maxHp = stats.hp
    this.hp = stats.hp
    this.shield = 0
    this.defense = 0
    this.damage = stats.damage
    this.attackRange = stats.attackRange
    this.attackIntervalMs = stats.attackIntervalMs
    this.aimMs = stats.aimMs ?? 0
    this.speed = stats.speed || 0
    this.hitRadius = { hero: 1.6, mob: 1, tower: 4, base: 6 }[this.kind] ?? 1.5
    this.alive = true
    this.invulnerable = false
    this.guardedBy = null
    this.lastDamagedBy = null
    this.currentTarget = null
    this.lastAttackAt = -Infinity
    this.lastAbilityAt = -Infinity
    this.lastRocketAt = -Infinity
    this.lastTurboAt = -Infinity
    this.turboUntil = 0
    this.damageReductionUntil = 0
    this.actionLockedUntil = 0
    this.bounceFromYaw = 0
    this.bounceToYaw = 0
    this.bounceStart = -Infinity
    this.attackTarget = null
    this.attackAimStart = 0
    this.attackLastTickAt = null
    this.onDeath = null
    this.ability = this.kind === 'hero' ? HERO_ABILITY[preset.role] : null
    // Only heroes are piloted — mobs/towers/bases must NOT have this
    // property at all (not just a no-op), since blockLibrary.js's seek
    // block branches on `unit.flyForward` being present to pick steering
    // vs. walk-straight-there movement, exactly like the real Hero vs.
    // Mob/Tower/Stronghold class split.
    if (this.kind === 'hero') {
      this.flyForward = (dt, now) => {
        this.yaw += this.steer.x * STEER_TURN_RATE * dt
        this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + this.steer.y * STEER_TURN_RATE * dt))
        const speed = now < this.turboUntil ? this.speed * TURBO_SPEED_MULTIPLIER : this.speed
        const cosPitch = Math.cos(this.pitch)
        const forward = new THREE.Vector3(Math.sin(this.yaw) * cosPitch, Math.sin(this.pitch), -Math.cos(this.yaw) * cosPitch)
        this.position.addScaledVector(forward, speed * dt)
        this.position.x = Math.max(-SIM_HALF.x, Math.min(SIM_HALF.x, this.position.x))
        this.position.z = Math.max(-SIM_HALF.z, Math.min(SIM_HALF.z, this.position.z))
      }
    }
  }

  distanceTo(other) {
    return this.position.distanceTo(other.position)
  }

  canAttack(now) {
    return this.alive && now - this.lastAttackAt >= this.attackIntervalMs
  }

  attack(target, now) {
    this.lastAttackAt = now
    target.takeDamage(this.damage, this)
  }

  canUseAbility(now) {
    return !!this.ability && now - this.lastAbilityAt >= this.ability.cooldownMs
  }

  // Mirrors Hero.useAbility exactly (see entities/Hero.js) — same per-role
  // switch, since bot-hero-default.json's Use Role Ability block is meant
  // to exercise this for real.
  useAbility(target, world, now) {
    if (!this.ability) return
    this.lastAbilityAt = now
    switch (this.role) {
      case HERO_ROLES.VANGUARD:
        this.shield += 30
        break
      case HERO_ROLES.SENTINEL:
        this.shield += this.ability.shieldAmount
        break
      case HERO_ROLES.MARKSMAN:
        target?.takeDamage(this.ability.damage, this)
        break
      case HERO_ROLES.MYSTIC: {
        const nearby = world.unitsInRadius(this.position, this.ability.radius, otherTeam(this.team))
        nearby.forEach((u) => u.takeDamage(this.ability.damage, this))
        break
      }
      case HERO_ROLES.SKIRMISHER:
        if (target) {
          this.position.x = target.position.x
          this.position.z = target.position.z
          target.takeDamage(this.ability.bonusDamage, this)
        }
        break
      default:
        break
    }
  }

  // Mirrors Unit.takeDamage exactly (see entities/Unit.js).
  takeDamage(amount, attacker) {
    if (!this.alive || this.invulnerable) return
    this.lastDamagedBy = attacker
    if (this.defense > 0) amount *= 1 - this.defense
    if (performance.now() < this.damageReductionUntil) amount *= 1 - SHIELD_DAMAGE_REDUCTION
    if (this.guardedBy?.alive) amount *= 1 - TOWER_PROTECTED_DAMAGE_REDUCTION
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount)
      this.shield -= absorbed
      amount -= absorbed
    }
    this.hp -= amount
    if (this.hp <= 0) {
      this.hp = 0
      this.die()
    }
  }

  die() {
    this.alive = false
    this.onDeath?.(this)
  }

  // Towers/bases are stationary (no tree ever seeks with one) — only
  // heroes/mobs advance toward the opposing side when they have nothing
  // to fight, same as Hero.getAdvanceTarget/Mob.getAdvanceTarget.
  getAdvanceTarget() {
    if (this.kind !== 'hero' && this.kind !== 'mob') return null
    return new THREE.Vector3(0, 0, this.team === TEAM.ALLY ? -SIM_HALF.z : SIM_HALF.z)
  }
}

// Mirrors World.nearestEnemyInRadius/unitsInRadius exactly (see World.js) —
// same filtering semantics, so a tree behaves identically here and in the
// real game. `effects` is a no-op stand-in for the real visual/audio
// system — shots are real projectiles in `projectiles` (ticked in simTick),
// so they travel and can miss exactly as in the game; only the drawing is
// skipped since there's no 3D scene to animate it in.
class SimWorld {
  constructor() {
    this.units = []
    this.effects = {
      triggerAttackEffect() {},
      trackProjectile() {},
      spawnExplosion() {},
      cancelAimLine() {},
      updateAimLine() {},
      startAimLine() {},
    }
    // Real projectile flight + hits (see src/projectiles.js), ticked in
    // simTick after every unit has acted.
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
    return this.allAlive().filter((u) => u.team === team && u.position.distanceTo(position) <= radius)
  }
}

const simPanel = document.getElementById('sim-panel')
const simCanvas = document.getElementById('sim-canvas')
const simCtx = simCanvas.getContext('2d')
const simTestingLabel = document.getElementById('sim-testing-label')
const simTargetLabel = document.getElementById('sim-target-label')
const simRoleSelect = document.getElementById('sim-role-select')
const simPlaceRow = document.getElementById('sim-place-row')
const simTeamAllyBtn = document.getElementById('sim-team-ally')
const simTeamEnemyBtn = document.getElementById('sim-team-enemy')
const simClearBtn = document.getElementById('sim-clear-btn')
const simRemoveBtn = document.getElementById('sim-remove-btn')
const simStopBtn = document.getElementById('sim-stop-btn')
const simulateBtn = document.getElementById('simulate-btn')

let simActive = false
let simWorld = null
let simPrimary = null
let simOthers = [] // placed non-primary units — survive across stop/start so re-simulating doesn't wipe your test setup
let simSelected = null
let simArmedPreset = null // which "place unit" button is currently armed
let simPlaceTeam = TEAM.ENEMY
let simDrag = null
let simRafId = null
let simLastT = 0

function rebuildSimWorldUnits() {
  simWorld.units = [simPrimary, ...simOthers].filter(Boolean)
}

// The live game picks randomly among a slot's enabled trees per unit
// instance (see World.js's _pickTree); for a reproducible test here, just
// always take the first enabled one instead.
function treeForPlacedUnit(unit) {
  if (unit.kind === 'base') return null
  if (unit.kind === 'hero') return getTreesForUnitType('hero')[0] ?? null
  return getTreesForUnitType(unit.kind)[0] ?? null
}

// Best-effort default for "what kind of unit is this tree actually for" —
// matches this file's own assignments.json wiring (mob/tower/hero).
function guessDefaultPresetId() {
  if (currentTreeId === 'ace-default') return 'ace'
  if (currentTreeId === 'mob-default') return 'mob'
  if (currentTreeId === 'tower-default') return 'tower'
  return 'vanguard'
}

// The primary simulated unit always runs whatever tree is open in the
// editor right now (simTick reads rootId/nodes live) — there is no
// separate "which tree to test" picker in the sim panel, deliberately, so
// it can never point at a different tree than the one you're looking at.
// This only keeps the label honest and re-guesses a sensible stat profile
// (the #sim-role-select dropdown) for the newly-opened tree; the user can
// still override the profile from the dropdown afterward.
function updateSimTestingLabel() {
  if (simTestingLabel) simTestingLabel.textContent = `Testing: ${currentTreeName || '—'}`
}

function syncSimToCurrentTree() {
  updateSimTestingLabel()
  if (!simRoleSelect) return
  simRoleSelect.value = guessDefaultPresetId()
  if (simActive) spawnPrimary(simRoleSelect.value)
}

function spawnPrimary(presetId) {
  simPrimary = new SimUnit(PRESETS_BY_ID[presetId] || ROLE_PRESETS[0], TEAM.ALLY, 0, 0)
  rebuildSimWorldUnits()
}

function startSimulate() {
  if (!rootId) {
    setStatus('Add a root node before simulating')
    return
  }
  simActive = true
  simPanel.classList.add('open')
  simulateBtn.textContent = '■ Simulating…'
  simulateBtn.disabled = true
  simWorld = new SimWorld()
  simSelected = null
  updateSimTestingLabel()
  spawnPrimary(simRoleSelect.value || guessDefaultPresetId())
  simLastT = performance.now()
  simRafId = requestAnimationFrame(simTick)
}

function stopSimulate() {
  simActive = false
  if (simRafId) cancelAnimationFrame(simRafId)
  simRafId = null
  simPanel.classList.remove('open')
  simulateBtn.textContent = '▶ Simulate'
  simulateBtn.disabled = false
  clearSimHighlights()
  if (simTargetLabel) simTargetLabel.textContent = 'Target: —'
}

function clearSimHighlights() {
  canvas.querySelectorAll('.node.sim-active, .node.sim-failed').forEach((el) => el.classList.remove('sim-active', 'sim-failed'))
}

// Green (sim-active) means this node ran AND succeeded this tick — for
// Move, that means it actually moved/steered toward something (or the
// objective). Amber (sim-failed) means it was reached but returned failure
// (e.g. Attack with nothing in range) — reached, but had no effect, which
// reads very differently from "it did the thing."
function applySimHighlights(trace) {
  clearSimHighlights()
  for (const [id, status] of Object.entries(trace)) {
    const el = canvas.querySelector(`.node[data-id="${id}"]`)
    el?.classList.add(status === STATUS.FAILURE ? 'sim-failed' : 'sim-active')
  }
}

function simTick() {
  if (!simActive) return
  const now = performance.now()
  const dt = Math.min((now - simLastT) / 1000, 0.1)
  simLastT = now

  // Re-serialize the live node graph every tick (cheap — these trees are
  // small) so editing params/structure while simulating takes effect
  // immediately instead of needing a Save + reload.
  if (simPrimary?.alive) {
    const trace = {}
    runTree(rootId ? nodeToJson(rootId) : null, simPrimary, simWorld, now, dt, trace)
    applySimHighlights(trace)
  }
  for (const u of simOthers) {
    if (u.alive) runTree(treeForPlacedUnit(u), u, simWorld, now, dt)
  }
  simWorld.projectiles.update(dt, now)
  updateSimTargetLabel()
  drawSimCanvas()
  simRafId = requestAnimationFrame(simTick)
}

// The primary unit's own currentTarget (see Unit.js/blockLibrary.js's
// Acquire Nearest Enemy) — the actual live value its tree is reacting to
// this tick, not just "it's probably chasing whatever's closest."
function updateSimTargetLabel() {
  if (!simTargetLabel) return
  const target = simPrimary?.currentTarget
  if (!simPrimary?.alive) {
    simTargetLabel.textContent = 'Target: —'
  } else if (!target || !target.alive) {
    simTargetLabel.textContent = 'Target: none'
  } else {
    const teamLabel = target.team === TEAM.ALLY ? 'ally' : 'enemy'
    simTargetLabel.textContent = `Target: ${target.kind} (${teamLabel}, ${Math.round(target.hp)}/${target.maxHp} hp)`
  }
}

function worldToCanvas(x, z) {
  return {
    cx: ((x + SIM_HALF.x) / (2 * SIM_HALF.x)) * simCanvas.width,
    cy: ((z + SIM_HALF.z) / (2 * SIM_HALF.z)) * simCanvas.height,
  }
}

function canvasToWorld(cx, cy) {
  return {
    x: (cx / simCanvas.width) * 2 * SIM_HALF.x - SIM_HALF.x,
    z: (cy / simCanvas.height) * 2 * SIM_HALF.z - SIM_HALF.z,
  }
}

const SIM_TEAM_FILL = { [TEAM.ALLY]: '#5ad1ff', [TEAM.ENEMY]: '#ff5a5a' }
const SIM_KIND_RADIUS = { hero: 9, mob: 6, tower: 13, base: 16 }

function drawSimCanvas() {
  const ctx = simCtx
  ctx.clearRect(0, 0, simCanvas.width, simCanvas.height)
  ctx.fillStyle = '#5a6472'
  ctx.font = '10px system-ui'
  ctx.fillText('↑ enemy side', 6, 11)
  ctx.fillText('↓ ally side', 6, simCanvas.height - 5)

  // The primary unit's own currentTarget, drawn under everything else so
  // the unit/target circles still sit on top of the line's endpoints.
  const primaryTarget = simPrimary?.alive ? simPrimary.currentTarget : null
  if (primaryTarget?.alive) {
    const from = worldToCanvas(simPrimary.position.x, simPrimary.position.z)
    const to = worldToCanvas(primaryTarget.position.x, primaryTarget.position.z)
    ctx.beginPath()
    ctx.moveTo(from.cx, from.cy)
    ctx.lineTo(to.cx, to.cy)
    ctx.strokeStyle = '#3ddc73'
    ctx.lineWidth = 1.5
    ctx.setLineDash([4, 4])
    ctx.stroke()
    ctx.setLineDash([])
  }

  for (const u of simWorld.units) {
    if (!u.alive) continue
    const { cx, cy } = worldToCanvas(u.position.x, u.position.z)
    const r = SIM_KIND_RADIUS[u.kind] || 8

    const rangePx = (u.attackRange / (2 * SIM_HALF.x)) * simCanvas.width
    ctx.beginPath()
    ctx.arc(cx, cy, rangePx, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255,255,255,0.1)'
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = SIM_TEAM_FILL[u.team] || '#8fa0b8'
    ctx.fill()
    if (u === simSelected || u === simPrimary) {
      ctx.lineWidth = 2
      ctx.strokeStyle = u === simSelected ? '#ffcc33' : '#fff'
      ctx.stroke()
    }

    const hpFrac = Math.max(0, u.hp / u.maxHp)
    ctx.fillStyle = '#0c0f16'
    ctx.fillRect(cx - r, cy + r + 3, r * 2, 3)
    ctx.fillStyle = hpFrac > 0.3 ? '#3ddc73' : '#ff5a5a'
    ctx.fillRect(cx - r, cy + r + 3, r * 2 * hpFrac, 3)
  }
}

function simCanvasPoint(e) {
  const rect = simCanvas.getBoundingClientRect()
  return {
    cx: ((e.clientX - rect.left) / rect.width) * simCanvas.width,
    cy: ((e.clientY - rect.top) / rect.height) * simCanvas.height,
  }
}

simCanvas.addEventListener('pointerdown', (e) => {
  if (!simActive) return
  const { cx, cy } = simCanvasPoint(e)
  if (simArmedPreset) {
    const { x, z } = canvasToWorld(cx, cy)
    simOthers.push(new SimUnit(simArmedPreset, simPlaceTeam, x, z))
    rebuildSimWorldUnits()
    return
  }
  let picked = null
  let pickedDist = Infinity
  for (const u of simWorld.units) {
    if (!u.alive) continue
    const { cx: ux, cy: uy } = worldToCanvas(u.position.x, u.position.z)
    const d = Math.hypot(ux - cx, uy - cy)
    const r = (SIM_KIND_RADIUS[u.kind] || 8) + 4
    if (d <= r && d < pickedDist) {
      picked = u
      pickedDist = d
    }
  }
  simSelected = picked
  simDrag = picked
})
simCanvas.addEventListener('pointermove', (e) => {
  if (!simDrag) return
  const { cx, cy } = simCanvasPoint(e)
  const { x, z } = canvasToWorld(cx, cy)
  simDrag.position.x = Math.max(-SIM_HALF.x, Math.min(SIM_HALF.x, x))
  simDrag.position.z = Math.max(-SIM_HALF.z, Math.min(SIM_HALF.z, z))
})
window.addEventListener('pointerup', () => {
  simDrag = null
})

function updateSimTeamButtons() {
  simTeamAllyBtn.classList.toggle('active-ally', simPlaceTeam === TEAM.ALLY)
  simTeamEnemyBtn.classList.toggle('active-enemy', simPlaceTeam === TEAM.ENEMY)
}

function buildSimPalette() {
  simRoleSelect.innerHTML = ROLE_PRESETS.map((p) => `<option value="${p.id}">${p.label}</option>`).join('')
  simRoleSelect.addEventListener('change', () => {
    if (simActive) spawnPrimary(simRoleSelect.value)
  })
  for (const p of ROLE_PRESETS) {
    const btn = document.createElement('button')
    btn.className = 'palette-block sim-place'
    btn.style.cssText = 'width:auto;margin:0'
    btn.textContent = p.label
    btn.addEventListener('click', () => {
      simArmedPreset = simArmedPreset === p ? null : p
      simPlaceRow.querySelectorAll('.sim-place').forEach((b) => b.classList.remove('armed'))
      if (simArmedPreset) btn.classList.add('armed')
    })
    simPlaceRow.appendChild(btn)
  }
  simTeamAllyBtn.addEventListener('click', () => {
    simPlaceTeam = TEAM.ALLY
    updateSimTeamButtons()
  })
  simTeamEnemyBtn.addEventListener('click', () => {
    simPlaceTeam = TEAM.ENEMY
    updateSimTeamButtons()
  })
  updateSimTeamButtons()
  simClearBtn.addEventListener('click', () => {
    simOthers = []
    simSelected = null
    rebuildSimWorldUnits()
  })
  simRemoveBtn.addEventListener('click', () => {
    if (!simSelected || simSelected === simPrimary) return
    simOthers = simOthers.filter((u) => u !== simSelected)
    simSelected = null
    rebuildSimWorldUnits()
  })
  simStopBtn.addEventListener('click', stopSimulate)
  simulateBtn.addEventListener('click', () => {
    if (!simActive) startSimulate()
  })
}

// Match Sim lives on its own page now (match-sim.html / matchSimMain.js);
// the Unit Types header links to it.

buildSimPalette()
