# ANIMATION-PROGRESS.md

Running log for applying the measured motion system from `../motion-lab`
(commit `22580a3`) across the SignAI Connect frontend, page by page. This file
is the durable record — it must survive a context reset, so decisions and
per-target status live here, not only in the commit log.

Ledger row format: `target | motion-lab source | status | notes`.

---

## Phase A — Foundation (no-visible-regression except the theme-scope change)

### Decisions made once

- **Import path (hazard 2.2).** `framer-motion@13.1.1` is the same engine as
  motion-lab's `motion@13.1.1`; no `motion` package is installed. Chose the
  *alias* strategy over rewriting imports: `vite.config.ts` `resolve.alias` maps
  `/^motion\/react$/` and `/^motion$/` → `framer-motion` (exact-match regexes,
  `motion/react` first); `tsconfig.json` `paths` map the same two specifiers →
  `./node_modules/framer-motion/dist/index.d.ts` (`baseUrl: "."`). Ported files
  keep their original `import … from 'motion/react'` lines. Proven: a trivial
  `motion/react` import type-checked (`tsc -b`) and bundled (`vite build`).

- **Token family (decision 3.1).** `APP_FAMILY = 'motion'` in `lib/motion.ts`.
  SignAI's long-standing `EASE [0.22,1,0.36,1]` *is* the motion family's shared
  bezier, so this is continuous. `transitions.ts` keeps its own
  `DEFAULT_FAMILY = 'eased'` (the source-site default) untouched; the app-level
  choice lives only in `motion.ts`. Marketing pages may pass `'eased'`.

- **Theme colour transition (hazard 2.4).** The always-on 280ms colour
  transition on a wide selector list is now gated on `html[data-theme-changing]`,
  an attribute armed by `markThemeChanging()` in `theme.ts` (called from both
  `applyTheme` and the OS-preference handler) and cleared ~360ms later. It runs
  only during a switch. **Sanctioned consequence:** hover colour transitions now
  come from each component's own utilities, not the global rule — this is the one
  visible change Phase A permits.

- **Reduced motion (hazards 2.5 / 2.6).** `useReducedMotionSafe` ported verbatim;
  `useMotion()` rewritten onto it (live preference tracking, return shape and all
  19 call sites unchanged). The CSS `!important` reduced-motion block is kept
  as-is. Reduced variants now keep a 0.2s opacity fade (was 0.01s instant) —
  "less movement, not no feedback." Component keyframe replacements (`pulse-ring`
  live dot, `animate-pulse`, `animate-spin` spinners) are deferred to later
  phases.

### `lib/motion.ts` floor value deltas (from re-deriving on tokens)

These are intended migration steps, not regressions; layout, a11y and DOM are
unchanged.

- `fadeUp`: `y` 12 → 24 (`travel.enter`), duration 0.4 → 0.30 (`ui`).
- `fadeIn`: duration 0.30, ease unchanged.
- `scaleIn`: scale 0.97, duration 0.30 — unchanged.
- `stagger`: `staggerChildren` 0.06 → 0.08 (`stagger.base`); `delayChildren`
  0.04 (`stagger.tight`).
- `sheet`: enter 0.22 → 0.30 (`ui`); exit 0.14 → 0.15 (half `ui`, still faster).
- New additive exports: `APP_FAMILY`, `directional()`, `listStagger()`,
  `useReveal()`, `RevealAxis`.

### Caveats carried forward

- **GlowCard `overflow-visible`** — glow bleeds past the card; any `layout`/
  clip-path animation added inside must not clip it. (Not yet touched.)
- **Four homegrown springs to delete in Phase B** and their done-criterion
  (`grep -r 'stiffness:' frontend/src` returns only `lib/transitions.ts`):
  `Pill.tsx` 480/38, `SiteHeader.tsx` nav-underline 420/34, `Drawer.tsx` 360/36,
  `ProgressRing.tsx` `{duration 0.6, delay 0.25}`.

### Ledger

| target | motion-lab source | status | notes |
|---|---|---|---|
| `lib/transitions.ts` | all tokens (generated) | ✅ done | verbatim copy @ `22580a3` |
| `lib/useReducedMotionSafe.tsx` | the hook | ✅ done | verbatim copy @ `22580a3` |
| `lib/motion.ts` | façade over tokens | ✅ done | re-derived; +directional/listStagger/useReveal |
| `vite.config.ts` + `tsconfig.json` | — | ✅ done | `motion/react`→`framer-motion` alias |
| `lib/theme.ts` + `index.css` | — | ✅ done | theme-change-scoped colour transition |

### Verification

- `npm run build` (`tsc -b && vite build`): ✅ clean.
- `npm run lint`: ⚠️ not runnable — `eslint` is absent from `node_modules` and
  off PATH (pre-existing environment gap, not introduced here). Type safety
  covered by `tsc`.
- Browser walk of routes on a self-bound verify port: pending.

---

## Phases B–G — pending

- **B** replace the four homegrown springs.
- **C** shared shell (SiteHeader, Drawer, Pill, Button, Field, Card, footer).
- **D1–D12** per page.
- **E** global ToastStack + built-from-token pieces.
- **F** RTL mirroring + a11y pass.
- **G** verification.

