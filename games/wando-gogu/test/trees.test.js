import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateTree } from '../src/aiTrees/validate.js'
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
