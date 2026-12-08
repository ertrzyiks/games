import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { TEAM } from './src/config.js'
import { triangleCount } from './src/models/common.js'
import * as armor from './src/models/armor.js'
import * as sleek from './src/models/sleek.js'
import * as drone from './src/models/drone.js'
import * as wedge from './src/models/wedge.js'
import * as spidr from './src/models/spidr.js'
import * as brute from './src/models/brute.js'
import { NEW_SHIPS } from './src/models/ships/index.js'

// Dev-only preview page for unit model families (see src/models/). Not
// part of the game build — like editor.html, it's only served by the dev
// server. Which family is "in game" for each unit type is data now (see
// src/modelAssignments.json via visuals.js's familyFor), not a hardcoded
// constant — fetched below and editable right from this page: click a
// card's "Use this" to make it the effective family for that row's unit
// type. Every family's fighter is also one of the player's own ship
// choices at the start of a match, independent of whichever is effective
// here (that's a per-match player choice, not an assignment).
const FAMILIES = [armor, sleek, drone, wedge, spidr, brute]
let modelAssignments = {}

// Hero ship models (src/models/ships/) — fighter-only, not wired into the
// ship picker yet. Shown in their own row below the family rows (plain
// gallery.html only, not the editor's embed), with any escort drone a ship
// exports (wingman's `hornet`) right after it, in the same row so its size
// relative to the ships is true.
const HERO_MODELS = NEW_SHIPS.flatMap((s) => [
  { key: s.id, name: s.name, tag: s.archetype, blurb: s.shipBlurb, build: s.fighter },
  ...(s.hornet
    ? [{ key: `${s.id}-hornet`, name: `${s.name} — Hornet`, tag: 'escort drone', blurb: 'Escort drone that flies in formation beside the carrier.', build: s.hornet }]
    : []),
])

const ALL_UNIT_TYPES = [
  { key: 'mob', label: 'Mob', note: 'lane unit, waves of 10' },
  { key: 'fighter', label: 'Fighter', note: 'player + enemy ace' },
  { key: 'tower', label: 'Tower', note: '2 per side' },
  { key: 'base', label: 'Base', note: '1 per side' },
]
// ?embed=1&type=<key> (editor.html's unit-profile Model section, in an
// iframe — see editorMain.js's renderUnitProfileModel) renders only that
// one row, with the page's own chrome stripped by gallery.html's
// body.embed CSS; plain gallery.html (or ?type= without embed, used by
// nothing currently but kept working) still renders every row.
const params = new URLSearchParams(location.search)
const isEmbed = params.get('embed') === '1'
const embedType = params.get('type')
if (isEmbed) document.body.classList.add('embed')
const UNIT_TYPES = isEmbed && embedType ? ALL_UNIT_TYPES.filter((t) => t.key === embedType) : ALL_UNIT_TYPES

// --- renderer: one canvas, painted per card via scissor --------------------
const canvas = document.getElementById('gl')
const headerEl = document.querySelector('header')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setScissorTest(true)

const scene = new THREE.Scene()
const SKY = new THREE.Color(0x141d33) // the game's current sky color

// "Game" = exactly main.js's lights (no env map) so previews don't flatter
// the models; "Studio" adds an environment map for judging shape/material.
const ambient = new THREE.AmbientLight(0xffffff, 0.7)
const sun = new THREE.DirectionalLight(0xffffff, 0.8)
sun.position.set(20, 40, 10)
scene.add(ambient, sun)
const pmrem = new THREE.PMREMGenerator(renderer)
const studioEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture

const grid = new THREE.GridHelper(16, 16, 0x51607a, 0x2c3850)
scene.add(grid)
const floor = new THREE.Mesh(
  new THREE.CircleGeometry(8, 48).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x1b2438, roughness: 1 }),
)
floor.position.y = -0.01
scene.add(floor)

const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 200)

// --- state ------------------------------------------------------------------
const state = { team: TEAM.ALLY, light: 'game', spin: true, yaw: Math.PI - 0.7, pitch: 0.42 } // front-left 3/4 view
let cards = [] // { view, model, center, radius, rowRadius }

// --- page build ---------------------------------------------------------------
const legend = document.getElementById('legend')
for (const f of FAMILIES) {
  const el = document.createElement('div')
  el.innerHTML = `<b></b> — <span></span>`
  el.querySelector('b').textContent = f.name
  el.querySelector('span').textContent = f.blurb
  legend.appendChild(el)
}

