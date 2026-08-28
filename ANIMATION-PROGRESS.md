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

## Phase G — Verification

- **✅ Production build:** `npm run build` passes after every motion unit.
- **⚠️ Lint:** the package has no installed `eslint` binary or lint dependency,
  so `npm run lint` cannot run until the existing toolchain is supplied.
- **✅ Ledger:** changes are committed per page/component above; pre-existing
  redesign changes in the dirty tree were preserved and disclosed in commit
  messages.

---

## Task 1.0 — Hoist the chrome (structural, no motion)

The prerequisite for page transitions and for a travelling nav indicator: the
header had to stop unmounting on every navigation. `PageShell` rendered
`SiteHeader` and every page rendered its own `PageShell`, so each route change
destroyed and rebuilt the nav — which is what reset `layoutId` (the indicator
appeared in place instead of travelling, the "flash" on navigation) and made it
impossible to animate the route container without animating the header with it.

This commit contains the structure only. No `AnimatePresence`, no route
variants, no new timing values.

### What changed

| file | change |
|---|---|
| `App.tsx` | renders `SiteHeader` once, above the route container. Shell is `relative flex min-h-screen flex-col`; the route container is `flex flex-1 flex-col`. `ScrollToTop` moved inside the route container so it runs on the incoming page's mount, not during the outgoing page's exit. |
| `PageShell.tsx` | lost `SiteHeader` and the never-used `transparentHeader` prop; keeps `main`, the background layer and the footer. Root is `relative flex flex-1 flex-col`, plus `min-h-0 overflow-hidden` when `fullHeight`. |
| `SiteHeader.tsx` | `position: relative` → `sticky top-0 z-40`; publishes its measured row height as `--header-h`. |
| `index.css` | declares `--header-h: 0px` on `:root` so the header-less routes reserve nothing. |
| `LandingPage.tsx` | stopped rendering its own `SiteHeader`; the hero pulls itself back under the external header with `mt-[calc(var(--header-h)*-1)]` and pads its content down by `pt-[var(--header-h)]`. |
| `.claude/launch.json` | `frontend-verify` now passes `--port 5199 --strictPort` so verification never lands on the ports the user's own servers use. |

The footer stays inside the animated area, as specified — it should leave with
the page.

### Decisions where the brief offered a choice, or where I deviated

- **`min-h-0` is on the `fullHeight` `PageShell` root, not on the route
  container.** The brief put it on the container. With it there, a *non*-
  `fullHeight` page (flex-basis 0, `min-height: 0`, auto-height parent) can
  collapse below its own content and strand the footer part-way up the screen.
  The pinned pages are the only ones that need to shrink and clip, so that is
  where the constraint lives. Same result, still no arithmetic: shell
  `min-h-screen flex flex-col` → container `flex flex-1 flex-col` → pinned page
  `min-h-0 overflow-hidden` → its `main` `min-h-0`.
- **A measured `--header-h` exists**, against the brief's "do not introduce a
  `--header-h` magic number". The `fullHeight` sizing fix uses pure flex and
  needs no number at all. The variable exists for the one thing flex cannot do:
  let the landing hero sit *behind* a header that is no longer its descendant.
  It is written by a `ResizeObserver` on the header's nav row, so it is measured
  rather than written down — it survives the `sm` breakpoint step and any future
  shrink-on-scroll, and it is the correct source for Task 2.2's
  `scroll-padding-top`. The observed element is the nav row, not `<header>`,
  because the mobile sheet is a sibling inside `<header>` and would make the
  variable jump every time the menu opened.
