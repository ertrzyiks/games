// Which tree file a root node came from. Units hold their tree as a bare
// root node (Simulation.pickTree), which doesn't say which tree it is — a
// root's own `id` is a node id, unique only within its tree. A saved match
// needs the tree's id to hand each unit the same tree back after a reload,
// so whoever loads trees tags each root here: the game's registry, World's
// dev reload, and the tests.
const idsByRoot = new WeakMap()

// Tags `root` as tree `treeId` and returns it, for use inside a .map().
export function tagTreeRoot(root, treeId) {
  if (root && typeof root === 'object') idsByRoot.set(root, treeId)
  return root
}

// The id of the tree `root` came from, or null if it was never tagged.
export function treeIdOf(root) {
  return (root && idsByRoot.get(root)) ?? null
}
