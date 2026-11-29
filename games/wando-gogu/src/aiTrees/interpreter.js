// Walks a decision-tree node and returns STATUS.SUCCESS/STATUS.FAILURE.
// `ctx` is the per-tick blackboard — see blockLibrary.js's header comment.
// Composite semantics are standard behavior-tree ones: a sequence runs its
// children in order and stops at the first failure; a selector runs its
// children in order and stops at the first success.
//
// `ctx.trace`, when present (only ever set by the dev-only AI debug mode —
// see main.js/World.js's debugUnit), gets this node's id -> status recorded
// on the way out. A node left out of the trace simply wasn't reached this
// tick (e.g. a later selector branch that a success upstream short-
// circuited) — the debug panel renders that as "not run", distinct from
// an explicit failure. Recording happens unconditionally when the object
// exists, but that object is only ever allocated for the one watched unit,
// so normal play (ctx.trace undefined) pays nothing for it.
import { STATUS, CONDITIONS, ACTIONS } from './blockLibrary.js'

export function runNode(node, ctx) {
  if (!node) return STATUS.FAILURE
  const status = runNodeInner(node, ctx)
  if (ctx.trace) ctx.trace[node.id] = status
  return status
}

function runNodeInner(node, ctx) {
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
    // A condition node optionally wraps a single child: the child only
    // runs (and the condition's own result becomes the child's result)
    // when the condition passes. With no child, it's the old bare
    // leaf — just reports pass/fail for a sibling node (e.g. in a
    // Sequence) to act on. Both forms are supported so older trees built
    // before nesting existed keep working, but wrapping an action
    // directly is the intended shape going forward (see
    // .scratch/wando-gogu-arts/issues/09-ai-decision-trees.md) — it's
    // what the editor's "drag a node onto a condition" gesture now does
    // something with, instead of silently doing nothing.
    case 'condition': {
      const fn = CONDITIONS[node.block]
      const passed = !!(fn && fn(ctx, node.params || {}))
      if (!passed) return STATUS.FAILURE
      const child = node.children?.[0]
      return child ? runNode(child, ctx) : STATUS.SUCCESS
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
// `trace`, if passed, is filled in place with this tick's node id -> status
// (see runNode's comment above) for the dev-only AI debug mode.
export function runTree(tree, unit, world, now, dt, trace) {
  if (!unit.alive || !tree) return
  runNode(tree, { unit, world, now, dt, target: null, trace })
}