- **The header is now genuinely sticky.** The brief describes it as sticky; it
  was static and scrolled away. Making it sticky matches that premise, keeps the
  nav reachable on the long policy pages (Task 3.4: "do not make 'no nav' the
  resting state of a page"), and is only safe now that the header sits outside
  any `filter`-animating ancestor. Consequence: the nav row gained
  `pb-4 sm:pb-5`, `--header-h` measures 98px, and page content starts ~16px
  lower than before.
- **`/login` and `/signup` are excluded** via `BARE_ROUTES` in `App.tsx`.
  `AuthPage` never had a site header — it puts a card over the hero clip with
  just the logo and the theme toggle. Hoisting a header onto it would add four
  links inviting the user away from the form they are mid-way through. The nav
  indicator is unaffected: auth shows no indicator either way.

### Structural facts the brief did not anticipate

- `LandingPage` does not use `PageShell` — it nested `SiteHeader` inside the
  hero stack over `HeroVideo`, which is why it needed its own fix.
- `AuthPage` uses neither `PageShell` nor `SiteHeader`.
- `ProfilePage` returns three separate `PageShell`s (loading / error / loaded),
  which is the strongest argument for the route container's `min-height` in 1.1.

### Verification — hoist alone, port 5199

`--header-h: 98px`; `<header>` computed `position: sticky`; nav row rect
`top: 0, height: 97.6`.

- **Four `fullHeight` pages, document overflow (`scrollHeight - clientHeight`):**
  `/dictionary` **0**, `/text-to-sign` **0**, `/translation` **0**,
  `/lesson-play` **0**. `/dictionary` measured directly:
  `body.scrollHeight 778 === innerHeight 778`, `main` 97.6 → 777.6. No document
  scrollbar, and no header-height constant anywhere in the sizing chain.
- **Contained pages still scroll normally** (overflow in px): `/dashboard` 2298,
  `/team` 1025, `/privacy-policy` 2024, `/community` 530, `/admin-dashboard` 900,
  `/lessons` 783, `/profile/1` 244, `/contact` 747, `/cookie-policy` 1664,
  `/terms-of-service` 2188, `/accessibility` 2120. Every one renders its `h1` at
  `main` top 98.
- **Landing hero still sits below the header, clip still runs behind it:**
  `<video>` top `−0.4` (up to the viewport edge, under the pill), `#main` top
  `97.6` (copy below it). Document scroll range 3748px.
- **Header-less routes reserve nothing:** `/login` and `/signup` render 0
  `<header>` elements, 0 `nav[aria-label="Main"]`, and `--header-h` returns to
  `0px`.
- **Console:** no React, router or layout errors. The only errors are CORS
  preflight failures from the Django API on `:8000`, which allows origin `:5173`
  and not the `:5199` verify port — an artifact of verifying off the user's
  ports, not of this change.
- **Build:** `npm run build` clean — 2398 modules, CSS 67.57 kB, JS 629.27 kB,
  7.76s.
- **Lint:** still not runnable; `eslint` is not installed (pre-existing, see
  Phase G).

### Deliberately not done here

No motion of any kind, per "verify the hoist on its own, before adding any
motion". `ScrollToTop` was relocated but not yet rewritten — its
`behavior: 'instant'` change belongs to Task 2 and lands with that commit.

## Task 1 — Page transitions (blur-through, cinematic)

Two layers, kept apart on purpose:

1. the **route container** fades and scales — one element, no filter, driven by
   Motion through `AnimatePresence mode="wait"`;
2. the **content inside it** resolves from blurred to sharp, staggered and
   weighted by role, driven by the Web Animations API in `lib/routeReveal.ts`.

### Why the content half is not Motion

Three things were measured before the engine was written, and each one is a
reason the first Motion cut read as "laggy":

- **`willChange` is a MotionValue Motion owns.** Setting `style.willChange` on a
  `motion` element is overwritten on the next frame; Motion decides when a layer
  is promised and when it is dropped, and it keeps the promise for the life of the
  component in several paths. Layers that are never dropped are the cost paid on
  every later scroll and hover, not during the transition itself.
- **Motion applies styles by assignment and never deletes them.** An element that
  finishes a `filter` animation is left holding `filter: blur(0px)`. That is still
  a filter: still a containing block, still a composited layer, forever.
- **Exit hangs on object identity.** A `variants` object recreated each render
  makes `AnimatePresence` re-resolve the exit target mid-flight, and the promise
  that gates the incoming mount can simply not settle.

WAAPI has none of those. `element.animate()` hands `opacity`/`transform`/`filter`
straight to the compositor, `fill: 'backwards'` covers the delay without writing
anything to `element.style`, and the effect is *removed* on finish — so an element
lands on no filter at all rather than a zero-radius one. `will-change` is promised
by hand for exactly the length of one animation and withdrawn in `anim.finished`
(both the resolve and the reject path, so a cancelled animation releases too).

### The timings are the demo's cinematic mode, to the millisecond

`page-transition-demos.html`, cinematic = base × 2.2:

| | value |
|---|---|
| container exit | 330 ms → `scale(0.9775)` |
| hold between | 70 ms |
| container enter | 616 ms from `scale(1.018)` |
| transform origin | `50% 18%` |
| easing | `cubic-bezier(0.16, 1, 0.3, 1)` |
| reveal lead | 88 ms |
| reveal step | 121 ms |
| headline word step | 74.8 ms |
| grid extra lead / per card | 132 ms / 83.6 ms |
| blur / lift | `8 × 1.5 × weight` px / `12 × 1.5 × weight` px |
| exit blur / lift | 7.5 px / −6 px over 280 ms |

**The "faster and not as smooth" defect, found and fixed.** The first cut gave
every element one flat duration of 710 ms. 710 ms is what the *kicker* weight
resolves to. The demo's duration is a function of weight:

```
durationFor(w, mul) = 616 × mul × 1.15 × (0.9 + 0.15 × w)
```

so at cinematic the block is 744 ms, the headline 781 ms and the kicker 712 ms.
A flat value collapses the whole choreography onto the shortest of the three,
which is exactly the "faster, less smooth" the report described. Weights:
`h1` 1.35, block 1.0, card 0.9, canvas/camera stage 0.85, kicker 0.7.

### "Applied to all elements, not only to the text" — the actual cause

`flatten()` deliberately **skips any element that already carries an inline
`opacity` or `transform`**, because that means another animation owns it and
driving it too would fight. Every per-page Motion reveal — `useReveal` scroll
wrappers and `initial="hidden" animate="show"` mount staggers — writes exactly
that inline `opacity`. So the blocks that had their own reveal were precisely the
blocks the route walk stepped over: they faded themselves in on mount and never
blurred.

That is visible in the report's own screenshot: blurred headline and subtitle,
four **sharp** team cards underneath.

`lib/routeReveal` is now the single reveal system site-wide. Twelve files had a
competing driver; all twelve are converted:

| file | what was removed |
|---|---|
| `LandingPage.tsx` | `Section` `whileInView` stagger, CTA `useReveal` |
| `TeamPage.tsx` | two `useReveal` scroll reveals |
| `ContactUsPage.tsx` | mount stagger |
| `LessonsPage.tsx` | mount stagger |
| `components/ui/Prose.tsx` | `contentReveal` (all four policy pages) |
| `UserDashboard.tsx` | three `useReveal` bands + variant propagation |
| `AdminDashboard.tsx` | whole mount-stagger tree, one nesting level |
| `CommunityPage.tsx` | mount stagger (wrappers kept as plain `div`s) |
| `ProfilePage.tsx` | mount stagger (same) |
| `components/AIToolsPanel.tsx` | wrapper stagger + grid `fadeUp` |
| `components/UserManagementPanel.tsx` | wrapper stagger + two `fadeUp` blocks |
| `LessonPlayPage.tsx` | wrapper stagger + five `fadeUp` blocks |
| `TextToSignPage.tsx` | composer-bar mount fade |
| `AuthPage.tsx` | card stagger + six `fadeUp` children |

The last five were **not** in the original list; they were found by grepping for
`variants=` after the first nine were done. Five is the number that says the
right way to find these is a grep, not a reading.

`useReveal` is deleted from `lib/motion.ts` rather than kept-and-unused: what it
returns is the thing that breaks the transition, so leaving it in the façade is
leaving the trap armed. `listStagger` stays, with a comment narrowing it to lists
whose *items change* (an item added, a filter applied) — never a page's arrival.

**What survives as local animation**, because each is honest state feedback that
cannot collide with a route transition: `AIToolsPanel`'s result card (starts
`null`), `LessonPlayPage`'s word block (keyed on the sign index),
`UserDashboard`'s progress ring (`motion.circle`, a real figure, 68 px repaint),
`DropdownMenu`, `ToastStack`, `SiteHeader`'s mobile sheet.

### Measured: reveal targets per route

Counted by walking `flatten()` over each route at 1280 × 860 (a temporary
`public/__probe.js`, deleted before this commit). "Slots" are the reveal groups
the walk finds; "animations" is how many WAAPI animations they expand into.

| route | slots | animations | what the walk found |
|---|---|---|---|
| `/team` | 5 | 10 | 2 headline words, subtitle, **track of 5 member cards**, section, footer |
| `/` | 5 | 11 | hero block, 7 headline words, blurb, CTA, section heading |
| `/dictionary` | 3 | 6 | `h1`, track of 3, track of 2 |
| `/dashboard` | 3 | 9 | **tracks of 2, 3 and 4 cards** |
| `/translation` | 3 | 5 | track of 3, two blocks |
| `/text-to-sign` | 2 | 4 | track of 3, one block |
| `/lesson-play` | 4 | 10 | tracks of 2, 4 and 3, one block |

Before the `flatten()` fixes and the driver removal, `/team` was **2 slots → 8
animations** with the five member cards absent from the walk, and `/dashboard`,
`/lesson-play` and `/auth` contributed **nothing at all** — their entire content
tree was Motion-owned. The dashboard being the worst-reported page and the
dashboard having three whole tracks skipped are the same fact.

Departure from the demo, recorded: it blurs a grid **and** its cards. That is
parent-and-child blur — two composited layers for one visual result, which its
own notes warn against. Only the cards animate here; their delays are the demo's
to the millisecond.

### Measured: the white rectangle

`transform` — not only `filter` — creates a containing block, so every
`position: fixed` descendant of the animating route container was being clipped to
that box mid-transition. The full-viewport backdrop was one of them, which is why
the first paint of a new route showed a flat near-white band behind the floating
header pill and then snapped to full-bleed aurora when the animation ended.

Verified structurally after the fix, at 1280 × 860 on `/lesson-play`:

```
#page-backdrop        position: fixed, z-index 0, rect 1280 × 860 at top 0
  descendant of route container?   false
SiteHeader            descendant of route container?   false
```

Both are siblings of the route container now, not children: the container is
`relative z-10` over the `z-0` backdrop, and `SiteHeader` was hoisted into
`App.tsx` in Task 1.0. Neither can be clipped or blurred by it.

### Measured: the dictionary's infinitely tall skeleton

Diagnosis is flex main-size resolution. In a column flex container the main size
comes from `flex-basis`, so `flex-1` (= `flex: 1 1 0%`) makes a `height` on the
same element unreachable; `min-h-screen` is a *minimum*, so every `flex-1` under
it resolves against an indefinite height and an inner `overflow-y-auto` reports
its full content height instead of scrolling. The four pinned pages now take
`h-[calc(100svh_-_var(--header-h))] min-h-0 overflow-hidden` **instead of**
`flex-1`.