const rowsEl = document.getElementById('rows')
for (const type of UNIT_TYPES) {
  const section = document.createElement('section')
  section.dataset.type = type.key // scroll target for ?type= (see jumpToType below)
  const h2 = document.createElement('h2')
  h2.textContent = `${type.label} `
  const small = document.createElement('small')
  small.textContent = `— ${type.note}`
  h2.appendChild(small)
  section.appendChild(h2)
  const row = document.createElement('div')
  row.className = 'row'
  for (const f of FAMILIES) {
    const card = document.createElement('div')
    card.className = 'card'
    card.dataset.family = f.id
    card.dataset.type = type.key
    card.innerHTML =
      '<div class="title"><span></span><span class="tag"></span></div>' +
      '<div class="actions"><button class="use-btn">Use this</button><button class="iterate-btn">✎ New iteration</button></div>' +
      '<div class="view"></div><div class="meta"></div>'
    card.querySelector('.title span').textContent = f.name
    card.querySelector('.use-btn').addEventListener('click', () => setEffective(type.key, f.id))
    card.querySelector('.iterate-btn').addEventListener('click', () => openIteratePrompt(f, type))
    row.appendChild(card)
  }
  section.appendChild(row)
  rowsEl.appendChild(section)
}

if (!isEmbed) {
  const section = document.createElement('section')
  section.dataset.type = 'heroes'
  const h2 = document.createElement('h2')
  h2.textContent = 'Hero ships '
  const small = document.createElement('small')
  small.textContent = '— new fighter models, not in the ship picker yet'
  h2.appendChild(small)
  section.appendChild(h2)
  const row = document.createElement('div')
  row.className = 'row'
  for (const h of HERO_MODELS) {
    const card = document.createElement('div')
    card.className = 'card'
    card.dataset.hero = h.key
    card.innerHTML = '<div class="title"><span></span><span class="tag"></span></div><div class="view"></div><div class="meta"></div><div class="blurb"></div>'
    card.querySelector('.title span').textContent = h.name
    card.querySelector('.tag').textContent = h.tag.toUpperCase()
    card.querySelector('.blurb').textContent = h.blurb
    row.appendChild(card)
  }
  section.appendChild(row)
  rowsEl.appendChild(section)
}

// Updates every card's "IN GAME"/"SHIP CHOICE"/"PROTOTYPE" tag and "Use
// this" button purely from `modelAssignments` — a cheap DOM-only pass, no
// need to touch the WebGL models (see buildModels) just because which one
// is effective changed.
function refreshCardTags() {
  for (const type of UNIT_TYPES) {
    for (const f of FAMILIES) {
      const card = document.querySelector(`.card[data-family="${f.id}"][data-type="${type.key}"]`)
      if (!card) continue
      const isEffective = modelAssignments[type.key] === f.id
      card.classList.toggle('in-game', isEffective)
      card.querySelector('.tag').textContent = isEffective ? 'IN GAME' : type.key === 'fighter' ? 'SHIP CHOICE' : 'PROTOTYPE'
      card.querySelector('.use-btn').style.display = isEffective ? 'none' : ''
    }
  }
}

async function setEffective(typeKey, familyId) {
  modelAssignments[typeKey] = familyId
  refreshCardTags()
  await fetch('/api/model-assignments', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(modelAssignments),
  })
}

// Jumps to one section when opened as gallery.html?type=mob (editor.html's
// per-unit-type Model section links here instead of duplicating this
// page's own live-preview rendering).
// Also scrolls to the section for a plain gallery.html?type=mob link
// (not embedded) -- harmless no-op in embed mode, since that's already
// the only section rendered.
function jumpToType() {
  if (!embedType) return
  document.querySelector(`section[data-type="${embedType}"]`)?.scrollIntoView()
}

// --- "New iteration" prompt (hands off to an actual Claude session rather
// than attempting a from-scratch in-browser model editor) -----------------
const iterateOverlay = document.getElementById('iterate-overlay')
const iterateTextarea = document.getElementById('iterate-textarea')
const iterateCopyBtn = document.getElementById('iterate-copy-btn')
const iterateCloseBtn = document.getElementById('iterate-close-btn')

function openIteratePrompt(family, type) {
  iterateTextarea.value = `Create a new model family for Wando & Gogu's src/models/ (see src/models/${family.id}.js for the shape to match: exports id/name/blurb plus mob(team)/fighter(team)/tower(team)/base(team), built with the shared helpers in src/models/common.js). Base it on "${family.name}" (${family.blurb}) but for the ${type.label} silhouette specifically: [describe what should change — style, materials, silhouette]. Give the new family its own id/name/blurb, add it to gallery.html/galleryMain.js's FAMILIES list and src/visuals.js's FAMILIES_BY_ID, then open gallery.html to compare it before making it effective for any unit type.`
  iterateOverlay.classList.add('open')
  iterateTextarea.focus()
  iterateTextarea.select()
}
iterateCopyBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(iterateTextarea.value)
  iterateCopyBtn.textContent = 'Copied ✓'
  setTimeout(() => (iterateCopyBtn.textContent = 'Copy'), 1200)
})
iterateCloseBtn.addEventListener('click', () => iterateOverlay.classList.remove('open'))

