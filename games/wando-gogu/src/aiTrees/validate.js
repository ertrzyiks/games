// Checks a decision tree against BLOCK_CATALOG, so a renamed block, a
// removed param or a typo shows up as an error instead of a unit that
// quietly does nothing (the interpreter treats unknown blocks as FAILURE).
// Used by the editor's save endpoint (vite.config.js), the game's tree
// registry (dev warning) and the test suite.
import { BLOCK_CATALOG, CONDITIONS, ACTIONS } from './blockLibrary.js'
import { TREE_SCHEMA_VERSION } from './schema.js'

const CATALOG_BY_ID = Object.fromEntries(BLOCK_CATALOG.map((b) => [b.id, b]))
const COMPOSITES = new Set(BLOCK_CATALOG.filter((b) => b.kind === 'composite').map((b) => b.id))

// Returns a list of human-readable problems; empty means valid. Accepts a
// whole tree file ({ schemaVersion, id, name, root }) or a bare root node;
// a whole file must be at the current schema version (run it through
// schema.js's migrateTree first).
export function validateTree(tree) {
  const errors = []
  const isFile = tree && typeof tree === 'object' && 'root' in tree
  const root = isFile ? tree.root : tree
  if (!root || typeof root !== 'object') return ['tree has no root node']
  if (isFile && tree.schemaVersion !== TREE_SCHEMA_VERSION) {
    errors.push(`schemaVersion is ${JSON.stringify(tree.schemaVersion)}, expected ${TREE_SCHEMA_VERSION}`)
  }
  const seenIds = new Set()

  function visit(node, path) {
    if (!node || typeof node !== 'object') {
      errors.push(`${path}: not a node`)
      return
    }
    const where = `${path} (${node.id ?? 'no id'})`
    if (node.id == null) errors.push(`${where}: missing id`)
    else if (seenIds.has(node.id)) errors.push(`${where}: duplicate id "${node.id}"`)
    else seenIds.add(node.id)

    const children = node.children ?? []
    if (!Array.isArray(children)) errors.push(`${where}: children must be a list`)

    if (COMPOSITES.has(node.type)) {
      // fine — composites take any number of children and no params
    } else if (node.type === 'condition' || node.type === 'action') {
      const impl = node.type === 'condition' ? CONDITIONS : ACTIONS
      const def = CATALOG_BY_ID[node.block]
      if (!node.block) errors.push(`${where}: ${node.type} has no block`)
      else if (!impl[node.block] || def?.kind !== node.type) errors.push(`${where}: unknown ${node.type} block "${node.block}"`)
      else checkParams(def, node.params ?? {}, where)
      if (node.type === 'action' && children.length) errors.push(`${where}: an action can't have children`)
      if (node.type === 'condition' && children.length > 1) errors.push(`${where}: a condition wraps at most one child`)
    } else {
      errors.push(`${where}: unknown node type "${node.type}"`)
    }

    if (Array.isArray(children)) children.forEach((child, i) => visit(child, `${path}.${i}`))
  }

  function checkParams(def, params, where) {
    const known = Object.fromEntries(def.params.map((p) => [p.key, p]))
    for (const [key, value] of Object.entries(params)) {
      const spec = known[key]
      if (!spec) {
        errors.push(`${where}: "${def.id}" has no param "${key}"`)
        continue
      }
      if (spec.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
        errors.push(`${where}: "${key}" must be a number, got ${JSON.stringify(value)}`)
      }
      if (spec.type === 'select' && !spec.options.includes(value)) {
        errors.push(`${where}: "${key}" must be one of ${spec.options.join(', ')}, got ${JSON.stringify(value)}`)
      }
    }
  }

  visit(root, 'root')
  return errors
}
