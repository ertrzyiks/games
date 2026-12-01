// Bundles every tree + the unit-type -> tree assignment map as static
// imports, so the published game needs no server at runtime — only
// editor.html's dev-server API (see vite.config.js) ever writes these
// files; the game just reads whatever was last committed.
import aceTree from './trees/ace-default.json'
import botHeroTree from './trees/bot-hero-default.json'
import mobTree from './trees/mob-default.json'
import towerTree from './trees/tower-default.json'
import assignments from './assignments.json'

const TREES_BY_ID = {
  [aceTree.id]: aceTree,
  [botHeroTree.id]: botHeroTree,
  [mobTree.id]: mobTree,
  [towerTree.id]: towerTree,
}

// unitType: 'mob' | 'tower' | 'ace' | 'hero' (see assignments.json).
export function getTreeForUnitType(unitType) {
  const treeId = assignments[unitType]
  return TREES_BY_ID[treeId]?.root ?? null
}
