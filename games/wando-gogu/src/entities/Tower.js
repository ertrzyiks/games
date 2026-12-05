import { Unit } from './Unit.js'
import { TOWER_STATS } from '../config.js'
import { createTowerMesh } from '../visuals.js'
import { attachHealthBar } from '../healthbar.js'
import { terrainHeightAt } from '../terrain.js'

export class Tower extends Unit {
  constructor(team, x, z, { guardedBy } = {}) {
    const mesh = createTowerMesh(team)
    mesh.position.x = x
    mesh.position.z = z
    // Towers stand on their own small hill (see terrain.js) — add its
    // height on top of createTowerMesh's baked-in lift rather than
    // replacing it, so the model's origin still sits where the old flat-
    // ground height expected.
    mesh.position.y += terrainHeightAt(x, z)
    super({
      team,
      kind: 'tower',
      hp: TOWER_STATS.hp,
      damage: TOWER_STATS.damage,
      attackRange: TOWER_STATS.attackRange,
      attackIntervalMs: TOWER_STATS.attackIntervalMs,
      aimMs: TOWER_STATS.aimMs,
      mesh,
    })
    attachHealthBar(this, 3.8)
    // The tower in front of this one (same lane, nearer the enemy) — while
    // it's alive, this one takes much less damage (see Unit.takeDamage,
    // config.js's TOWER_PROTECTED_DAMAGE_REDUCTION). null for the front-
    // most tower in a lane, which nothing guards.
    this.guardedBy = guardedBy || null
  }
}
