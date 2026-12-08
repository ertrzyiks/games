// Bundles every tree + the unit-type -> enabled-tree-ids map as static
// imports (import.meta.glob is resolved at build time, so this still needs
// no server at runtime), so the published game needs no server at runtime
// — only editor.html's dev-server API (see vite.config.js) ever writes
// these files; the game just reads whatever was last committed.
const treeModules = import.meta.glob('./trees/*.json', { eager: true, import: 'default' })
import assignments from './assignments.json'
import { validateTree } from './validate.js'
import { migrateTree } from './schema.js'
import { tagTreeRoot } from './treeIds.js'

const TREES_BY_ID = {}
for (const tree of Object.values(treeModules)) {
  TREES_BY_ID[tree.id] = migrateTree(tree)
}

// Dev builds flag a tree that no longer matches the block catalog (its
// units would silently do nothing); the save endpoint refuses new ones.
if (import.meta.env?.DEV) {
  for (const tree of Object.values(TREES_BY_ID)) {
    const errors = validateTree(tree)
    if (errors.length) console.warn(`AI tree "${tree.id}" is invalid:\n  ${errors.join('\n  ')}`)
  }
}

// unitType: 'mob' | 'tower' | 'hero' (see assignments.json) ->
// every tree currently enabled for it, as root nodes. More than one is
// normal — editor.html's unit-profile page lets any number be enabled per
// slot; the caller (Simulation.pickTree) picks one at random per unit
// instance, not here, so a single resolved list can be reused for a
// whole mob wave instead of re-picking per id.
export function getTreesForUnitType(unitType) {
  const ids = assignments[unitType] ?? []
  return ids.map((id) => tagTreeRoot(TREES_BY_ID[id]?.root, id)).filter(Boolean)
}
