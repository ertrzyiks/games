// Scores a batch of src/aiTrees/matchSim.js simulateMatch() results against
// one profile category's own stated success criterion (see
// scripts/build-profile-trees.js's CATEGORY_DESCRIPTION) — used by
// scripts/evaluate-profile.js (CLI) and the /api/evaluate-profile server
// endpoint (vite.config.js) to turn a batch of matches into the single
// number a training log entry tracks over time.
//
// `team` is whichever side the profile under test was assigned to (always
// 'ally' in this system's own evaluation harness, which always puts the
// profile on ally and a fixed baseline lineup on enemy — see
// scripts/evaluate-profile.js).
export const CATEGORIES = ['defensive', 'offensive', 'objective']

// defensive: towers survived, as a fraction of the 6 a full 3-lane map
// has (or whatever `towersTotal` the match was actually run with — see
// matchSim.js's towersPerLane/laneIndices options) — 1.0 means every own
// tower was still standing at the end, every match, on average.
// offensive: raw kills per match -- unbounded, so this one isn't a 0..1
// fraction like the other two; compare it across training log entries for
// the same profile/opponent/match-count, not against an absolute scale.
// objective: win rate (wins / matches) -- the only one that's literally
// "did this profile cause a match to actually be won."
export function computeFitness(category, results, team = 'ally', towersTotal = 6) {
  if (results.length === 0) return 0
  if (category === 'defensive') {
    return average(results.map((r) => r.towersStanding[team] / towersTotal))
  }
  if (category === 'offensive') {
    return average(results.map((r) => r.kills[team].total))
  }
  if (category === 'objective') {
    return results.filter((r) => r.winner === team).length / results.length
  }
  throw new Error(`Unknown fitness category "${category}"`)
}

function average(values) {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}
