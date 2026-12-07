import { random } from '../rng.js'
import * as THREE from 'three'
import { Unit } from './Unit.js'
import { MOB_STATS, BASE_Z, LANE_WIDTH, LANE_X, LANE_BRANCH_DIST, otherTeam } from '../config.js'
import { createMobMesh } from '../visuals.js'
import { attachHealthBar } from '../healthbar.js'
import { terrainHeightAt } from '../terrain.js'

// Land-only lane unit — see .scratch/wando-gogu-arts/issues/03-creeps.md. Locked
// to a fixed X offset (its lane line, `laneX`) so a wave stays readable as a
// line, unlike heroes which can move freely in X.
export class Mob extends Unit {
  // `laneX` is the line it marches along; it may spawn off it (e.g. at the
  // base, x=0, for a side lane) and walks onto it first.
  constructor(team, spawnX, spawnZ, laneX = spawnX) {
    const mesh = createMobMesh(team)
    mesh.position.set(spawnX, mesh.position.y, spawnZ)
    super({
      team,
      kind: 'mob',
      hp: MOB_STATS.hp,
      damage: MOB_STATS.damage,
      attackRange: MOB_STATS.attackRange,
      attackIntervalMs: MOB_STATS.attackIntervalMs,
      speed: MOB_STATS.speed,
      mesh,
    })
    this.laneX = laneX
    // The flat lift createMobMesh baked into the mesh's local y, captured
    // before followTerrain starts stacking terrain height on top of it —
    // towers/bases on a hill get this added once at construction (they
    // never move), but a mob marches through hilly ground on its way to
    // one, so it needs re-applying every tick (see World.update).
    this.groundLift = mesh.position.y
    this.followTerrain()
    attachHealthBar(this, 0.9)
  }

  followTerrain() {
    this.position.y = this.groundLift + terrainHeightAt(this.position.x, this.position.z)
  }

  // Three legs, so side-lane mobs don't cut diagonally across the map from
  // their (central) base: out from their own base onto the lane line
  // (LANE_BRANCH_DIST out), down the lane to the same distance short of the
  // enemy base, then in to that base. For the middle lane (laneX ~ 0) this
  // reduces to the original straight line.
  getAdvanceTarget() {
    const ownZ = BASE_Z[this.team]
    const enemyZ = BASE_Z[otherTeam(this.team)]
    const forward = Math.sign(enemyZ - ownZ)
    const { x, z } = this.position
    const progress = (z - ownZ) * forward // distance travelled from own base
    const entryZ = ownZ + forward * LANE_BRANCH_DIST
    const exitZ = enemyZ - forward * LANE_BRANCH_DIST
    if (progress < LANE_BRANCH_DIST - 0.5 && Math.abs(x - this.laneX) > 1) {
      return new THREE.Vector3(this.laneX, 0, entryZ)
    }
    if ((exitZ - z) * forward > 0.5) return new THREE.Vector3(this.laneX, 0, exitZ)
    return new THREE.Vector3(0, 0, enemyZ)
  }
}

// A marching line within lane `lane` (index into LANE_X), jittered sideways
// so a wave doesn't walk single file.
export function randomLaneX(lane = 1) {
  return LANE_X[lane] + (random() - 0.5) * (LANE_WIDTH * 0.6)
}
