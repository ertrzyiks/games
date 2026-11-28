// Walks a decision-tree node and returns STATUS.SUCCESS/STATUS.FAILURE.
// `ctx` is the per-tick blackboard — see blockLibrary.js's header comment.
// Composite semantics are standard behavior-tree ones: a sequence runs its
// children in order and stops at the first failure; a selector runs its
// children in order and stops at the first success.
import { STATUS, CONDITIONS, ACTIONS } from './blockLibrary.js'

export function runNode(node, ctx) {
  if (!node) return STATUS.FAILURE
  switch (node.type) {
    case 'sequence': {
      for (const child of node.children || []) {
        if (runNode(child, ctx) !== STATUS.SUCCESS) return STATUS.FAILURE
      }
      return STATUS.SUCCESS
    }
    case 'selector': {
      for (const child of node.children || []) {
        if (runNode(child, ctx) === STATUS.SUCCESS) return STATUS.SUCCESS
      }
      return STATUS.FAILURE
    }
    // Runs every child regardless of individual success/failure — for
    // independent per-tick checks that shouldn't gate each other (e.g. "try
    // to attack, AND independently try to fire a rocket, AND independently
    // try turbo" — a plain Sequence would stop at the first one that
    // doesn't apply this tick, which isn't what's wanted here).
    case 'all': {
      for (const child of node.children || []) runNode(child, ctx)
      return STATUS.SUCCESS
    }
    case 'condition': {
      const fn = CONDITIONS[node.block]
      return fn && fn(ctx, node.params || {}) ? STATUS.SUCCESS : STATUS.FAILURE
    }
    case 'action': {
      const fn = ACTIONS[node.block]
      return fn ? fn(ctx, node.params || {}) : STATUS.FAILURE
    }
    default:
      return STATUS.FAILURE
  }
}

// One full tick for one unit: fresh blackboard (no target carried over from
// the previous tick — every tree re-acquires what it needs), runs the tree,
// returns nothing (trees act entirely through side effects on unit/world).
export function runTree(tree, unit, world, now, dt) {
  if (!unit.alive || !tree) return
  runNode(tree, { unit, world, now, dt, target: null })
}
