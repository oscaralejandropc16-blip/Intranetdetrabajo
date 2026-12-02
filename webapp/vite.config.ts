import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { handleDbHttpRequest, executeFileGet, executeFilePost, verifySessionToken } from './server/neonHandler.mjs'

function resolveBuildVersion() {
  const buildTs = Date.now()
  let shortSha = String(process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || '').trim().slice(0, 8)
  if (!shortSha) {
    try {
      shortSha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim()
        .slice(0, 8)
    } catch {
      shortSha = ''
    }
  }
  return {
    version: shortSha ? `${shortSha}-${buildTs}` : String(buildTs),
    builtAt: new Date(buildTs).toISOString(),
  }
}

function kantVersionPlugin(version: string, builtAt: string): Plugin {
  const payload = `${JSON.stringify({ version, builtAt }, null, 2)}\n`
  let rootDir = process.cwd()
  let publicDir = 'public'
  let isBuildCommand = false

  return {
    name: 'kant-version-manifest',
    configResolved(config) {
      rootDir = config.root
      publicDir = config.publicDir || path.resolve(config.root, 'public')
      isBuildCommand = config.command === 'build'
    },
    buildStart() {
      if (!isBuildCommand) return
      const targetDir = path.isAbsolute(publicDir) ? publicDir : path.resolve(rootDir, publicDir)
      const versionFile = path.join(targetDir, 'version.json')
      fs.mkdirSync(targetDir, { recursive: true })
      fs.writeFileSync(versionFile, payload, 'utf8')
    },
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(payload)
      })
    },
  }
}

function readJsonBody(req: any): Promise<any> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk: any) => { raw += chunk })
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}) } catch { resolve({}) }
    })
  })
}

function neonDevApiPlugin(dbUrl: string): Plugin {
  return {
    name: 'kant-neon-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/db', async (req, res) => {
        const method = String(req.method || 'GET').toUpperCase()
        const body = method === 'POST' ? await readJsonBody(req) : null
        const rawAuth = req.headers?.authorization || req.headers?.Authorization
        const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth
        const result = await handleDbHttpRequest({
          method,
          url: req.url,
          body,
          authHeader,
          dbUrl,
        })
        res.statusCode = result.status
        res.setHeader('Cache-Control', result.cacheControl || 'no-store')
        if (result.vary) {
          res.setHeader('Vary', result.vary)
        }
        if (method === 'HEAD' || result.body === null) {
          res.end()
          return
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(result.body))
      })

      server.middlewares.use('/api/file', async (req, res) => {
        if (req.method === 'GET') {
          const urlObj = new URL(req.url || '/', 'http://localhost')
          const result = await executeFileGet({
            bucket: urlObj.searchParams.get('bucket'),
            path: urlObj.searchParams.get('path'),
          }, dbUrl)
          res.statusCode = result.status
          if (result.status === 200 && result.buffer) {
            res.setHeader('Content-Type', result.contentType || 'application/octet-stream')
            if (/^(application\/pdf|image\/|video\/|text\/)/i.test(result.contentType || '')) {
              res.setHeader('Content-Disposition', 'inline')
            }
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
            res.end(result.buffer)
          } else {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8')
            res.end(String(result.body || ''))
          }
          return
        }
        if (req.method === 'POST') {
          const rawAuth = req.headers?.authorization || req.headers?.Authorization
          const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth
          const auth = verifySessionToken(authHeader, dbUrl)
          if (!auth.valid) {
            res.statusCode = 401
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ data: null, error: { message: 'Sesión no válida o expirada.', code: 'UNAUTHORIZED' } }))
            return
          }
          const body = await readJsonBody(req)
          const result = await executeFilePost(body, dbUrl)
          res.statusCode = result.status
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(result.body))
          return
        }
        res.statusCode = 405
        res.end('Method not allowed')
      })

      server.middlewares.use('/api/wp-pdf', async (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.end('Method not allowed')
          return
        }
        try {
          const reqUrl = new URL(req.url || '/', 'http://localhost')
          const rawUrl = reqUrl.searchParams.get('url') || ''
          const target = new URL(rawUrl)
          if (target.protocol !== 'https:' || target.hostname !== 'romanydelgado.com' || !target.pathname.startsWith('/wp-content/uploads/')) {
            res.statusCode = 403
            res.end('URL no permitida')
            return
          }
          const upstream = await fetch(target.toString())
          if (!upstream.ok || !upstream.body) {
            res.statusCode = upstream.status || 502
            res.end('Error cargando documento')
            return
          }
          res.statusCode = 200
          res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/pdf')
          res.setHeader('Content-Disposition', 'inline')
          Readable.fromWeb(upstream.body as any).pipe(res)
        } catch {
          res.statusCode = 400
          res.end('Solicitud inválida')
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const dbUrl = env.DATABASE_URL || process.env.DATABASE_URL || ''
  const buildInfo = resolveBuildVersion()

  return {
    define: {
      __APP_VERSION__: JSON.stringify(buildInfo.version),
    },
    plugins: [react(), kantVersionPlugin(buildInfo.version, buildInfo.builtAt), neonDevApiPlugin(dbUrl)],
    build: {
      target: ['es2020', 'safari14'],
      cssTarget: ['es2020', 'safari14'],
    },
  }
})
