import { BASE_Z, LANE_X, TOWER_Z, TEAM } from './config.js'

// Ground elevation for the playable arena — bases sit on a medium hill,
// towers on a small one, everything else (including the lanes themselves)
// is the flat valley floor. Used both to sculpt the visible ground/lane
// meshes and to sit anything that stands on the ground (towers, bases,
// mobs, valley decor) at the right height, so "on a hill" is a real place
// in the world instead of just a steeper-looking patch of texture.
// Kept well under Hero's ALTITUDE_MIN (config.js) so low-flying heroes
// never clip into a hill's peak.
export const BASE_HILL_RADIUS = 36
export const BASE_HILL_HEIGHT = 6
export const TOWER_HILL_RADIUS = 16
export const TOWER_HILL_HEIGHT = 3

function buildHills() {
  const hills = []
  for (const team of [TEAM.ALLY, TEAM.ENEMY]) {
    hills.push({ x: 0, z: BASE_Z[team], radius: BASE_HILL_RADIUS, height: BASE_HILL_HEIGHT })
    for (const towerZ of TOWER_Z[team]) {
      for (const x of LANE_X) {
        hills.push({ x, z: towerZ, radius: TOWER_HILL_RADIUS, height: TOWER_HILL_HEIGHT })
      }
    }
  }
  return hills
}

// One entry per base/tower — see createGround/createValleyDecor (visuals.js)
// for how the hill list doubles as a "stay off the hills" exclusion zone.
export const HILLS = buildHills()

// Raised-cosine bump: `height` at the center, 0 at/beyond `radius`, with
// zero slope at both ends so a hill blends into the flat valley floor
// instead of meeting it with a visible crease.
function bump(dist, radius, height) {
  if (dist >= radius) return 0
  return height * 0.5 * (1 + Math.cos((Math.PI * dist) / radius))
}

// Ground elevation at any (x, z) — the sum of every hill's contribution
// (0 away from all of them, i.e. the valley floor).
export function terrainHeightAt(x, z) {
  let height = 0
  for (const hill of HILLS) {
    height += bump(Math.hypot(x - hill.x, z - hill.z), hill.radius, hill.height)
  }
  return height
}
