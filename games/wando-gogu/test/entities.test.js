import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Hero } from '../src/entities/Hero.js'
import { Mob } from '../src/entities/Mob.js'
import { HIT_SPHERE, HERO_ROLES, TEAM } from '../src/config.js'
import { createPlayerShipMesh, SHIP_CHOICES } from '../src/visuals.js'

test('hit spheres come from config, not from the model', () => {
  const hero = new Hero(HERO_ROLES.VANGUARD, TEAM.ALLY, 0, 0)
  assert.equal(hero.hitRadius, HIT_SPHERE.hero.radius)
  // Swapping the model (ship picker, gallery reload) leaves the hitbox alone.
  hero.mesh = createPlayerShipMesh(TEAM.ALLY, SHIP_CHOICES[SHIP_CHOICES.length - 1])
  assert.equal(hero.hitRadius, HIT_SPHERE.hero.radius)
})

test('a unit owns its position and the mesh follows only on sync', () => {
  const mob = new Mob(TEAM.ALLY, 3, 4)
  mob.position.x = 10
  assert.notEqual(mob.mesh.position.x, 10)
  mob.syncMesh()
  assert.equal(mob.mesh.position.x, 10)
})