Measured on `/dictionary` at 1280 × 860 after the fix:

```
document.scrollHeight   860      (== innerHeight: the page itself does not scroll)
reveal root height      762
inner scroller height   676
inner scroller content  11704    (scrolls inside its box, as intended)
```

The container was ~11,888 px tall before. The 11,704 px is now content inside a
676 px scroller, which is the whole point.

`/translation`, `/text-to-sign` and `/lesson-play` all report
`document.scrollHeight === innerHeight === 860` too, so the same class of bug is
absent from the other three pinned pages.

### Measured: the canvas stage is never filtered

`blurs()` returns false for three cases — an element marked
`data-reveal="plain"`, anything `position: sticky | fixed`, and anything that *is*
or *contains* the canvas stage. Walking every ancestor of the `<canvas>` up to
`<body>` and reading computed `filter`:

```
/translation    filtered ancestors of canvas: []
/text-to-sign   filtered ancestors of canvas: []
/lesson-play    filtered ancestors of canvas: []
```

That rule is also why `Prose`'s `lg:sticky` contents list no longer needs a Motion
fade of its own: as a `sticky` element it gets opacity and `y` from the engine and
no filter, so it keeps sticking. Same for `DictionaryPage`'s sticky filter bar.

### Layer hygiene

- Four **static** `will-change` declarations were removed from `index.css`. A
  static `will-change: transform` in a stylesheet is a promise that never ends: it
  keeps a composited layer alive for the life of the page, so it is a cost on every
  later scroll and hover, paid to make one entrance cheaper.
- `grep -rn "will-change" frontend/src` → three comments, zero declarations.
- `grep -rn "willChange" frontend/src` → set/clear pairs only, in
  `routeReveal.ts` (`enter`, `exit`, `release`) and `RouteTransition.tsx`.
- `grep -rn "blur(0px)" frontend/src` → two hits, both WAAPI **keyframe** values
  (`to.filter` on enter, `from.filter` on exit). Never a settled DOM value: the
  effect is removed on finish, so the element holds no `filter` property at all.
- `grep -rn "stiffness" frontend/src` → `lib/transitions.ts` only. (Task 3's
  `INDICATOR_SPRING` will be the one addition.)
- Blur radius is clamped by area: `trim = min(1, sqrt(REF_AREA / (w × h)))`, floored
  at 0.45. Blur is priced per pixel of the layer it rasterises, so a hero-sized box
  at a card's radius is the most expensive frame on the page. The radius sheds, the
  duration does not — the choreography is unchanged, which is the right thing to
  trade under a 4× CPU throttle.
- `Aurora.jsx` yields a frame while `html[data-route-animating]` is set, and its
  colour ramp is memoised — it was allocating a new array per frame.

### Accessibility

- The headline split keeps the full text readable: an `sr-only` copy of the whole
  heading, with the per-word spans marked `aria-hidden`. A gradient `<em>` inside a
  heading survives because the splitter walks child nodes rather than reading
  `textContent`.
- Focus moves to the incoming `h1` / skip target on a `requestAnimationFrame`, and
  is **not** gated on the animation finishing — a keyboard user does not wait
  616 ms for the page to accept them.
- Reduced motion is a container crossfade only, ~90 ms out and ~130 ms in, with the
  content engine a complete no-op (no blur, no stagger, no split). It reads the
  OS toggle live through `useReducedMotionSafe`, so flipping the setting takes
  effect without a reload.

### Honest limits of this verification

- **The enter pass could not be watched.** The verification pane does not
  composite: `innerWidth`/`innerHeight` start at 0 until a viewport is forced,
  `document.timeline.currentTime` stays 0, rAF and IntersectionObserver do not
  fire, and Motion's container animation never appears in `document.getAnimations()`
  — so `AnimatePresence mode="wait"` never resolves and the incoming route never
  mounts. Screenshots fail. Everything above is either static DOM geometry,
  computed style, or a synchronous `flatten()` walk, all of which are real. The
  choreography *in flight* is not something this environment can show.
- Because animations never progress there, `will-change` was still present on
  reveal targets when probed. That is the environment, not the code:
  `anim.finished` is what releases it, and it cannot resolve on a paused timeline.
  In a real browser the resolve and reject paths both call `release()`.
- **`npm run lint` cannot run: eslint is not installed in this project.** That is
  pre-existing, not something this task changed. `npm run build` (`tsc -b && vite
  build`) is clean — 2401 modules, 17.76 s — and `tsc -b` is what catches the
  unused imports and dead bindings left behind by removing fourteen animation
  drivers.
- Before/after Performance-panel numbers are owed by Task 2 and are not in this
  section. Asserting an improvement without them would be exactly the kind of
  claim this file exists to avoid.

---

## Task 2 — Smooth scrolling, and the two mechanisms behind "laggy"

Reported, verbatim:

> * the transtions are good but there is still laggy effect when goes from page to
>   page it shuold be much more smoother please
> * when i go from page to page there is a lag/empty page apears for milliseconds
>   then it disappear and satrts to show the page component and those ms differs
>   from page to page some pages atkes less(like the team,contact) time some takes
>   more(like the dashboard and other pages) i dont want that please
> * i want current transtions but very clean and smooth and fast in loading but
>   with keeping the same cenimatic transtions
> * also when i go from page to page the motion background takes so much time to
>   appear which isvery poor and not what the user wants

Four bullets, two mechanisms. Neither of them was the choreography, which is why
none of the shipped timings changed: 330 ms out, a 70 ms beat, 616 ms in, lead 88,
step 121, word 74.8, grid 83.6, `[0.16, 1, 0.3, 1]`, origin `50% 18%`, weights
1.35 / 1.0 / 0.9 / 0.85 / 0.7. Every number in Task 1 is still the number.

### Mechanism 1 — `mode="wait"` *was* the empty page

`AnimatePresence mode="wait"` does not mount the incoming page until the outgoing
one's exit promise resolves. So the first frame after the exit is the browser
building a whole new tree: render, DOM creation, layout effects, WebGL init, first
layout, first paint. Until that finishes the last painted frame stays on screen —
and the last painted frame is the outgoing page at `opacity: 0`. An empty page.

That also explains the half of the report that looked like a separate bug. The
length of the blank *is* the incoming page's mount cost, so `/team` and `/contact`
were quick and `/dashboard` was not. It was never a variable animation; it was a
fixed animation followed by a variable stall.

The fix is to overlap. `mode` is gone, both containers are in the tree at once, and
the new page mounts on the **first** frame of the transition while the old one is
still fully opaque. What was a blank screen is now the outgoing page, unchanged, for
as long as the mount takes — which reads as click latency rather than as a flash of
nothing, and is the same on every route.

The picture is deliberately identical to the version that waited. Two numbers moved
to keep it that way, and only these two:

| | before | after |
|---|---|---|
| container entrance `delay` (`routeContainerFor`) | 0 | `(exit + hold) × k` = 400 ms |
| content reveal `offset` (`playEnter`) | — | `exit` = 330 ms |

330 + `gap` 70 + `lead` 88 = 488 ms, which is 88 ms after the container starts
entering at 400 ms — the same relationship the waiting version had. The page is
mounted, laid out, and invisible for 400 ms, then arrives on exactly the frame it
always did.

Three things had to come with it:

