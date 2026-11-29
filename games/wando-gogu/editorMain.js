// AI decision-tree editor (dev tool — see vite.config.js's aiTreesApiPlugin
// for the dev-server API this talks to, and .scratch/wando-gogu-arts/
// issues/09-ai-decision-trees.md for the overall design). A drag-and-drop
// node graph: nodes are positioned boxes, a node's top "in" port is dragged
// onto another node to make that the parent (appends to its children
// array). Composite node types (sequence/selector/all) can have any number
// of children, evaluated in array order — see src/aiTrees/interpreter.js.
import { BLOCK_CATALOG } from './src/aiTrees/blockLibrary.js'

const BLOCKS_BY_ID = Object.fromEntries(BLOCK_CATALOG.map((b) => [b.id, b]))

let nodes = new Map() // id -> { id, type, block, params, children: [id...], x, y }
let rootId = null
let currentTreeId = null
let currentTreeName = ''
let nextId = 1

const canvas = document.getElementById('canvas')
const wiresSvg = document.getElementById('wires')
const statusEl = document.getElementById('status')
const treeSelect = document.getElementById('tree-select')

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

function addNode(blockId, x, y) {
  const def = BLOCKS_BY_ID[blockId]
  if (!def) return
  const id = freshId()
  const params = {}
  for (const p of def.params) params[p.key] = p.default
  const node = { id, type: def.kind === 'composite' ? blockId : def.kind, block: def.kind === 'composite' ? null : blockId, params, children: [], x, y }
  nodes.set(id, node)
  if (!rootId) rootId = id
  renderAll()
  return id
}

function findParent(id) {
  for (const node of nodes.values()) {
    if (node.children.includes(id)) return node
  }
  return null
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

  rootId = data.root ? walk(data.root) : null
  // Simple auto-layout for any node the saved layout didn't cover (e.g. a
  // tree saved before layout existed, or hand-written starter JSON).
  autoLayoutMissing()
  currentTreeId = data.id
  currentTreeName = data.name
  renderAll()
}

