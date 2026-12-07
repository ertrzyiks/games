#!/usr/bin/env node
// Rewrites every src/aiTrees/trees/*.json at the current schema version
// (src/aiTrees/schema.js) and fails if any result doesn't validate. Run
// after adding a migration step.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateTree } from '../src/aiTrees/schema.js'
import { validateTree } from '../src/aiTrees/validate.js'

const TREES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/aiTrees/trees')

let failed = false
for (const file of fs.readdirSync(TREES_DIR).filter((f) => f.endsWith('.json'))) {
  const filePath = path.join(TREES_DIR, file)
  const before = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
  const tree = migrateTree(before)
  const errors = validateTree(tree)
  if (errors.length) {
    failed = true
    console.error(`${file}:\n  ${errors.join('\n  ')}`)
    continue
  }
  if (tree !== before) {
    fs.writeFileSync(filePath, JSON.stringify(tree, null, 2) + '\n')
    console.log(`migrated ${file}`)
  }
}
process.exit(failed ? 1 : 0)