- **The outgoing container is pinned `position: fixed` at its measured rect** (one
  forced layout per navigation). Two containers in normal flow would stack: the new
  page pushed below the old one, the document the height of both, the scrollbar
  jumping twice. Pinned, the incoming page is the only thing in flow, so the
  document height and scrollbar are the new page's from the first frame. `fixed`
  rather than `absolute` specifically so the scroll reset that follows cannot drag
  it. It also gets `inert` + `aria-hidden` — it is a picture of a page that no
  longer exists, so it must not be clickable, tabbable, or read out, and `inert`
  blurs whatever inside it had focus, which is correct because focus is about to
  move to the new page's heading.
- **The scroll reset moved into the ref callback**, and `components/ScrollToTop.tsx`
  is deleted. A ref runs during the commit, before paint and before any layout
  effect inside the page; `ScrollToTop`'s `useEffect` ran after it. That matters
  because `flatten()` classifies a block as below-the-fold by its `rect.top`, so a
  walk taken at the old page's scroll offset defers half the new page to a scroll
  that never comes. Same behaviour otherwise, including deferring to the page's own
  handler when there is a hash.
- **Every prop on the container is now identity-stable.** `AnimatePresence`
  re-renders an exiting child from the element it stored, and Motion reads a new
  `animate` / `style` / callback object as a *changed target* — it restarts the
  animation the child is in the middle of, and the exit never resolves. So the
  style is a module constant, the props are memoised on `[feel, reduced]`, and the
  end-of-transition work is a timer instead of `onAnimationComplete`.

`will-change` is promised in JS at the start of the transition and withdrawn by a
timer at its end (1016 ms), never in a class — a static `will-change` in a
stylesheet keeps a composited layer alive for the life of the page.

### Mechanism 2 — the background was being rebuilt, then frozen

Two independent causes, both of which had to go.

**It was destroyed and rebuilt on every navigation.** Fifteen pages each passed
their own `background={<AuroraBackground />}` to `PageShell`, which portalled it
into `#page-backdrop`. The portal was right about *where* the layer belongs —
outside the animated route container, which animates `transform` and therefore
becomes a containing block that clips a `position: fixed` child to its own box (the
flat band that used to appear across the top of an incoming page and fill in
afterwards). It was wrong about *when*. All fifteen passed the identical element, so
the prop carried no information, and navigating between any two of them unmounted
one copy and mounted another: Aurora's cleanup calls
`WEBGL_lose_context().loseContext()`, and the next copy compiles the simplex-noise
fragment shader again, synchronously, inside a `useEffect` — in the frame the reader
was already waiting on.

**And then the new context sat blank.** `data-route-animating` is what tells
Aurora's frame loop to yield, and it was only ever cleared by the 1600 ms `SETTLE`
timeout. A freshly built context therefore painted its first frame 1.6 s after the
click — 584 ms *after* the transition it was supposed to be protecting had already
finished.

So: `AuroraBackground` is mounted once, by `App`, directly in `#page-backdrop`. One
WebGL context per session. The routes that cover it completely (`/`, `/login`,
`/signup`) hide it with an opacity class and pass a new `paused` prop instead of
unmounting it — `paused` is read live in the frame loop, so it is not part of
Aurora's setup key and toggling it never rebuilds anything. A `frames > 0` guard
sits in front of both yields, so whatever else is true the canvas always draws its
first frame; a layer that is blank because it never rendered looks exactly like one
that is broken.

`data-route-animating` is now cleared on a timer at `exit + hold + enter` = 1016 ms,
which is the transition's real end. `SETTLE` is demoted to a ceiling — the value
that guarantees an arithmetic bug can only release the ambient animations early,
never leave them frozen for the session.

Two by-products, both wanted: `PageShell` loses the `useLayoutEffect` + `setHost`
pair that used to force a second render of every page on mount, and it loses the
`background` prop entirely, so there is no longer a way for a page to acquire a
second aurora by accident.

### What changed, counted

