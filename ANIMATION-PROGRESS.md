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

## Phase B — Replace the four homegrown springs with motion tokens

The floor now springs on the token family, not on four hand-tuned constants. Each
hardcoded `{ type: 'spring', stiffness, damping }` (and ProgressRing's fixed
`{duration, ease}`) is gone; every component asks the façade for a tier and gets
the *motion*-family spring. `lib/motion.ts` gained a re-exported, app-family-
defaulted `spring(name)` for this (so `spring('snap')` is the motion snap, not
`transitions.ts`'s `eased` default).

### Tier assignments (per the fixed tier map, decision 3.2)

| target | was | now | tier — why |
|---|---|---|---|
| `Pill.tsx` `Thumb` (segment selection fill) | 480/38 | `spring('snap')` = 1204.1/69.1 | pill-travel → **snap** (crisp toggle) |
| `SiteHeader.tsx` nav-underline (`layoutId`) | 420/34 | `spring('snap')` | selection indicator travel = pill-travel → **snap** |
| `Drawer.tsx` slide-over panel | 360/36 | `spring('gentle')` = 110.2/20.1 | modal / large surface → **gentle** |
| `ProgressRing.tsx` ring fill | tween 0.6s | `{ ...spring('ui'), delay }` = 302.8/32.9 | value fill → **ui** (matches c21 ProgressBar's "fills on the ui spring") |

Every `m.reduced` branch is untouched: each still collapses to `{ duration: 0 }`
(the surfaces convey their state statically — active link colour, panel present,
ring at its value — so this is "less movement, not no feedback," not lost
feedback). Backdrop fade (Drawer, 0.2s opacity) left as-is — a plain fade, never a
homegrown spring. All `role`/`aria-*`/`layoutId`/focus behaviour unchanged.

### Sanctioned deviation carried forward

- **ProgressRing animates `strokeDashoffset`, not a transform.** It is not in the
  transform/opacity/filter/clip-path allowlist, but it is an SVG paint that does
  **not** reflow the page (unlike width/height/top/left), and it is the only sane
  way to fill a ring. c21 ProgressBar uses `scaleX`; a ring can't. Timing is now
  the `ui` spring (bounce ~0.055 → negligible overshoot), so the value never
  visibly overshoots. Kept deliberately; noted here rather than "fixed."
- Drawer still slides in from the right (`x:'100%'`). RTL mirroring is **Phase F**.

### Verification

- **Done-criterion met:** `grep -r 'stiffness:' frontend/src` → only
  `lib/transitions.ts` (the token definitions). No component carries a literal
  spring constant.
- `npm run build` (`tsc -b && vite build`): ✅ clean, 2397 modules.
- Browser (self-bound verify port 5199): landing + `/team` + `/contact` render
  with **zero** console errors; the `nav-underline` (`layoutId`) `bg-accent` span
  is present and correctly re-parents to the active NavLink across routes
  (`aria-current` follows), so the snap spring drives the slide. Interaction feel
  (spring curve) is not DOM-assertable; the token wiring and non-regression are.

---

## Phase C — Shared shell interactions ride the motion curve

Audit finding: the shell splits cleanly in two. The components that carried
**homegrown springs** (SiteHeader nav-underline, Drawer panel, Pill/Segmented
thumb) were fixed in Phase B. The rest (Button, Field, Card, footer, DropdownMenu,
ThemeToggle) were **already motion-compliant** — transform/opacity-only, every
`motion-reduce:` fallback in place, sensible 200 ms timing — with one systemic
gap: their CSS transitions inherited Tailwind's *default* ease
`cubic-bezier(0.4,0,0.2,1)`, not the motion family curve. So the feedback moved,
but not on the same curve as the JS springs.

### What changed

The shell's **transform/feedback** transitions now carry `ease-soft`
(`cubic-bezier(0.23,1,0.32,1)`), the config's already-designated hover curve and a
numeric twin of the motion family's `EASE [0.22,1,0.36,1]` — so a button lift, a
card lift and the JS springs share one deceleration. Reduced-motion and a11y are
untouched (the `motion-reduce:` utilities already strip the movement).

| target | change |
|---|---|
| `Button.tsx` `BASE` (lift + press + shadow) | `+ ease-soft` |
| `Button.tsx` `Arrow` | `+ ease-soft`; hover-travel `0.5`→`1` (2 px → the family's **4 px** `travel.hover` token) |
| `Card.tsx` (interactive lift) | `+ ease-soft` |
| `Field.tsx` `CONTROL` (focus ring / border) | `+ ease-soft` |
| `SiteHeader.tsx` logo link (`transition-all` lift) | `+ ease-soft` |

### Left deliberately unchanged

- **`SiteFooter.tsx`, `ThemeToggle.tsx`, segment labels, DropdownMenu trigger** —
  `transition-colors` only. A motion curve on a colour fade is imperceptible, and
  the maintainer's config note explicitly avoids churning colour transitions.
- **`DropdownMenu.tsx` popover** — already animates on `m.sheet` (the façade's
  `ui`-tier popover variant, exit faster than enter). No homegrown transition.
- No new Tailwind keys: reused the existing `soft` timing function rather than
  adding a near-duplicate `motion` key.

### Verification

- `npm run build`: ✅ clean, 2397 modules (CSS 65.8 → 66.1 kB — the new
  `ease-soft` instances).
- Browser (port 5199): landing renders with **zero** console errors; a
  `ButtonLink` and a `Card` both compute
  `transition-timing-function: cubic-bezier(0.23, 1, 0.32, 1)`. Non-Button
  `.group` containers keep their own timing, as intended.

---

## Phase D — Per-page reveal motion

Scroll reveals are used for marketing/reference surfaces that sit below the
page heading. Top-of-page headings stay immediate so route changes do not hide
the page title from assistive tech or keyboard users. Reveals fire once via
`useReveal()` and inherit the reduced-motion form from `useMotion()`/the shared
variants: less travel, opacity feedback retained.

| target | motion-lab source | status | notes |
|---|---|---|---|
| `TeamPage.tsx` | scroll reveal + stagger | ✅ done | team grid and "Built with" stack reveal on scroll; heading remains immediate |
| `ContactUsPage.tsx` | scroll reveal + stagger | ✅ done | contact cards and reporting panel reveal on scroll; no fake form/send state added |
| `LessonsPage.tsx` | scroll reveal + stagger | ✅ done | curriculum summary and unit list reveal on scroll; progress and lock states remain state-driven |
| `AccessibilityPage.tsx` | shared prose reveal | ✅ done | long-form accessibility content enters when the document body reaches the viewport |
| `CookiePolicyPage.tsx` | shared prose reveal | ✅ done | policy content enters when the document body reaches the viewport; clear-data state remains immediate and honest |
| `PrivacyPolicyPage.tsx` | shared prose reveal | ✅ done | privacy content enters when the document body reaches the viewport |
| `TermsOfServicePage.tsx` | shared prose reveal | ✅ done | terms content enters when the document body reaches the viewport |
| `CommunityPage.tsx` | feed reveal | ✅ done | the live feed enters on scroll while heading and composer remain immediately usable; loading and post state remain server-driven |
| `ProfilePage.tsx` | posts reveal | ✅ done | profile identity remains immediate while the post feed enters on scroll; follow/edit/comment state remains unchanged |
| `AdminDashboard.tsx` | dashboard reveal | ✅ done | live stats and moderation content reveal at their viewport boundary; tab navigation and server values remain immediate/state-driven |
| `UserDashboard.tsx` | measured band reveals | ✅ done | dashboard bands reveal once in reading order using shared UI/stagger tokens; local page curves and fake timing were removed |
| `LandingPage.tsx` | section + CTA reveals | ✅ done | existing section reveals now include the final CTA surface; all reveal variants remain reduced-motion aware |
| `AuthPage.tsx` | honest loading feedback | ✅ done | the real submit spinner now has a reduced-motion form while the form remains mount-immediate for keyboard users |
| `LessonPlayPage.tsx` | state transition + controls | ✅ done | sign changes use a tokenized directional transition; arrow feedback and reduced-motion behavior stay state-safe |
| `TextToSignPage.tsx` | playback + loading feedback | ✅ done | real generation/listening feedback is reduced-motion aware; playback progress uses compositor-safe transform fill |
| `DictionaryPage.tsx` | playback + loading feedback | ✅ done | real fetch/play states remain immediate and honest, with reduced-motion spinners and compositor-safe controls |
| `TranslationDashboard.tsx` | live-state feedback | ✅ done | connection, recognition and confidence feedback remain state-driven; pulses/spinners reduce cleanly and bars use transform fills |
| `Button.tsx` + `CommunityPage.tsx` | async state feedback | ✅ done | the verified multi-state button reports idle/loading/success/error from the real post request, with tokenized state transitions and reduced-motion feedback |
| `Drawer.tsx` | RTL + reduced-motion pass | ✅ done | drawer travel and anchoring resolve from the animating panel's computed direction; reduced motion keeps an opacity fade |

## Phase E — Global feedback pieces

- **✅ ToastStack** is mounted at the app root with live-region semantics,
  dismissible 44px controls, layout-projected queue reflow, and reduced-motion
  opacity feedback.
- **✅ MultiStateButton** reports caller-owned `idle`/`loading`/`success`/`error`
  states and is used by the real community-post request; no success state is
  synthesized before the API resolves.

## Phase F — RTL and accessibility pass

- **✅ Drawer mirroring** resolves the computed direction on the animating panel,
  mirrors travel and edge anchoring, and retains reduced-motion opacity feedback.
- **✅ Motion audit** removed remaining `transition-all` interaction surfaces,
  replaced live width fills with transform fills, and gated active spinners and
  pulses with reduced-motion fallbacks, including shared reaction/avatar motion
  and legacy shimmer utilities.

## Phase F.1 — Scroll, route, and navigation refinement

- **✅ Route transition** wraps the routed surface in an opaque page layer and
  uses the measured `ui` tier for a short opacity/translate handoff. The first
  render stays immediate, and reduced motion keeps only a brief opacity change.
- **✅ Navigation bar restored** the shared desktop pill and mobile menu now stay
  available on working screens. Route links keep native `NavLink` semantics and
  `aria-current`; the active background is a single layout-projected indicator
  that travels between destinations.
- **✅ Scroll continuity** retains native smooth anchor scrolling, adds stable
  scrollbar geometry to prevent route-width flashes, and reserves a small
  scroll landing inset for the floating header.
- **✅ Heading text motion** added a local token-backed `TextAnimate` primitive
  for short headings only. It exposes one stable screen-reader label, splits the
  visual copy into words, and degrades to an opacity-only feedback state.
- **✅ Interactive button treatment** the authentication submit action now uses
  the expanding-surface idea as a native button: the accent dot and label travel
  are transform-only, while the real loading spinner remains tied to the actual
  request.

## Phase G — Verification

- **✅ Production build:** `npm run build` passes after every motion unit.
- **⚠️ Lint:** the package has no installed `eslint` binary or lint dependency,
  so `npm run lint` cannot run until the existing toolchain is supplied.
- **✅ Ledger:** changes are committed per page/component above; pre-existing
  redesign changes in the dirty tree were preserved and disclosed in commit
  messages.
