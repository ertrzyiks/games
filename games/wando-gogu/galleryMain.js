import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { TEAM } from './src/config.js'
import { createCreepMesh, createPlayerShipMesh, createTowerMesh, createBaseMesh } from './src/visuals.js'
import { triangleCount } from './src/models/common.js'
import * as armor from './src/models/armor.js'
import * as sleek from './src/models/sleek.js'
import * as drone from './src/models/drone.js'

// Dev-only preview page for prototype unit models (see src/models/). Not
// part of the game build — like editor.html, it's only served by the dev
// server. "Current" wraps the meshes the game actually uses today
// (visuals.js), so the before/after comparison stays honest as either side
// changes.

const CURRENT = {
  id: 'current',
  name: 'Current',
  blurb: 'What the game ships today — primitive boxes/cylinders.',
  creep: createCreepMesh,
  fighter: createPlayerShipMesh,
  tower: createTowerMesh,
  base: createBaseMesh,
}
const FAMILIES = [CURRENT, armor, sleek, drone]

const UNIT_TYPES = [
  { key: 'creep', label: 'Mob', note: 'lane unit, waves of 10' },
  { key: 'fighter', label: 'Fighter', note: 'player + enemy ace' },
  { key: 'tower', label: 'Tower', note: '2 per side' },
  { key: 'base', label: 'Base', note: '1 per side' },
]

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
    card.className = 'card' + (f === CURRENT ? ' before' : '')
    card.dataset.family = f.id
    card.dataset.type = type.key
    card.innerHTML = '<div class="title"><span></span><span class="tag"></span></div><div class="view"></div><div class="meta"></div>'
    card.querySelector('.title span').textContent = f.name
    card.querySelector('.tag').textContent = f === CURRENT ? 'BEFORE' : 'PROTOTYPE'
    row.appendChild(card)
  }
  section.appendChild(row)
  rowsEl.appendChild(section)
}

function buildModels() {
  for (const c of cards) scene.remove(c.model)
  cards = []
  for (const type of UNIT_TYPES) {
    const rowCards = []
    for (const f of FAMILIES) {
      const card = document.querySelector(`.card[data-family="${f.id}"][data-type="${type.key}"]`)
      const model = f[type.key](state.team)
      scene.add(model)
      model.updateMatrixWorld(true)
      const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere())
      card.querySelector('.meta').textContent = `${triangleCount(model).toLocaleString()} triangles`
      rowCards.push({ view: card.querySelector('.view'), model, center: sphere.center, radius: sphere.radius })
    }
    // One camera distance per row (the biggest model's), so sizes compare.
    const rowRadius = Math.max(...rowCards.map((c) => c.radius))
    for (const c of rowCards) c.rowRadius = rowRadius
    cards.push(...rowCards)
  }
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