| | Before | After |
| --- | --- | --- |
| Blank frame between two pages | 400 ms + the incoming page's mount cost (variable per route) | none — a constant 400 ms of the old page fading |
| Route containers in the DOM mid-transition | 1 | 2 (deliberate; the outgoing one is pinned and `inert`) |
| WebGL contexts created/destroyed per navigation | 1 | 0 |
| Pages passing their own `<AuroraBackground />` | 15 files, 16 call sites | 0 |
| First aurora frame after a navigation | 1600 ms | 0 ms |
| `data-route-animating` hold | 1600 ms, fixed | 1016 ms (the transition's end); 1600 ms is now only a ceiling |
| Renders per page mount | 2 (`PageShell`'s host state) | 1 |
| Infinite animations of paint properties | 2 | 0 |
| Programmatic smooth scrolls racing a route enter | 1 | 0 |
| Programmatic scrolls ignoring `prefers-reduced-motion` | 1 | 0 |
| Components deleted | — | 1 (`ScrollToTop.tsx`) |
| Build | — | 2400 modules, 6.10 s, CSS 67.97 kB / JS 635.90 kB |

The three scroll rows are worth naming individually, because "smooth scrolling" was
Task 2's actual title and none of them were about a scrolling library.

- The two infinite paint animations were `@keyframes shimmer`, which swept
  `background-position` (a paint property — it re-rasterises every frame, forever,
  on every card that used it), now deleted; and the card dust, moved from animating
  its position to a compositor `transform` on `.card-dust::before`.
- `LandingPage`'s deep-link handler ran a `behavior: 'smooth'` scroll from an
  effect, which starts *after* paint and therefore animated the page under a reveal
  that was measuring which blocks were above the fold. It is now a pre-paint
  `useLayoutEffect` with `behavior: 'instant'`.
- `SiteHeader`'s `HashLink` passed `behavior: 'smooth'` unconditionally. CSS
  `scroll-behavior` is overridden to `auto` under reduced motion, but a JS
  `scrollTo` with an explicit `behavior` is not — that override does not apply to
  it. It now passes `'auto'` when the reader has asked for reduced motion.

### Judgement calls, written down

**No scroll-hijacking library was added** (Task 2.3). Nothing in this task needed
one; every symptom traced to work being done in the wrong frame, and a library would
have added a second scroll authority on top of `scroll-behavior`, the route reset and
the reveal's fold measurement.

**`content-visibility: auto` went on one site, not five.** The brief named the four
policy pages and `CommunityPage`. It is applied to the community feed cards
(`.cv-auto` with `[--cv-h:300px]` as the size estimate) and deliberately *not* to
the policy pages. Those pages have a table of contents, which is a primary
interaction: jumping to an anchor past sections that are still skipped means the
browser resolves the target from guessed heights, scrolls there, then corrects as the
real content is laid out — the reader lands off-target. The layout cost being avoided
on a 109–155-line text-only page is negligible; the regression is not.

**`content-visibility: auto` can never go on a `GlowCard`.** It implies
`contain: layout style paint`, and paint containment clips descendants to the
element's box — the card's bloom hangs 62–76 px outside it, so containment would cut
the effect off at the border. Recorded here as a standing rule rather than a note on
one commit.

**react-router's `v7_startTransition` flag was considered and not enabled.** It would
make the route render interruptible, but at that point the exit animation has not
started, so the win is limited to keeping the page responsive during the render — and
it changes navigation semantics across the whole site. It is the remaining lever, not
part of this task.

Also fixed in passing: the skip link, which pointed at a `#main` that is now one of
two during a transition. `LandingPage` still has no `<main>` landmark of its own —
found while chasing that, out of scope here, and left for the page's own pass.

The skip link was a real defect the two-container overlap introduced, so it is fixed
here rather than deferred. `href="#main"` resolves a fragment to the *first* matching
element in document order, and for the 400 ms a reader is most likely to press it that
is the outgoing page's `#main` — which is `inert`, so the browser refuses to focus it
and the link silently does nothing. It now resolves the last `#main` that is not
inside an `inert` subtree, focuses it programmatically with `tabindex="-1"`, and
scrolls separately with `behavior: 'auto'` so `scroll-padding-top` and the
reduced-motion override both still apply. Verified mid-transition: with two `#main`s
in the document and the first one inert, focus landed on index 1 of 2 with
`focusedIsInert: false`.

### Verified, not assumed

Taken in a preview pane against a running dev server, one client-side navigation at a
time. What was actually observed:

- **The aurora survives a navigation.** A witness property was written onto the
  canvas element before the click and read back after: `sameCanvasNode: true`,
  `witnessSurvived: "W1"`, with exactly one `.aurora-layer` and one aurora canvas in
  the document. That is the direct evidence for "no context destroyed, no shader
  recompiled" — the countable claim behind the user's fourth bullet.
- **Two pages really are in the tree at once.** `[data-reveal-root]` count went
  `1 → 2` during the transition and back to `1` after it.
- **The ghost is out of the layout and out of reach.** The outgoing container
  measured `position: fixed; top: 98px; z-index: 20; pointer-events: none` with
  `inert` and `aria-hidden="true"` present, and `visibility: hidden` once the
  failsafe fired.
- **The scroll reset lands before paint.** Navigated from a scroll offset of 400;
  `scrollY` read `0` on the incoming page, with the ghost unmoved.
- **Focus moves to the incoming heading.** `activeEl: "H1#"`, `focusInLive: true`.
  This one caught a real defect: the first version deferred everything to
  `requestAnimationFrame`, and the probe returned `focused: "BODY"`. Focusing
  synchronously first (valid — React commits a subtree's DOM before attaching the
  parent's ref) with rAF only as a retry is what made it work.
- **The backdrop gate follows the route.** `backdropClass` flips to `opacity-0` on
  `/` and back to `opacity-100` on an ambient route.

### What I could not verify, stated plainly

Task 2.4 asked for Performance-recording numbers rather than an assertion that things
got faster. **I cannot take that recording**, and the numbers in the table above are
therefore counts of mechanisms and measured DOM/timing state — not frame times.

The preview pane I verify in does not composite. Concretely: `document.timeline.currentTime`
stays at 0, `requestAnimationFrame` and `IntersectionObserver` never fire, CSS
transitions do not advance (a computed `opacity` reads its start value forever), and
Motion's container animation never resolves its exit — which is why the `GHOST_SLACK`
failsafe is what keeps the pane usable at all. A tool that reports timing in an
environment where the clock does not run would be reporting fiction. Two smaller pane
facts, recorded so the next person does not lose an hour to them: `innerWidth`/
`innerHeight` are 0 until an explicit `preview_resize` size is set (the `desktop`
preset *clears* emulation, and clicks then fail at `(0, 0)`), and reading the DOM in
the same evaluation as a `.click()` returns pre-commit state — it takes a second call.

So the frame-level confirmation has to come from a real browser. What to record, on
`/dashboard` (the page the user named as worst) with a 4× CPU throttle:

1. A Performance profile across one click, checking for a gap between the click and
   the first paint of the new page — that gap is what this task removed.
2. Layers panel counts before, during and after a navigation: the route container
   should hold a layer for the length of the transition and give it back at the end.
3. Under throttling, the degradation should be blur radius before duration.

Two other honest gaps. **`npm run lint` cannot run in this repo — eslint is not
installed** (pre-existing; no config or binary to invoke), so "lint clean" is not
something I can claim for any commit in this brief; `npm run build` (`tsc -b && vite
build`) is clean and is the check that did run. And the CORS errors in the pane
console for `localhost:8000/api/users/1/profile/` are the backend rejecting the
verification port, not a regression — the user's own dev server on 3001/5173 is the
allowed origin.

---

## Task 3 — the nav indicator, rebuilt as a `FluidTabs` fill

Brief: take the motion of the `FluidTabs` demo, not its roles. One new spring for
every selection in the app. Restore the nav on the working screens as a condensed
icon rail. Turn the indicator from an underline into a fill.

### The indicator was invisible to exactly the people who had one

`FOCUS_PATHS` — the screens that dropped the nav pill down to a logo and an account
menu — is `/translation`, `/text-to-sign`, `/dictionary`, `/lessons`, `/lesson-play`,
`/community`. `APP_LINKS`, the nav a signed-in reader gets, is `/text-to-sign`,
`/dictionary`, `/lessons`, `/community`.

All four app links are in `FOCUS_PATHS`. So for a signed-in user the nav was hidden
on every page the nav could point at, and the indicator had a page to mark on none of
them. It only ever appeared for signed-out visitors on `/team` and `/contact`.

The fix is not to bring the labels back — the objection they were removed for is
real, a second row of labelled pills does compete with a camera feed's own controls
for the same strip of screen. It is to keep the links and drop the labels. Measured in
the pane, the four signed-in labels are 89 + 97 + 83 + 106 = 375px wide; the same four
as glyphs are 4 × 44 = 176px. Just under 200px back, and the row still says everything
it said. `/lessons` verified: five links (dashboard logo included), each `44 × 44`,
each with an `aria-label` *and* a `title`, the active one carrying `aria-current="page"`
and the fill.

### Underline → fill

The old indicator was `layoutId="nav-underline"`, `-bottom-0.5 h-0.5`, driven by
`spring('snap')`. Two reasons it had to change, in this order:

1. **A 2px rule under a 44×44 glyph reads as an artefact, not a state.** With labels
   there is a word for the rule to underline. With a glyph there is a square, and a
   hairline under one edge of it looks like a rendering bug.
2. `spring('snap')` in the *motion* family is stiffness 1204.1 / damping 69.1. Those
   numbers were fitted against a measured ~150ms opacity change. The nav indicator is
   a projected layout animation whose distance is whatever the gap between two links
   happens to be — 40px between two glyphs, ~300px across the public bar. At 300px
   `snap` is visibly abrupt; at 40px the softer `ui` tier overshoots.

So: one absolutely positioned `bg-accent` fill at `inset-0`, `rounded-full`, sibling
to the label rather than a background on it, so projection can move it without
touching the text.

### One new spring, and only one

```ts
export const INDICATOR_SPRING: Transition = {
    type: 'spring',
    stiffness: 380,
    damping: 34,
    mass: 0.75,
}
```

`mass: 0.75` is also *why this cannot be a token*: `SpringToken` in
`lib/transitions.ts` documents `mass` as "1 by construction", and that file is
generated — hand-editing it is how the generated set and the shipped set drift apart.

Three call sites share it: `Pill.tsx`'s `Thumb`, the nav indicator, and `FluidTabs`.
A selection moving anywhere in the app now moves at one speed.

None of the three reaches it directly. They all call `useIndicatorTransition()`,
which returns `{ duration: 0 }` under `useReducedMotionSafe()` — reduced motion gets
*an indicator that does not travel*, not no indicator. Routing it through a hook is
what makes the reduced-motion form impossible to forget at a call site.

`grep -rn "stiffness" frontend/src` → `lib/transitions.ts` (generated) and this one
constant. Nothing else. `Drawer`'s `spring('gentle')` and `Button`'s `spring('snap')`
were left exactly as they were, as instructed.

### The label colour flip is CSS, and the numbers are written twice

`LABEL_TRANSITION = { duration: 0.28, ease: [0.32, 0.72, 0, 1] }` and
`LABEL_COLOR_CLASS = 'transition-colors duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'`
hold the same two numbers, on purpose, adjacent so that changing one alone is hard to
miss.

The duplication is not avoidable. Every label colour in this app is a `var()`-backed
token, and Motion cannot interpolate a `var()`, so the flip has to be a CSS
transition. And Tailwind reads class names out of the *source text*, so an arbitrary
value cannot be assembled from an object at runtime. Verified in the built CSS:
`280ms` and `cubic-bezier(.32,.72,0,1)` are both present in
`dist/assets/index-C12vzVzm.css`.

The object form currently has no Motion consumer. Its doc comment says so rather than
claiming otherwise — it is the canonical number the class string is derived from.

The flip runs slightly slower than the fill so the two land together; a label that
turns before the fill arrives reads as two separate events.

### Roles: taken where a panel swaps, refused where it does not

| Control | Role | Why |
| --- | --- | --- |
| `SiteHeader` nav | `<nav aria-label>` + `NavLink` + `aria-current="page"` | Links. Each is a URL. |
| `AdminDashboard` sections | real `tablist` (`FluidTabs`) | Selecting one **replaces** the region below with a different one. |
| `DictionaryPage` tier filter | `Segmented`, `aria-pressed` | Narrows a list **in place**. No panel. |
| `TranslationModes` | `SegmentedNav`, links | Each mode is its own URL — shareable, bookmarkable, back-button. |

Announcing the dictionary filter as a tab would promise a panel relationship that
does not exist. The motion is identical either way; only the announcement differs.

`AdminDashboard` is now a genuine APG automatic-activation tablist. Verified in the
pane, one assertion per line:

- three tabs, each `44` tall, one `tabindex="0"` and two `-1` — one tab stop for the strip
- `aria-selected` true on exactly one
- ids agree both ways: `admin-tab-user-management` ⇄ `admin-panel-user-management`
- ArrowRight `user-management` → `ai-tools`: selection, focus, `?tab=`, and the panel's ids all moved together
- ArrowRight from the last tab wrapped to the first (a tablist is a ring, not a slider)
- `End` → `ai-tools`, `Home` → `dashboard`
- the panel is `role="tabpanel"` `tabIndex={-1}`, so following `aria-controls` lands somewhere even though the first thing inside is a heading, not a control

Panel ids are never passed around. `tabIds(idBase, value)` derives both halves from
one prefix, and both the strip and the page call it — there is no id to get wrong.

### Two nav forms, one `layoutId`

`NAV_INDICATOR = 'nav-indicator'` is shared by the labelled pill and the glyph rail.
The two never render at the same time, and `SiteHeader` lives above the animated
route container so it never unmounts — so navigating from `/team` (labels) to
`/lessons` (rail) hands the *same* fill from one form to the other.

Evidence it travels rather than snapping, captured mid-flight in the pane after a
click from `/team` (66px wide) to `/contact` (84px wide):

```
fill inline style: transform: translate3d(-78.7344px, 0px, 0px) scale(0.788037, 1);
                   transform-origin: 50% 50% 0px; opacity: 1;
fill box: x 691, w 66      link box: x 761, w 84
```

Motion has placed the fill back at `/team`'s box and is animating it to identity at
`/contact`'s. It is frozen at that first frame because the verification pane never
advances `requestAnimationFrame` — which is itself the proof, since an indicator that
merely reappeared in place would carry no inline transform at all. Note *what* is
animating: `translate3d` and `scale`, not `width` or `left`. And exactly one fill
exists in the document, not one per link.

### Hash links get no indicator. That is the choice, written down

The brief offered two options: reuse `Prose.tsx`'s `useActiveSection`, or give hash
links no indicator. **No indicator.**

The fill is bound to `aria-current="page"`. A scroll position is not a page. An
indicator that slid as the reader scrolled the landing page would claim a navigation
that had not happened — which is the "honesty of state" non-negotiable, in the small.
The practical cost of the other option seals it: it would mean running a scroll-spy
for landing-page ids on every route in the app, since the header is mounted once and
outlives every page.

Verified signed-out on `/team`: `/#features` and `/#about` carry no fill; `/team`
carries `aria-current="page"` and the fill.

### `FluidTabs`: what could not come across, and what it became

Four things in the demo could not be copied as-is. Each is recorded in the file's
header comment, not just here:

| Demo | Here | Why |
| --- | --- | --- |
| `use(FluidTabsContext)` | `useContext` | `use` is React 19. This app is 18.3.1. |
| `"use client"` | dropped | A Next.js App Router directive. No server rendering here; left in, it would be decoration. |
| `cn()` from `@/lib/utils` | template strings | `clsx` is **not** in `package.json`, `vite.config.ts` aliases only `motion`/`motion/react` (no `@`), and no new dependency is allowed. Template strings are what every other component in this repo already does. |
| shadcn palette | app tokens | `bg-muted`/`bg-background` → `bg-surface`/`bg-card`/`bg-page`; `bg-primary` → `bg-accent`; `text-primary-foreground` → `text-on-accent`; `ring` → `ring-accent/40`. |

What *is* taken verbatim is the shape of the motion: one absolutely positioned fill
carrying a `layoutId`, so projection moves it between tabs instead of cross-fading
two of them, with the label colour on a separate, slightly slower curve.

`[&_svg]:size-[18px]` — an arbitrary variant with a descendant combinator, supported
since Tailwind 3.1 — compiles under 3.4 as written. Confirmed in the built CSS:
`svg{width:18px`. It sizes whatever icon a caller passes without threading a `size`
prop through every tab.

### Also fixed: the mobile menu was hidden on the working screens

The hamburger used to be gated on the same flag as the desktop pill, so on the six
`FOCUS_PATHS` a narrow viewport got no nav *and* no way to reach one. It is now
ungated. Verified at 375px on `/lessons`: the `Open menu` button is `44 × 44` with
`aria-controls="nav-sheet"`; opening it traps focus inside the sheet, sets
`aria-expanded="true"`, and lists all four links at 44px each with `aria-current`
on `/lessons`.

### Checks

- `npm run build` clean — `tsc -b && vite build`, 2401 modules, 9.17s, CSS 68.90 kB (gzip 13.29), JS 638.75 kB (gzip 198.92)
- `grep -rn "stiffness" frontend/src` → `transitions.ts` + `INDICATOR_SPRING` only
- `grep -rn "blur(0px)" frontend/src` → two hits, both WAAPI keyframes in `routeReveal.ts`
- `grep -rn "will-change" frontend/src` → comments only, no declarations
- `grep -rn "layoutId" frontend/src` → three owners: `NAV_INDICATOR`, `FluidTabs`'s per-instance id, `Pill`'s per-instance thumb id. No two strips share one.
- console on the admin route: only the pre-existing CORS rejections for the verification port

### Not verified, stated plainly

**Reduced motion could not be exercised.** The pane offers no
`prefers-reduced-motion` emulation, so `useIndicatorTransition()` returning
`{ duration: 0 }` is verified by reading it, not by watching it. The same for
`motion-reduce:transition-none` on the label flip.

**No screenshot.** The pane refuses one — "not displayed, so the page is not
compositing frames" — which is the same limitation that freezes the projection at its
first frame. Every claim above is a DOM or CSS measurement, not a look at a picture.

**Perceived smoothness of the fill's travel is unmeasured here** for the same reason.
What to check in a real browser: click across the widest gap in the public bar (`How
it works` → `Contact`) and the narrowest in the rail (two adjacent glyphs), and
confirm one spring reads as deliberate at both distances — that is the whole reason
`INDICATOR_SPRING` exists instead of a tier.

---

## Task 4 — `InteractiveHoverButton`, absorbed as a `sweep` variant

The demo is a self-contained component: its own element, its own padding scale,
its own arrow, its own colours. Dropping it in would have given the app two
button systems that happen to look similar — one that knows about `size`,
`disabled`, `withArrow`, `ButtonLink` and the 44px floor, and one that knows
about none of them. So there is no new component. `sweep` is a sixth entry in
`ButtonVariant`, and every button and link in the app can take it:

```tsx
export type ButtonVariant = 'primary' | 'outline' | 'subtle' | 'ghost' | 'danger' | 'sweep';
```

At rest it is `outline` exactly — same hairline accent border, same accent text —
so a page can mix the two and they read as one family. What it deliberately does
*not* inherit is `outline`'s `hover:bg-accent`: the fill is a layer of its own,
and two things painting the same background flashes on the frame the sweep
starts.

### The six defects, and what each one became

**1. Duplicated `children`, neither copy hidden.** The demo renders the label
twice and hides neither, so a screen reader announces "Open the translator Open
the translator". Now exactly one copy is in the accessible tree: the fill and the
incoming label both carry `aria-hidden="true"`, and only the resting span is
exposed. Verified in the accessibility snapshot rather than by reading the JSX —
on `/login` the control is one node, `button: "Sign in"`, with a single
`StaticText` child, while `textContent` still reads the words twice, which is
exactly the shape you want.

**2. The two copies said different things.** WCAG 2.5.3 Label in Name: whatever
is visible after the sweep has to be the name the control answers to by voice. In
the demo the second copy was free text. Both layers now render the same
`children`, so they cannot drift — verified per surface as
`restText === inText`: `"Sign in"`, `"Start"`, `"Show every word"`, `"Sign in to
translate"`.

**3. `transition-all`.** Replaced with three named property lists — `clip-path`
on the fill, `opacity, transform` on the two label layers. `transition-all` on a
control that also changes `border-color` on hover means the border animates on
the sweep's 460ms curve instead of its own, and it means every property the
cascade touches later becomes an animation nobody asked for.

**4. `scale-[100.8]`.** That number is a guess about how wide the button is: a
circle scaled by a fixed factor either fails to cover a wide button or overshoots
a narrow one, and 100.8 is the factor that happened to work for the demo's own
width. The brief offered `2 × hypot(w, h)`, which is correct but needs a measured
width — a `ResizeObserver` or a layout read per button. `clip-path: circle()`
needs neither, because a percentage radius resolves against the element's own
reference diagonal: as a box gets wider, the ratio of far-corner distance to that
reference tends to √2 ≈ 142%, so **160% covers any button at any width with no
arithmetic at all**. The resting dot is the same circle at `4px`, which is why
there is one animated property and not two.

**5. Hover was the only trigger, and it was ungated.** Two problems in one. A
keyboard user got no sweep at all, so `:focus-visible` is now a trigger
alongside `:hover`. And this repo does not enable
`future.hoverOnlyWhenSupported`, so Tailwind's `hover:` compiles to a bare
`:hover` that *sticks* after a tap on a touchscreen — the fill would flood and
stay. Every hover rule therefore sits inside `@media (hover: hover) and (pointer:
fine)`, while the `:focus-visible` rules stay ungated, because a focus ring is
meaningful on any input type.

**6. Its own arrow glyph, and a latent RTL bug.** The demo drew its own arrow;
this one comes from `components/ui/icons.ts` like every other icon in the app.
The RTL half was a real defect in `Button.tsx`'s existing `Arrow`, not a new one:

```tsx
<span aria-hidden="true" className="inline-flex shrink-0 items-center [[dir='rtl']_&]:-scale-x-100">
    <span className="... group-hover:translate-x-1 motion-reduce:transform-none">
        {children ?? <ArrowForward className="size-[1.1em]" strokeWidth={2.25} />}
    </span>
</span>
```

It used to be a literal `→`. U+2192 RIGHTWARDS ARROW is **bidi-neutral** — it does
not mirror itself inside an Arabic run — and `translate-x-1` nudged it right
whichever way the text ran. In Arabic that was a forward arrow pointing back at
the words it followed, moving away from where forward is. This app renders Arabic
on nearly every screen, so it was live, not hypothetical.

Both halves are fixed by one declaration: `scaleX(-1)` on the **outer** span. A
parent's mirror applies to its descendants' transforms too, so the inner span's
`+4px` nudge becomes a visual `-4px` for free — one declaration instead of two
competing ones. Verified in the DOM: `arrowOuterTransform` is
`matrix(-1, 0, 0, 1, 0, 0)` under `dir="rtl"` and `none` when LTR is restored.

### Why the moving parts are CSS in `index.css`, not Tailwind classes

Three reasons that are all the same reason — the cascade has to be readable:

1. The hover trigger must sit inside `@media (hover: hover) and (pointer: fine)`,
   which is defect 5 above.
2. The RTL flip must beat its LTR counterpart. Tailwind 3.4.19 registers
   `addVariant('rtl', '&:where([dir="rtl"], [dir="rtl"] *)')`, and `:where()`
   contributes **zero specificity** — so `rtl:` versus its LTR sibling is decided
   by variant *sort order*, not by specificity. A plain `[dir='rtl'] .btn-sweep`
   selector is decided by specificity, which is a rule you can check by reading.
3. The reduced-motion form has to out-shout the global blanket at `index.css`
   199–210, which puts `transition-duration: 0.01ms !important` on `*`. Beating an
   `!important` needs an `!important`, and there are exactly two — both on
   `transition: opacity 120ms linear`.

Expressed as stacked arbitrary variants all three become unreadable strings whose
cascade you have to compile to check. In `index.css` they are 16 rules you can
read, and the repo already keeps interaction CSS that needs a media query there
(`.tile`, `.glass-card-hover`, `.tile-arrow`).

### The RTL flip: one apparent bug that was the harness

The mirror is driven by two custom properties, so the trigger rules do not need
RTL twins:

```css
.btn-sweep            { --sweep-origin: 1.25rem;              --sweep-travel:  10px; }
[dir='rtl'] .btn-sweep { --sweep-origin: calc(100% - 1.25rem); --sweep-travel: -10px; }
```

Setting `dir="rtl"` at runtime and reading back appeared to show the substitution
failing: the custom properties flipped and inherited correctly, but
`clip-path` stayed at the LTR `circle(4px at calc(0% + 20px) 50%)` and the
incoming layer's `transform` stayed `matrix(1, 0, 0, 1, -10, 0)`. A forced reflow
changed nothing.

The cause was the harness, not the CSS. Those two properties carry transitions
(460ms and 300ms), the pane never advances rAF, so the transitions freeze on their
first frame and `getComputedStyle` keeps reporting the *pre-change* value. Zeroing
the transitions first and re-reading gives the right answer:

| | LTR | RTL |
|---|---|---|
| `.btn-sweep-fill` `clip-path` | `circle(4px at 20px 50%)` | `circle(4px at calc(100% - 20px) 50%)` |
| `.btn-sweep-in` `transform` | `matrix(1, 0, 0, 1, -10, 0)` | `matrix(1, 0, 0, 1, 10, 0)` |

Which is correct in both directions: the dot sits on the inline-start padding
edge, and the incoming label starts off-centre towards the inline start. No code
change was needed — worth recording because the same freeze will make any
transitioned property look broken in this pane.

### Where it went, and where it was refused

| Surface | Control | Why |
|---|---|---|
| `/` hero | both CTAs, `outline` → `sweep` | the page's one job |
| `/login` | submit, **resting state only** | see below |
| `/dictionary` | the empty state's new "Show every word" | the recovery *is* the action |
| `/lessons` | unit CTA when unfinished | "Start"/"Continue", not "Review" |

The auth submit is the honest-state case the brief names:

```tsx
<Button type="submit" variant={loading ? 'primary' : 'sweep'} disabled={loading} withArrow={!loading}>
```

Once the request is in flight the control is a plain filled button with a spinner.
A fill that floods on hover while the server is still deciding is motion promising
something that has not happened. The variant switch doubles as the signal that
the press landed — outline becomes solid accent.

`/lessons` gets it on exactly one row: the locked units are `subtle` + `disabled`
and must not animate at all, and a finished unit's "Review" stays a quiet
`outline`, because reviewing is not what the page is asking you to do next.

Refused, as instructed: `MultiStateButton`, `danger`, dense rows, and anything
inside a `GlowCard` that needs `overflow: hidden`. `IconButton` is excluded **at
the type level** rather than by a comment nobody reads —

```tsx
variant?: Exclude<ButtonVariant, 'sweep'>;
```

— because it needs two label layers and ~40px of horizontal padding to sweep
across, and a 44×44 square has neither; the words it would swap are not there to
begin with. Verified on `/`: `sweepOnDanger: 0`, `sweepInsideGlow: 0`, and no
`overflow: hidden` card ancestor on the hero CTA.

### One defect I introduced, and the measurements that found it

The dictionary empty state shipped as `size="sm"`. That is **36px tall** — under
the 44px floor — on the only way out of a dead end, on a page people reach on a
phone. It is now the default `md` at a measured 44px. Second reason, found the
same way: `--sweep-origin: 1.25rem` is calibrated to `md`'s 20px of inline
padding so the dot starts *on* the padding edge; at `sm`'s 14px it starts 6px
inside the first letter.

A first pass also claimed `sm` clipped the arrow. It does not, and the claim came
from misreading `scrollWidth`, which is the integer ceiling of the box width and
so reports 118 for a 117.84px box with nothing overflowing. Measured properly —
children plus gap against the content box — the incoming layer has **17.7px spare
at `md`** (123.9px of content in 141.6px) and **7.4px at `sm`**. Both fit. The
comments in the source now say that instead. The margin is one long label away
from not fitting, which is worth knowing but is not what happened here.

### Reduced motion: colour, and nothing else

The fill is already at `circle(160%)` — full coverage — and starts at `opacity: 0`.
Hover or focus fades it in over 120ms, and every `transform` in the block is
`none`. So the state change still reads, as a colour arriving, with no travel:

```css
@media (prefers-reduced-motion: reduce) {
  .btn-sweep-fill { clip-path: circle(160% at var(--sweep-origin) 50%); opacity: 0;
                    transition: opacity 120ms linear !important; }
  @media (hover: hover) and (pointer: fine) {
    .btn-sweep:hover .btn-sweep-fill { opacity: 1; }
  }
  .btn-sweep:focus-visible .btn-sweep-fill { opacity: 1; }
  /* …rest/in layers: transform: none, same 120ms opacity */
}
```

**A real bug caught by reading the built CSS, not the source.** That hover rule was
originally ungated and combined with the focus one, so under reduced motion a tap
on a touchscreen would have left the fill switched on permanently — the exact
defect the `@media (hover: hover)` gate exists to prevent, reintroduced inside the
reduced-motion block. Splitting it into a nested hover query plus a separate
ungated `:focus-visible` rule fixes it. Confirmed in
`dist/assets/index-89YvYUz4.css` by parsing the file for `@media` nesting — CSSOM
inspection is impossible in the pane, `cssRules` throws `SecurityError` — which
prints rule 13 as:

```
[@media (prefers-reduced-motion: reduce) >> @media (hover: hover) and (pointer: fine)]
    .btn-sweep:hover .btn-sweep-fill {opacity:1}
```

### Checks

- `npm run build` clean — `tsc -b && vite build`, 2401 modules, CSS 71.29 kB (gzip 13.68), JS 639.92 kB (gzip 199.16). CSS grew 2.39 kB over Task 3 for the 16 `.btn-sweep*` rules.
- All 16 rules present in the built stylesheet, in source order, with the right `@media` context — 6 at top level, 3 under `(hover: hover) and (pointer: fine)`, 3 `:focus-visible` at top level, 4 under `prefers-reduced-motion` (one of them doubly nested).
- `grep -rn "stiffness" frontend/src` → `transitions.ts` + `INDICATOR_SPRING` only
- `grep -rn "blur(0px)" frontend/src` → two hits, both WAAPI keyframes in `routeReveal.ts`
- `grep -rn "will-change" frontend/src` → comments plus `routeReveal.ts`/`RouteTransition.tsx`, every one set and cleared in JS. `sweep` adds none.
- `grep -rn "scale-\[100" frontend/src` → two hits, both comments explaining why the number is gone
- Per-surface DOM pass at 1280×900: `/` 174.06×44, `/login` 318×44, `/lessons` 95.14×44, `/dictionary` 143.56×44 — all ≥44px, all `overflow: hidden` + `isolation: isolate`, both layers `aria-hidden` where they should be, `restText === inText` on all four.
- `npm run lint` **cannot run** — eslint is not installed in this project. Pre-existing; not fixed here, and not claimed as passing.

### Not verified, stated plainly

**No layer counts and no before/after Performance numbers.** The brief asks for
both as numbers. The pane does not composite frames — it refuses screenshots for
that reason — and it never advances rAF, so there is no DevTools Layers panel and
no frame timeline to read here. Reporting invented numbers would be worse than
reporting none. What can be said from the code: `sweep` adds three elements per
button and animates `clip-path`, `opacity` and `transform` only, and sets no
`will-change` anywhere, so it promises no layer at all.

**`clip-path` is not a compositor property in Chrome**, so the fill repaints each
frame. That is a deliberate trade, and the honest version of it is: the fill layer
is a flat `rgb(var(--accent))` rectangle with no text, no border and no shadow —
the cheapest thing in the document to repaint — whereas the compositable
alternative needs a measured width per button, which is exactly the guess
`scale-[100.8]` was. Under a 4× CPU throttle the graceful degradation is the same
one Task 1 uses: reduce the radius the fill travels before reducing the duration.
Untested here, for the reasons above.

**Reduced motion was not exercised**, only read — in the source and then in the
built CSS with its `@media` nesting confirmed. The pane offers no
`prefers-reduced-motion` emulation.

**The mid-flight frames are unverifiable here.** Every state above is a resting or
triggered *computed style*, never a picture of the sweep in motion. What to check
in a real browser: hover the `/` hero CTA and confirm the dot leaves the left
padding edge rather than the corner; tab to it and confirm the same sweep fires on
`:focus-visible`; then set `dir="rtl"` on `<html>` and confirm the dot leaves the
*right* edge and the arrow points left while still nudging outward.

**`/dictionary` and `/lessons` were reached by writing a fake `access_token` into
`localStorage`**, because `ProtectedRoute` is a bare token check and the real API
is unreachable from the verification port (CORS). The layout and the button
geometry are real; anything that would have come from the server is not. The fake
token was removed afterwards.












