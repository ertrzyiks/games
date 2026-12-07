// Runs matchSim.js's simulateMatch() off the editor's main thread, so a
// batch of (potentially slow — each match can simulate several minutes of
// in-game time) matches never freezes editor.html's UI. Loaded via
// `new Worker(new URL('./matchSim.worker.js', import.meta.url), { type:
// 'module' })` — see matchSimMain.js's runBatch. Nothing in matchSim.js's
// own dependency chain (the real entity classes, the tree interpreter,
// config.js) touches `document`/`window`, so it runs here unmodified.
//
// Protocol: the main thread posts one `{ assignments, maxDurationMs,
// matches, options? }` message (options: any other simulateMatch option,
// e.g. laneIndices/towersPerLane/towerHp/baseHp) to start a batch; this posts back one `{ type:
// 'result', index, result }` per completed match (so the UI can show live
// progress and partial aggregates) and finally one `{ type: 'done' }`.
// `worker.terminate()` is how the main thread cancels a batch early — there
// is no cooperative cancellation message, since a match itself never
// yields mid-simulation.
import { simulateMatch } from './matchSim.js'

self.onmessage = (event) => {
  const { assignments, maxDurationMs, matches, options } = event.data
  for (let i = 0; i < matches; i++) {
    const result = simulateMatch({ ...options, assignments, maxDurationMs })
    self.postMessage({ type: 'result', index: i, result })
  }
  self.postMessage({ type: 'done' })
}
