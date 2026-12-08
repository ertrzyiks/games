// The ground marker shown while the player holds a bomb key (an ability
// with `aim.kind === 'bomb'`, e.g. Strato Bomber's Carpet Bombs): a ring
// where the bomb lands, and for a bombing run a strip out to where its
// last bomb will. Drawn on top of the terrain so hills never hide it.
import * as THREE from 'three'

const COLOR = 0xffb347

function overlayMaterial(opacity) {
  return new THREE.MeshBasicMaterial({
    color: COLOR,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  })
}

export function createBombSight(scene) {
  const group = new THREE.Group()
  group.visible = false
  group.renderOrder = 10

  // Unit-sized meshes, scaled to each preview's radius.
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 64), overlayMaterial(0.9))
  ring.rotation.x = -Math.PI / 2
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), overlayMaterial(0.18))
  disc.rotation.x = -Math.PI / 2
  const cross = new THREE.Mesh(new THREE.PlaneGeometry(0.04, 0.5), overlayMaterial(0.9))
  cross.rotation.x = -Math.PI / 2
  const cross2 = cross.clone()
  cross2.rotation.z = Math.PI / 2
  const impact = new THREE.Group()
  impact.add(ring, disc, cross, cross2)

  // The run's footprint, a flat 1×1 plane stretched from start to end.
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), overlayMaterial(0.22))
  strip.rotation.order = 'YXZ'
  const endRing = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 64), overlayMaterial(0.5))
  endRing.rotation.x = -Math.PI / 2

  group.add(impact, strip, endRing)
  for (const m of [ring, disc, cross, cross2, strip, endRing]) m.renderOrder = 10
  scene.add(group)

  return {
    // `preview` is the ability's aim.preview() result, or null to hide.
    update(preview, now) {
      group.visible = !!preview
      if (!preview) return
      const { start, end, radius, wide } = preview
      const pulse = 1 + 0.06 * Math.sin(now / 90)
      impact.position.set(start.x, start.y + 0.3, start.z)
      impact.scale.setScalar(radius * pulse)

      const run = end && end.distanceTo(start) > 0.5
      strip.visible = run
      endRing.visible = run
      if (!run) return
      const dx = end.x - start.x
      const dz = end.z - start.z
      const length = Math.hypot(dx, dz)
      strip.position.set((start.x + end.x) / 2, (start.y + end.y) / 2 + 0.25, (start.z + end.z) / 2)
      // Lie flat (-90° about X), then turn so its long side runs start→end.
      strip.rotation.set(-Math.PI / 2, Math.atan2(dx, dz), 0)
      strip.scale.set(2 * (radius + wide), length, 1)
      endRing.position.set(end.x, end.y + 0.3, end.z)
      endRing.scale.setScalar(radius)
    },
  }
}
