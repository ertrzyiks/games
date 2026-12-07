// Dev-only in-game AI debug mode (hud's "🔍 AI Debug" item, DEV-gated
// there) — spectate instead of piloting: the player holds still and can't
// fire (see `active`, which feeds main.js's isFrozen), and clicking any
// mob/tower/hero watches that unit's decision tree evaluate live, against
// the real running match. editor.html's Simulate mode covers testing a
// tree in a sandbox; this is for bugs that only show up in a full match.
import * as THREE from 'three'

export function createAiDebugMode({ world, hero, hud, camera, canvas }) {
  let active = false
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()

  const renderSelected = () => {
    if (active && world.debugUnit) hud.renderDebugUnit(world.debugUnit, world.treeFor(world.debugUnit), world.debugTrace)
  }

  if (hud.debugButton) {
    hud.debugButton.addEventListener('pointerdown', () => {
      active = !active
      hud.setDebugPanelVisible(active)
      hud.setDevItemActive(hud.debugButton, active)
      world.setDebugUnit(null)
      // She's frozen and can't dodge while spectating — without this she'd
      // get farmed by whatever's still fighting nearby.
      hero.invulnerable = active
      if (active) hud.renderDebugUnit(null, null, {})
    })

    canvas.addEventListener('pointerdown', (e) => {
      if (!active) return
      const rect = canvas.getBoundingClientRect()
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      let closest = null
      let closestDist = Infinity
      for (const unit of world.allAlive()) {
        if (unit.isPlayer) continue // piloted, not tree-driven
        const hits = raycaster.intersectObject(unit.mesh, true)
        if (hits.length && hits[0].distance < closestDist) {
          closestDist = hits[0].distance
          closest = unit
        }
      }
      world.setDebugUnit(closest)
      hud.renderDebugUnit(closest, closest ? world.treeFor(closest) : null, world.debugTrace)
    })
  }

  // Live refetch of every dev-editable JSON (World.reloadGameData) — those
  // writes are excluded from Vite's watcher, so this is the manual way to
  // pull a saved change in without losing the running match.
  if (hud.refreshDataButton) {
    hud.refreshDataButton.addEventListener('pointerdown', async () => {
      const label = hud.refreshDataButton.textContent
      await world.reloadGameData()
      renderSelected() // the watched unit's tree may have changed
      hud.refreshDataButton.textContent = '✓ Refreshed'
      setTimeout(() => {
        hud.refreshDataButton.textContent = label
      }, 800)
    })
  }

  return {
    get active() {
      return active
    },
    // Re-render every frame so the selected unit's trace stays live.
    update: renderSelected,
  }
}
