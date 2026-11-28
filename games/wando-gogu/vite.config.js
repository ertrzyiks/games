import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TREES_DIR = path.resolve(__dirname, 'src/aiTrees/trees')
const ASSIGNMENTS_PATH = path.resolve(__dirname, 'src/aiTrees/assignments.json')
const ID_PATTERN = /^[\w-]+$/ // guards against path traversal via the :id segment

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => (data += chunk))
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

// Dev-only API backing editor.html's "CMS-like" persistence — reads/writes
// the same JSON files the game itself statically imports (aiTrees/trees/*,
// aiTrees/assignments.json), so saving from the editor immediately affects
// both the live dev server and the committed source (git diff shows exactly
// what changed, same as any other source edit). Only registered via
// configureServer, so it never exists in the production build — editor.html
// is an authoring tool for this repo's maintainer, not something shipped to
// players.
function aiTreesApiPlugin() {
  return {
    name: 'ai-trees-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith('/api/ai-trees') && !req.url.startsWith('/api/ai-assignments')) {
          return next()
        }
        try {
          if (req.url === '/api/ai-trees' && req.method === 'GET') {
            const files = fs.readdirSync(TREES_DIR).filter((f) => f.endsWith('.json'))
            const list = files.map((f) => {
              const data = JSON.parse(fs.readFileSync(path.join(TREES_DIR, f), 'utf-8'))
              return { id: data.id, name: data.name }
            })
            return sendJson(res, 200, list)
          }

          const treeMatch = req.url.match(/^\/api\/ai-trees\/([^/?]+)/)
          if (treeMatch) {
            const id = decodeURIComponent(treeMatch[1])
            if (!ID_PATTERN.test(id)) return sendJson(res, 400, { error: 'invalid id' })
            const filePath = path.join(TREES_DIR, `${id}.json`)
            if (req.method === 'GET') {
              if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: 'not found' })
              return sendJson(res, 200, JSON.parse(fs.readFileSync(filePath, 'utf-8')))
            }
            if (req.method === 'PUT') {
              const body = await readJsonBody(req)
              fs.writeFileSync(filePath, JSON.stringify(body, null, 2) + '\n')
              return sendJson(res, 200, { ok: true })
            }
            if (req.method === 'DELETE') {
              if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
              return sendJson(res, 200, { ok: true })
            }
          }

          if (req.url === '/api/ai-assignments') {
            if (req.method === 'GET') {
              return sendJson(res, 200, JSON.parse(fs.readFileSync(ASSIGNMENTS_PATH, 'utf-8')))
            }
            if (req.method === 'PUT') {
              const body = await readJsonBody(req)
              fs.writeFileSync(ASSIGNMENTS_PATH, JSON.stringify(body, null, 2) + '\n')
              return sendJson(res, 200, { ok: true })
            }
          }

          return next()
        } catch (err) {
          return sendJson(res, 500, { error: String(err) })
        }
      })
    },
  }
}

export default defineConfig({
  base: '/games/wando-gogu/',
  plugins: [aiTreesApiPlugin()],
  // Without this, writing a tree/assignments file from the API above makes
  // Vite's own watcher see a changed module (these are statically imported
  // by aiTrees/registry.js) and issue a full-reload to every connected
  // client — including editor.html's own tab, wiping its in-memory state
  // right after every save. The game picking up a saved change still just
  // needs a manual refresh, same as any other source edit.
  server: {
    watch: {
      ignored: ['**/src/aiTrees/trees/**', '**/src/aiTrees/assignments.json'],
    },
  },
})
