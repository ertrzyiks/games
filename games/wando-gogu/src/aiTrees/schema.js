// Versioning for the tree JSON files (trees/*.json). Every file carries a
// `schemaVersion`; anything that reads a tree goes through migrateTree, so
// a breaking change to the tree format (a renamed block or param, a new
// node shape) is one migration step here instead of a hand edit of every
// file plus a hope that nobody has an old copy open in the editor.
//
// To change the format: bump TREE_SCHEMA_VERSION, add a MIGRATIONS entry
// that turns a tree at the previous version into the new one, and run
// `node scripts/migrate-trees.js` to rewrite the committed files.

export const TREE_SCHEMA_VERSION = 1

// MIGRATIONS[n] upgrades a tree from version n to n + 1. It gets a deep
// copy, so it may mutate it.
const MIGRATIONS = {
  // 0 = files from before versioning; same shape as 1.
  0: (tree) => tree,
}

// Calls fn on every node of a tree, depth first — for migrations that
// rewrite blocks or params.
export function forEachNode(node, fn) {
  if (!node || typeof node !== 'object') return
  fn(node)
  for (const child of node.children ?? []) forEachNode(child, fn)
}

// Returns `tree` (a whole tree file: { id, name, root, ... }) upgraded to
// TREE_SCHEMA_VERSION. Never mutates its input. Throws for a tree newer
// than this code understands.
export function migrateTree(tree) {
  let version = tree.schemaVersion ?? 0
  if (version > TREE_SCHEMA_VERSION) {
    throw new Error(`tree "${tree.id}" has schemaVersion ${version}, newer than supported (${TREE_SCHEMA_VERSION})`)
  }
  if (version === TREE_SCHEMA_VERSION) return tree
  let out = structuredClone(tree)
  while (version < TREE_SCHEMA_VERSION) {
    out = MIGRATIONS[version](out)
    version += 1
  }
  // schemaVersion first, so it's the first thing seen when opening a file.
  const { schemaVersion: _old, ...rest } = out
  return { schemaVersion: TREE_SCHEMA_VERSION, ...rest }
}
