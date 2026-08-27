import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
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
  },
})
