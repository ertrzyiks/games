// Bundles every tree + the unit-type -> enabled-tree-ids map as static
// imports (import.meta.glob is resolved at build time, so this still needs
// no server at runtime), so the published game needs no server at runtime
// — only editor.html's dev-server API (see vite.config.js) ever writes
// these files; the game just reads whatever was last committed.
const treeModules = import.meta.glob('./trees/*.json', { eager: true, import: 'default' })
const TREES_BY_ID = {}
for (const tree of Object.values(treeModules)) {
  TREES_BY_ID[tree.id] = tree
}
import assignments from './assignments.json'

// unitType: 'mob' | 'tower' | 'hero' (see assignments.json) ->
// every tree currently enabled for it, as root nodes. More than one is
// normal — editor.html's unit-profile page lets any number be enabled per
// slot; the caller (World.js's _pickTree) picks one at random per unit
// instance, not here, so a single resolved list can be reused for a
// whole mob wave instead of re-picking per id.
export function getTreesForUnitType(unitType) {
  const ids = assignments[unitType] ?? []
  return ids.map((id) => TREES_BY_ID[id]?.root).filter(Boolean)
}
