import { defineConfig, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'

// ── Serving the whole stack over one origin ──────────────────────────────────
// Locally the browser reaches four ports directly and this proxy is never used;
// `src/lib/serviceOrigin.ts` only switches to relative paths when the page was
// served from somewhere other than loopback. That is the case this exists for: a
// Codespace forwards each port to a *different* hostname, so the old hardcoded
// `localhost:3001` pointed at the visitor's own machine. Routed through here,
// one forwarded port carries everything and nothing is cross-origin.
const DJANGO = 'http://localhost:8000'
const SIGN_API = 'http://localhost:3001'
const SIGN_WS = 'ws://localhost:8002'

// The api-server routes the UI actually calls — and the *only* ones reachable
// through this origin. The allowlist is the whole point, not tidiness:
// `api-server/localGuard.js` decides whether to run a process by reading
// `req.socket.remoteAddress`, and a proxy makes every request arrive from
// loopback. A blanket `/sign-api/**` forward would therefore hand a remote
// visitor `collect-data`, `clear-cache`, `animator-utility` and `sfix-record` —
// which open a camera window, delete rendered frames and spawn CLIs on whatever
// machine is running the service. Those four are absent below on purpose, so the
// guard is never even consulted for them.
const SIGN_ROUTES = [
  'text-to-sign',
  'tts',
  'acquire-word',
  'translate-progress',
  'dictionary-words',
  'available-words',
  'start-ws-server',
]

// `animations/` is the sprite-mode branch: the server answers with
// `/animations/<session>/sprite.jpg` and `absoluteSignUrl` puts the base back on
// the front, so those static frames come through the same prefix.
const SIGN_ALLOWED = new RegExp(
  `^/sign-api/(?:api/(?:${SIGN_ROUTES.join('|')})(?:[/?]|$)|animations/)`,
)

/**
 * Refuse anything under `/sign-api/` the allowlist does not name.
 *
 * Without this, an unlisted path falls past the proxy to the SPA fallback and
 * comes back as `index.html` with a 200 — so a caller that reads `res.ok` is
 * told the operation succeeded when nothing ran at all. A 403 is the truth.
 *
 * Registered from `configureServer`/`configurePreviewServer` directly rather
 * than from a returned callback, which is what puts it *ahead* of Vite's own
 * proxy middleware.
 */
const denyUnlistedSignRoutes = (): Plugin => {
  const guard = (server: { middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void } }) => {
    server.middlewares.use((req, res, next) => {
      if (typeof req.url === 'string' && req.url.startsWith('/sign-api/') && !SIGN_ALLOWED.test(req.url)) {
        res.statusCode = 403
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({
          status: 'error',
          message: 'This endpoint runs tools on the animation service’s own machine, so it is only available from that machine.',
        }))
        return
      }
      next()
    })
  }
  return {
    name: 'signai-deny-unlisted-sign-routes',
    configureServer: guard,
    configurePreviewServer: guard,
  }
}

const proxy: Record<string, ProxyOptions> = {
  // Django. `changeOrigin` stays off so the Host header survives and DRF's
  // `build_absolute_uri` keeps writing avatar URLs on the hostname the visitor
  // actually used. `ALLOWED_HOSTS = ['*']` already accepts it.
  '/api': { target: DJANGO, changeOrigin: false },
  // Uploaded avatars. Django serves these itself while DEBUG is on.
  '/media': { target: DJANGO, changeOrigin: false },
  // Not proxied on purpose: `/admin`. Django's admin does not need to be
  // reachable from a shared URL, and the key here is matched as a prefix, so an
  // `/admin` entry would also swallow the SPA's own `/admin-dashboard` route.
  [SIGN_ALLOWED.source]: {
    target: SIGN_API,
    changeOrigin: false,
    rewrite: (path) => path.replace(/^\/sign-api/, ''),
  },
  '/sign-ws': { target: SIGN_WS, ws: true },
}

// Vite 5.4.12 and later refuse a request whose Host header it does not
// recognise, which is a DNS-rebinding guard worth keeping. Every IP literal and
// anything under `localhost` is allowed already; a Codespace arrives on a named
// domain, so that one domain is named here rather than opening this up with
// `allowedHosts: true`.
const allowedHosts = ['.app.github.dev', '.githubpreview.dev']

export default defineConfig({
  plugins: [react(), denyUnlistedSignRoutes()],
  resolve: {
    // motion-lab is authored against the `motion` package; SignAI ships
    // `framer-motion@13.1.1`, which is the same engine under a different name.
    // Aliasing the two `motion` entry points onto `framer-motion` lets ported
    // files keep their original `import … from 'motion/react'` lines, so a
    // re-port from ../motion-lab stays a near-verbatim copy. Exact-match regexes
    // so `motion/react` resolves before the bare `motion` rule and neither
    // rewrites some unrelated `motion/*` subpath. tsconfig `paths` mirrors this
    // for `tsc`. See ANIMATION-PROGRESS.md.
    alias: [
      { find: /^motion\/react$/, replacement: 'framer-motion' },
      { find: /^motion$/, replacement: 'framer-motion' },
    ],
  },
  server: {
    // Honour PORT so a second dev server can run alongside one already holding
    // 5173. Unset in normal use, so the default is unchanged.
    port: Number(process.env.PORT) || 5173,
    allowedHosts,
    proxy,
  },
  preview: {
    allowedHosts,
    proxy,
  },
})
