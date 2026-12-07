import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateTree } from '../src/aiTrees/validate.js'
import { migrateTree, TREE_SCHEMA_VERSION } from '../src/aiTrees/schema.js'
import { allTrees } from './helpers.js'

for (const { file, tree } of allTrees()) {
  test(`committed tree ${file} matches the block catalog`, () => {
    assert.deepEqual(validateTree(tree), [])
  })
}

test('the validator reports unknown blocks and bad params', () => {
  const errors = validateTree({
    id: 'r',
    type: 'selector',
    children: [
      { id: 'a', type: 'action', block: 'teleport' },
      { id: 'b', type: 'action', block: 'attack', params: { unitType: 'dragon', radius: '90' } },
      { id: 'b', type: 'condition', block: 'hp-below', params: { fraction: 0.3 } },
    ],
  })
  assert.equal(errors.length, 4, errors.join('\n'))
})

test('unversioned trees are migrated to the current schema without mutating the input', () => {
  const old = { id: 't', name: 'T', root: { id: 'n1', type: 'all', children: [] } }
  const migrated = migrateTree(old)
  assert.equal(migrated.schemaVersion, TREE_SCHEMA_VERSION)
  assert.equal(old.schemaVersion, undefined)
  assert.deepEqual(validateTree(migrated), [])
  assert.equal(migrateTree(migrated), migrated) // already current: returned as is
})

test('a tree from a newer schema is refused, and a stale one fails validation', () => {
  assert.throws(() => migrateTree({ schemaVersion: TREE_SCHEMA_VERSION + 1, id: 'x', root: {} }))
  const stale = validateTree({ id: 't', root: { id: 'n1', type: 'all' } })
  assert.match(stale.join('\n'), /schemaVersion/)
})
