import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createEffectsSystem } from '../src/effects.js'

// The live game runs on its own match clock (World.time), which starts at 0
// and need not match performance.now(). Effects must age their visuals on
// that same clock, or a visual spawned mid-tick would be judged against a
// different time base than the update that ages it.
function fakeScene() {
  const children = new Set()
  return { children, add: (m) => children.add(m), remove: (m) => children.delete(m) }
}

test('effects age their visuals on the clock they are given, not the wall clock', () => {
  const scene = fakeScene()
  let time = 5_000_000 // far from performance.now()
  const effects = createEffectsSystem(scene, () => time)

  effects.spawnExplosion(new THREE.Vector3())
  assert.equal(scene.children.size, 1)

  time += 100
  effects.update(time)
  assert.equal(scene.children.size, 1, 'still showing 100ms in')

  time += 400
  effects.update(time)
  assert.equal(scene.children.size, 0, 'gone once its 320ms are up')
})
