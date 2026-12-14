import { readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'path'
import { pathToFileURL } from 'node:url'

import react from '@vitejs/plugin-react'
import ts from 'typescript'
import { defineConfig } from 'vite'

const apiDir = path.resolve(__dirname, 'api')
const handlerCache = new Map()

// Vercel serves /api/* as serverless functions; Vite does not. This loads the
// TS handler via the TypeScript compiler so downloads resolve in `dev`/`preview`.
async function loadApiHandler(name) {
  const file = path.join(apiDir, `${name}.ts`)
  const info = await stat(file)
  const cached = handlerCache.get(name)
  if (cached && cached.mtime === info.mtimeMs) return cached.handler

  const source = await readFile(file, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    fileName: file,
  })
  const outFile = path.join(tmpdir(), `streamapp-api-${name}-${info.mtimeMs}.mjs`)
  await writeFile(outFile, outputText)
  const mod = await import(pathToFileURL(outFile).href)
  handlerCache.set(name, { mtime: info.mtimeMs, handler: mod.default })
  return mod.default
}

function apiMiddleware() {
  return async (req, res, next) => {
    if (!req.url || !req.url.startsWith('/api/')) return next()
    try {
      const url = new URL(req.url, 'http://localhost')
      const name = url.pathname.slice('/api/'.length)
      const handler = await loadApiHandler(name)
      if (typeof handler !== 'function') return next()

      const query = Object.fromEntries(url.searchParams)
      res.status = function (code) {
        res.statusCode = code
        return this
      }
      res.json = function (obj) {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(obj))
        return this
      }
      await handler({ method: req.method, query, headers: req.headers }, res)
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      } else {
        res.end()
      }
    }
  }
}

function localApiPlugin() {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use(apiMiddleware())
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware())
    },
  }
}

export default defineConfig({
  plugins: [react(), localApiPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
})