function buildModels() {
  for (const c of cards) scene.remove(c.model)
  cards = []
  for (const type of UNIT_TYPES) {
    const rowCards = []
    for (const f of FAMILIES) {
      const card = document.querySelector(`.card[data-family="${f.id}"][data-type="${type.key}"]`)
      rowCards.push(placeModel(f[type.key](state.team), card))
    }
    addRow(rowCards)
  }
  if (!isEmbed) {
    addRow(
      HERO_MODELS.map((h) => {
        const card = document.querySelector(`.card[data-hero="${h.key}"]`)
        return placeModel(h.build(state.team), card)
      }),
    )
  }
}

function placeModel(model, card) {
  scene.add(model)
  model.updateMatrixWorld(true)
  const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere())
  card.querySelector('.meta').textContent = `${triangleCount(model).toLocaleString()} triangles`
  return { view: card.querySelector('.view'), model, center: sphere.center, radius: sphere.radius }
}

// One camera distance per row (the biggest model's), so sizes compare.
function addRow(rowCards) {
  const rowRadius = Math.max(...rowCards.map((c) => c.radius))
  for (const c of rowCards) c.rowRadius = rowRadius
  cards.push(...rowCards)
}

// --- controls -----------------------------------------------------------------
function segToggle(id, attr, onPick) {
  const wrap = document.getElementById(id)
  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest('button')
    if (!btn) return
    for (const b of wrap.querySelectorAll('button')) b.classList.toggle('on', b === btn)
    onPick(btn.dataset[attr])
  })
}
segToggle('team-toggle', 'team', (team) => {
  state.team = team
  buildModels()
})
segToggle('light-toggle', 'light', (light) => {
  state.light = light
  scene.environment = light === 'studio' ? studioEnv : null
  ambient.intensity = light === 'studio' ? 0.25 : 0.7
})
const spinBtn = document.getElementById('spin-toggle')
spinBtn.addEventListener('click', () => {
  state.spin = !state.spin
  spinBtn.classList.toggle('on', state.spin)
})

// Dragging any view turns every model (shared angle for fair comparison).
let drag = null
document.addEventListener('pointerdown', (e) => {
  if (!e.target.classList.contains('view')) return
  drag = { x: e.clientX, y: e.clientY, id: e.pointerId }
  e.target.setPointerCapture(e.pointerId)
})
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  state.yaw -= (e.clientX - drag.x) * 0.01
  state.pitch = THREE.MathUtils.clamp(state.pitch + (e.clientY - drag.y) * 0.008, -0.1, 1.3)
  drag.x = e.clientX
  drag.y = e.clientY
})
const endDrag = (e) => {
  if (drag && e.pointerId === drag.id) drag = null
}
document.addEventListener('pointerup', endDrag)
document.addEventListener('pointercancel', endDrag)

// --- render loop ----------------------------------------------------------------
function resize() {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false)
  }
}

const clock = new THREE.Clock()
function frame() {
  const dt = clock.getDelta()
  if (state.spin && !drag) state.yaw += dt * 0.45
  resize()
  const H = canvas.clientHeight
  const W = canvas.clientWidth
  // The canvas is layered above the sticky header, so never paint under it.
  const headerBottom = Math.max(0, headerEl.getBoundingClientRect().bottom)
  renderer.setScissor(0, 0, W, H)
  renderer.setClearColor(0x000000, 0)
  renderer.clear()
  renderer.setClearColor(SKY, 1)

  for (const c of cards) {
    const r = c.view.getBoundingClientRect()
    if (r.bottom <= headerBottom || r.top >= H || r.right <= 0 || r.left >= W || r.width === 0) continue
    for (const o of cards) o.model.visible = o === c
    // Grid/floor track the model so it's centered on its own ground spot.
    grid.position.set(c.center.x, 0, c.center.z)
    floor.position.set(c.center.x, -0.01, c.center.z)

    const dist = (c.rowRadius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.05
    camera.aspect = r.width / r.height
    camera.position.set(
      c.center.x + Math.sin(state.yaw) * Math.cos(state.pitch) * dist,
      c.center.y + Math.sin(state.pitch) * dist,
      c.center.z + Math.cos(state.yaw) * Math.cos(state.pitch) * dist,
    )
    camera.lookAt(c.center)

    // Only draw the on-screen part of a card that's partly scrolled out:
    // an off-canvas viewport is mishandled by some GL implementations, so
    // clip the rect to the canvas and shift the projection to match.
    const left = Math.max(0, r.left)
    const top = Math.max(headerBottom, r.top)
    const visW = Math.min(W, r.right) - left
    const visH = Math.min(H, r.bottom) - top
    camera.setViewOffset(r.width, r.height, left - r.left, top - r.top, visW, visH)
    camera.updateProjectionMatrix()
    const y = H - (top + visH)
    renderer.setViewport(left, y, visW, visH)
    renderer.setScissor(left, y, visW, visH)
    renderer.clear()
    renderer.render(scene, camera)
  }
  requestAnimationFrame(frame)
}

buildModels()
requestAnimationFrame(frame)

fetch('/api/model-assignments')
  .then((r) => r.json())
  .then((data) => {
    modelAssignments = data
    refreshCardTags()
    jumpToType()
  })
