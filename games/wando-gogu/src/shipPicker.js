import * as THREE from 'three'

// Start-of-match ship selection. Shows one card per ship (a spinning 3D
// preview + name + blurb) over the paused game and resolves with the
// chosen model family once the player taps a card (or presses 1/2/3).
//
// Uses its own small WebGL renderer, painted per card via scissor (one
// context for all previews, same trick as gallery.html), and disposes it on
// pick. While open, it swallows all keyboard input so game hotkeys (1 =
// rocket, B = shop, …) don't fire underneath.
export function pickShip(container, choices, team) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div')
    overlay.style.cssText =
      'position:absolute;inset:0;z-index:50;overflow-y:auto;background:rgba(8,12,22,0.94);' +
      'font-family:sans-serif;color:#fff;user-select:none;-webkit-user-select:none;touch-action:pan-y'
    const inner = document.createElement('div')
    inner.style.cssText =
      'min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
      'gap:14px;padding:16px'
    const title = document.createElement('div')
    title.textContent = 'Choose your ship'
    title.style.cssText = 'font-size:22px;font-weight:bold;letter-spacing:0.02em'
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;gap:12px;width:100%;max-width:820px'
    inner.append(title, row)
    overlay.appendChild(inner)

    const cards = choices.map((family, i) => {
      const card = document.createElement('button')
      card.style.cssText =
        'flex:1 1 220px;max-width:260px;padding:0;border-radius:12px;overflow:hidden;cursor:pointer;' +
        'background:#141d33;border:2px solid #3a4356;color:#fff;font:inherit;text-align:left;' +
        'transition:border-color 120ms,transform 120ms'
      const view = document.createElement('div')
      view.style.cssText = 'width:100%;aspect-ratio:16 / 10'
      const label = document.createElement('div')
      label.style.cssText = 'padding:8px 10px 10px;background:#161c28'
      const name = document.createElement('div')
      name.style.cssText = 'display:flex;justify-content:space-between;font-size:15px;font-weight:bold'
      name.innerHTML = '<span></span><span style="color:#8fa0b8;font-weight:normal;font-size:12px"></span>'
      name.children[0].textContent = family.name
      name.children[1].textContent = String(i + 1)
      const blurb = document.createElement('div')
      blurb.textContent = family.shipBlurb ?? family.blurb
      blurb.style.cssText = 'margin-top:3px;font-size:11px;line-height:1.35;color:#a9b6c8'
      label.append(name, blurb)
      card.append(view, label)
      card.addEventListener('pointerenter', () => (card.style.borderColor = '#5ad1ff'))
      card.addEventListener('pointerleave', () => (card.style.borderColor = '#3a4356'))
      card.addEventListener('click', () => choose(i))
      row.appendChild(card)
      return { view }
    })

    // --- previews -----------------------------------------------------------
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:51'
    overlay.appendChild(canvas)
    container.appendChild(overlay)

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setScissorTest(true)
    const scene = new THREE.Scene()
    // Same lights as the game (main.js), so the preview matches in-flight looks.
    scene.add(new THREE.AmbientLight(0xffffff, 0.7))
    const sun = new THREE.DirectionalLight(0xffffff, 0.8)
    sun.position.set(20, 40, 10)
    scene.add(sun)
    const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100)

    const models = choices.map((family) => {
      const model = family.fighter(team)
      model.position.set(0, 0, 0)
      scene.add(model)
      return model
    })
    const radius = Math.max(
      ...models.map((m) => new THREE.Box3().setFromObject(m).getBoundingSphere(new THREE.Sphere()).radius),
    )
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 0.95

    let yaw = Math.PI - 0.6 // front-left three-quarter view
    let running = true
    const clock = new THREE.Clock()
    function frame() {
      if (!running) return
      requestAnimationFrame(frame)
      yaw += clock.getDelta() * 0.6
      const W = canvas.clientWidth
      const H = canvas.clientHeight
      if (canvas.width !== Math.floor(W * renderer.getPixelRatio()) || canvas.height !== Math.floor(H * renderer.getPixelRatio())) {
        renderer.setSize(W, H, false)
      }
      renderer.setScissor(0, 0, W, H)
      renderer.setClearColor(0x000000, 0)
      renderer.clear()
      renderer.setClearColor(0x141d33, 1)
      cards.forEach(({ view }, i) => {
        const r = view.getBoundingClientRect()
        // Only the on-screen part (cards can scroll partly out on phones).
        const left = Math.max(0, r.left)
        const top = Math.max(0, r.top)
        const visW = Math.min(W, r.right) - left
        const visH = Math.min(H, r.bottom) - top
        if (visW <= 0 || visH <= 0) return
        models.forEach((m, j) => (m.visible = i === j))
        camera.aspect = r.width / r.height
        camera.position.set(Math.sin(yaw) * Math.cos(0.35) * dist, Math.sin(0.35) * dist, Math.cos(yaw) * Math.cos(0.35) * dist)
        camera.lookAt(0, 0, 0)
        camera.setViewOffset(r.width, r.height, left - r.left, top - r.top, visW, visH)
        camera.updateProjectionMatrix()
        const y = H - (top + visH)
        renderer.setViewport(left, y, visW, visH)
        renderer.setScissor(left, y, visW, visH)
        renderer.clear()
        renderer.render(scene, camera)
      })
    }
    requestAnimationFrame(frame)

    // --- keyboard: 1/2/3 pick; swallow everything else while open -----------
    function onKey(e) {
      e.stopImmediatePropagation()
      e.preventDefault()
      if (e.type === 'keydown') {
        const n = Number(e.key)
        if (n >= 1 && n <= choices.length) choose(n - 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)

    function choose(i) {
      if (!running) return
      running = false
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      // Geometries are this picker's own; materials are the shared cached
      // ones the game's units also use, so they must NOT be disposed.
      for (const m of models) m.traverse((o) => o.isMesh && o.geometry.dispose())
      renderer.dispose()
      renderer.forceContextLoss()
      overlay.remove()
      resolve(choices[i])
    }
  })
}