function autoLayoutMissing() {
  if (!rootId) return
  const seen = new Set()
  function place(id, depth, slot) {
    if (seen.has(id)) return
    seen.add(id)
    const node = nodes.get(id)
    if (node.x === undefined || node.x === null || (node.x === 80 && node.y === 80 && depth > 0)) {
      node.x = 60 + depth * 230
      node.y = 40 + slot * 120
    }
    node.children.forEach((childId, i) => place(childId, depth + 1, slot + i * 0.001 + i))
  }
  place(rootId, 0, 0)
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

function renderNode(node) {
  const def = BLOCKS_BY_ID[node.type] || BLOCKS_BY_ID[node.block]
  const el = document.createElement('div')
  el.className = `node kind-${def?.kind || 'composite'}${node.id === rootId ? ' root' : ''}`
  el.style.left = `${node.x}px`
  el.style.top = `${node.y}px`
  el.dataset.id = node.id

  const label = document.createElement('div')
  label.className = 'label'
  label.textContent = (node.id === rootId ? '★ ' : '') + (def ? def.label : node.type)
  if (def?.description) {
    const info = document.createElement('span')
    info.className = 'info-icon'
    info.textContent = 'ⓘ' // ⓘ
    attachTooltip(info, def.description)
    label.appendChild(info)
  }
  el.appendChild(label)

  for (const paramDef of def?.params || []) {
    const wrap = document.createElement('div')
    wrap.innerHTML = paramFieldHtml(node, paramDef)
    const field = wrap.firstElementChild
    field.querySelector('[data-param]').addEventListener('change', (e) => {
      node.params[paramDef.key] = paramDef.type === 'select' ? e.target.value : Number(e.target.value) || e.target.value
    })
    el.appendChild(field)
  }

  const delBtn = document.createElement('button')
  delBtn.className = 'delete-btn'
  delBtn.textContent = '×'
  delBtn.title = 'Delete this node and its subtree'
  delBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
  delBtn.addEventListener('click', () => deleteSubtree(node.id))
  el.appendChild(delBtn)

  const addBtn = document.createElement('button')
  addBtn.className = 'delete-btn'
  addBtn.style.cssText = 'right:22px;background:#3ddc73'
  addBtn.textContent = '+'
  addBtn.title = 'Insert a new node right after this one'
  addBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
  addBtn.addEventListener('click', (e) => openBlockPicker(e, node.id))
  el.appendChild(addBtn)

  if (node.id !== rootId) {
    const inPort = document.createElement('div')
    inPort.className = 'port in'
    inPort.title = 'Drag onto another node to make it this node\'s parent'
    inPort.addEventListener('pointerdown', (e) => startConnectionDrag(e, node.id))
    el.appendChild(inPort)
  }
  const rootBtn = document.createElement('button')
  rootBtn.className = 'palette-block'
  rootBtn.style.cssText = 'margin-top:6px;padding:3px 6px;font-size:10px'
  rootBtn.textContent = node.id === rootId ? 'Is Root' : 'Set As Root'
  rootBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
  rootBtn.addEventListener('click', () => {
    rootId = node.id
    renderAll()
  })
  el.appendChild(rootBtn)

  el.addEventListener('pointerdown', (e) => startNodeDrag(e, node.id))
  canvas.appendChild(el)
}

function renderWires() {
  wiresSvg.innerHTML = ''
  for (const node of nodes.values()) {
    for (const childId of node.children) {
      const child = nodes.get(childId)
      if (!child) continue
      const x1 = node.x + 95
      const y1 = node.y + 54
      const x2 = child.x + 95
      const y2 = child.y
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      const midY = (y1 + y2) / 2
      line.setAttribute('d', `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`)
      line.setAttribute('stroke', '#5ad1ff')
      line.setAttribute('stroke-width', '2')
      line.setAttribute('fill', 'none')
      wiresSvg.appendChild(line)
    }
  }
}

function deleteSubtree(id) {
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
  if (toDelete.has(rootId)) rootId = nodes.keys().next().value || null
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

async function refreshTreeList(selectId) {
  const list = await fetch('/api/ai-trees').then((r) => r.json())
  treeSelect.innerHTML = list.map((t) => `<option value="${t.id}">${t.name}</option>`).join('')
  if (selectId) treeSelect.value = selectId
  return list
}

async function loadTree(id) {
  const data = await fetch(`/api/ai-trees/${id}`).then((r) => r.json())
  loadTreeFromJson(data)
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

async function newTree() {
  const name = prompt('Tree name?')
  if (!name) return
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
  nodes = new Map()
  rootId = null
  nextId = 1
  currentTreeId = id
  currentTreeName = name
  await fetch(`/api/ai-trees/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, name, root: null, layout: {} }),
  })
  await refreshTreeList(id)
  renderAll()
  setStatus(`Created "${name}" — add a root node from the palette`)
}

// --- Assignments panel -----------------------------------------------

async function buildAssignmentsPanel(treeList) {
  const panel = document.getElementById('assignments-panel')
  const assignments = await fetch('/api/ai-assignments').then((r) => r.json())
  panel.innerHTML = ''
  for (const unitType of Object.keys(assignments)) {
    const wrap = document.createElement('label')
    wrap.style.cssText = 'display:flex;align-items:center;gap:6px'
    wrap.textContent = unitType
    const select = document.createElement('select')
    select.innerHTML = treeList.map((t) => `<option value="${t.id}">${t.name}</option>`).join('')
    select.value = assignments[unitType]
    select.addEventListener('change', async () => {
      assignments[unitType] = select.value
      await fetch('/api/ai-assignments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(assignments),
      })
      setStatus(`Assigned "${unitType}" -> ${select.value}`)
    })
    wrap.appendChild(select)
    panel.appendChild(wrap)
  }
}

// --- Wire up -----------------------------------------------------------

buildPalette()
document.getElementById('save-tree-btn').addEventListener('click', saveTree)
document.getElementById('new-tree-btn').addEventListener('click', () => newTree().then(() => buildAssignmentsPanel(treeSelect ? Array.from(treeSelect.options).map((o) => ({ id: o.value, name: o.textContent })) : [])))
treeSelect.addEventListener('change', () => loadTree(treeSelect.value))

refreshTreeList().then(async (list) => {
  if (list.length) {
    await loadTree(list[0].id)
  }
  await buildAssignmentsPanel(list)
})

window.__editorDebug = {
  getNodes: () => nodes,
  nodeToJson: () => (rootId ? nodeToJson(rootId) : null),
  getRootId: () => rootId,
  addNode,
}
