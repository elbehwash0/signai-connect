# SignAI Connect — animation application brief

> Paste everything below the line into Claude Code with cwd = `D:\mozakra\signai-connect`.
> `motion-lab` is a sibling repo at `D:\mozakra\motion-lab`.
> This brief was written from a full read of all 43 `.tsx` files in `frontend/src` (12,165 lines). Line numbers are from that read — re-verify before editing, they may have shifted.

---

# Mission

Apply the measured motion system in `../motion-lab` across the whole SignAI Connect frontend, page by page, element by element, until every interaction on the site moves with intent. The site already has *some* motion — a shared `fadeUp`/`stagger` set applied to page-level containers. That is the floor, not the goal. Almost nothing below the section level moves, almost nothing animates on the way *out*, and three components have hand-tuned springs that duplicate what motion-lab measured properly.

## Your authority

You may **add, remove, restructure or replace any element**, and **add any functionality or feature** you need in order to make the motion correct. If an interaction can't be animated well because the markup is wrong, change the markup. If a state doesn't exist that the motion needs (an `idle → sending → sent` on a form, a `copied` flag, a dismissible toast queue), add the state. If an element is decorative noise that gets in the way of a clean reveal, delete it. Motion quality is the objective that outranks preserving the current DOM.

Two things you may **not** trade away for motion:

1. **Accessibility.** Every existing `role`, `aria-*`, `aria-live`, focus trap, focus-visible ring, skip link, 44px touch target and label association stays correct. Motion that breaks a screen-reader announcement or a keyboard path is a regression, not a feature.
2. **Honesty of state.** A loading animation must not run when nothing is loading; a success animation must not fire before the request resolves. Do not fake progress.

## Non-negotiables

- Animate `transform`, `opacity`, `filter`, `clip-path` — the compositor-friendly set. `width`/`height`/`top`/`left` only via Motion's layout projection (`layout`, `layoutId`), never as raw animated values. `frontend/src/lib/motion.ts:1-12` already states this rule for the project; keep it.
- Every animation needs a reduced-motion form that still communicates the state change. Reduced motion means *less movement*, not *no feedback*.
- No new animation dependency. `framer-motion@13.1.1` is already installed and is the same engine as motion-lab's `motion@13.1.1`.
- **Do not open a browser to study motion.dev, and do not re-derive or re-measure anything.** The motion system is already built and measured — it lives in `../motion-lab` (the 8 components and the `transitions.ts` token file). Your job is to *apply* it, and where a component is missing, build it from the existing tokens. Never go back to the source site.
- Commit per page or per component, with the page named in the message. Keep a running `ANIMATION-PROGRESS.md` at the repo root so this work survives a context reset.

---

# 1. Read these first

Before writing any code, read these five files in `../motion-lab` end to end. Everything below assumes you know what is in them.

| file | why |
| --- | --- |
| `src/animations/registry.ts` | The 8 components that actually exist and are `verified`. Nothing else is built yet. |
| `src/lib/transitions.ts` | The token system: two families (`eased`, `motion`) × five tiers (`snap`, `lively`, `ui`, `gentle`, `ambient`), plus `stagger` and `travel` scales. GENERATED — never hand-edit; change `scripts/gen-transitions.mjs` if a value is wrong. |
| `src/lib/useReducedMotionSafe.tsx` | Live `prefers-reduced-motion` via `useSyncExternalStore`. Its header documents the bug it exists to fix. |
| `specs/*.md` | One spec per built component, with the measured from/to/duration/easing tables. When a component's feel seems wrong, the spec is the ground truth, not your taste. |
| `PROGRESS.md` | Status of all 68 inventoried animations. 8 verified, 17 `skip`, rest queued. |

The 8 components you have to work with:

| id | component | what it is |
| --- | --- | --- |
| c01 | `Accordion` | Disclosure with height projection + blur + icon rotate |
| c08 | `ArrowLink` / `ArrowLinkGlyph` | Link with a glyph that travels on hover, axis- and direction-aware |
| c17 | `MultiStateButton<T>` | Button that morphs between labelled states, with icon stroke-draw and layout width projection |
| c21 | `ProgressBar` / `ProgressBarGroup` | Value bar with optional benchmark marker, in-view or mount trigger, group stagger |
| c28 | `SegmentedToggle<T>` | Segmented control with a `layoutId` pill |
| c30 | `Skeleton` / `SkeletonReveal` | Shimmer band + mask-wipe or fade handoff to real content |
| c31 | `SmoothTabs<T>` | Tabs with a travelling pill and directional panel cross-fade |
| c38 | `ToastStack` / `useToasts` | Depth-stacked toast queue with escape dismiss |

Read each one's `README.md` for the props table before you use it. Do not guess prop names — several take transition overrides per sub-element (`panelTransition`, `iconTransition`, `pillTransition`, `panelExitTransition`, `colorTransition`) and getting the wrong one silently does nothing.

---

# 2. Integration reality — six things that will bite you

These are real, verified differences between the two repos. Solve all six in Phase A before porting a single component, or you will spend the rest of the job debugging symptoms.

**2.1 React 18 vs React 19.** SignAI runs `react@18.3.1`; motion-lab runs `react@19.2.8`. Read every component you port for React 19-only semantics — `use()`, ref-as-prop (no `forwardRef`), `useActionState`, the new `ref` cleanup function return. Any of these must be rewritten for 18. Do **not** upgrade SignAI to React 19 as part of this work; that is a separate, riskier change and `@react-oauth/google`, `ogl` and `react-router-dom@6.26` all need re-verification first. If you believe an upgrade is unavoidable for a specific component, say so and stop rather than doing it silently.

**2.2 `framer-motion` vs `motion`.** Same engine, two package names, same version 13.1.1. motion-lab imports from `motion/react`; SignAI has `framer-motion` installed. Pick **one** approach and apply it everywhere:

- *Preferred:* add a Vite `resolve.alias` mapping `motion/react` → `framer-motion` and `motion` → `framer-motion`, so ported files keep their original import lines and future re-ports are a straight copy. Add the matching `paths` entry in `tsconfig` so `tsc -b` agrees with Vite.
- *Fallback:* rewrite each import at port time. Cheaper to set up, but every future sync from motion-lab re-does the work.

Whichever you choose, write the decision at the top of `ANIMATION-PROGRESS.md`.

**2.3 Tailwind 3.4 vs 4.3.** SignAI is on `tailwindcss@3.4.10` with a `tailwind.config.js`; motion-lab is on 4.3.3 with CSS-first config. v4-only utilities fail **silently** — the class is emitted into the DOM and simply produces no style, so the component renders unstyled instead of erroring. After porting each component, grep its markup for v4-isms (`size-*`, arbitrary variant syntax new in v4, `bg-linear-*`, opacity shorthands v3 doesn't support, `@theme` references) and either rewrite to v3 equivalents or add the utility to `tailwind.config.js`. Confirm visually in the browser, not just by build success.

**2.4 The global 280ms colour transition in `index.css`.** `frontend/src/index.css` applies `transition-property: background-color, border-color, color, fill, stroke, box-shadow` with `280ms cubic-bezier(0.23, 1, 0.32, 1)` to a very wide selector list (`body, header, main, footer, section, aside, nav, h1–h4, p, span, a, li, label, small, strong, button, input, textarea, select, [class*='bg-card'], [class*='bg-surface'], [class*='bg-page']`). It exists for theme switching and it is the right call for that. But it fights every colour transition inside motion-lab components — a segmented toggle whose measured label colour change is 150ms will visibly lag at 280ms.

Fix: narrow the global rule so it applies during theme changes only. Add a `data-theme-changing` attribute (or a `.theme-transition` class) on `<html>` that `ThemeToggle.tsx` sets, then clears on `transitionend` or after a timeout, and scope the wide selector list under it. Then colour transitions inside components are governed by the component. Verify theme switching still looks smooth in both directions afterwards — this is a visible-everywhere change, so check it on at least the landing page, the dashboard and one policy page.

**2.5 The reduced-motion `!important` override in `index.css`.** There is a global block:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

This kills CSS animation and CSS transition, but framer-motion animates via WAAPI and inline style, so **JS motion is untouched by it**. The result today is two disagreeing reduced-motion paths: CSS effects vanish entirely, JS effects run at full strength. Keep the block (it is a good safety net for CSS you don't control) but make the JS path authoritative and consistent by routing every animated component through the hook in 2.6. Where a CSS keyframe animation carries real meaning (`pulse-ring`, the `animate-pulse` live dot, `animate-spin` spinners), that meaning currently disappears under reduced motion — replace those specific cases with a reduced-motion-aware equivalent that still communicates state (a static filled dot with a text label, an opacity-only pulse, a determinate or text-labelled loading state).

**2.6 `useMotion()` reads reduced-motion at mount only.** `frontend/src/lib/motion.ts` uses framer-motion's `useReducedMotion()` and compares `=== true`. That hook captures the media query at mount and never updates, so a user who toggles the OS setting mid-session keeps the old behaviour until reload. motion-lab's `src/lib/useReducedMotionSafe.tsx` fixes exactly this with `useSyncExternalStore`, and never returns `null`.

Fix: port `useReducedMotionSafe.tsx` into `frontend/src/lib/`, and rewrite `useMotion()` to use it. `useMotion()` is called in 19 files, so this single change upgrades reduced-motion correctness across the whole app before you touch any page. Keep `useMotion()`'s existing return shape so those 19 call sites don't need editing. Also port `ReducedMotionProvider` — you will want it to test reduced-motion variants without changing OS settings.

---

# 3. Global decisions to make once

**3.1 Default token family = `motion`, not `eased`.** motion-lab's `DEFAULT_FAMILY` is `'eased'`, but SignAI's existing `EASE` in `lib/motion.ts` is `[0.22, 1, 0.36, 1]` — which is exactly the `motion` family bezier. The site's current feel already *is* the `motion` family. So pass `family="motion"` and use `tier(name, 'motion')` / `spring(name, 'motion')` throughout, rather than inheriting the library default. Set this once in a project-level wrapper (see 3.2) instead of threading `family="motion"` through every call site.

The `motion` family is also the faster of the two, which suits an app-shell product: `motion.snap` is 0.15s, `motion.ui` is 0.30s, and its stagger scale is `{ tight 0.04, base 0.08, relaxed 0.15 }` against `eased`'s `{ 0.06, 0.12, 0.22 }`. Marketing surfaces (landing page, policy pages) may use `eased` deliberately for a slower, more editorial feel — if you do that, note per page which family you chose and why.

**3.2 Tier assignment, fixed for the whole project.** Decide this once and hold it, so the site feels like one system rather than 40 opinions:

| tier | use for |
| --- | --- |
| `snap` | Direct manipulation feedback: press, toggle, checkbox, reaction tap, segmented pill travel |
| `lively` | Hover glyph travel, small icon state changes, popover open |
| `ui` | The default for anything entering or leaving: dropdowns, drawers, panels, list items, toasts |
| `gentle` | Larger surfaces: modal/sheet, page-level section reveals, accordion panels |
| `ambient` | Continuous or decorative: background drift, orbs, halo sweep, shimmer |

**3.3 Rewrite `lib/motion.ts` as the project's motion façade.** Today it holds `EASE`, `fadeUp`, `fadeIn`, `scaleIn`, `stagger`, `sheet`, a `still` set and `useMotion()`. Keep those exported names — 19 files import them, and a rename is churn with no motion benefit — but re-derive their values from the ported motion-lab tokens instead of the hardcoded literals. `fadeUp`'s `y: 12` should become `travel.enter` from the `motion` family (24), or `travel.hover` (4) for small elements; the existing 12 is a guess sitting between two measured values. Add the new primitives the pages below need: a directional variant factory, a scroll-reveal wrapper, and a list-stagger helper that takes a tier name rather than a raw number.

**3.4 The `lib/skeleton.ts` naming trap.** `frontend/src/lib/skeleton.ts` is 786 lines and is **not** a loading skeleton — it is a canvas landmark/avatar renderer, an exact port of `sign_animator_v2.py` (800×600 virtual stage, letterboxed). Do not touch it when working on c30 Skeleton, do not import from it, and when you port c30 give it a name that can't collide (`LoadingSkeleton`, or keep it namespaced under `components/motion/`). Adding a second `skeleton` module in the same `lib/` folder is asking for a wrong-import bug.

**3.5 RTL.** Arabic content is real here: `index.css` sets `:lang(ar), [dir='rtl']` to Noto Sans Arabic, and `TranslationDashboard` renders recognised text in a `dir="rtl"` block. Every horizontal animation must be direction-aware. c08 `ArrowLink` already takes `reverse` and `axis`; c31 `SmoothTabs` panel direction and the `Drawer` slide-in `x: '100%'` do not. Resolve direction from the computed `dir` at the animating element, not from a global assumption, and mirror: drawer entry side, panel cross-fade direction, arrow travel, and any "next/previous" motion. Reduced-motion path is unaffected by direction.

**3.6 Where ported components live.** Put them in `frontend/src/components/motion/<name>/`, keeping motion-lab's folder shape (`index.ts`, `<Name>.tsx`, `<Name>.motion.ts`) so a future re-sync is a diff rather than an archaeology exercise. All tunable values stay in `<Name>.motion.ts`. Record in `ANIMATION-PROGRESS.md`, per component, which motion-lab commit you ported from.

---

# Phase A — Foundation (do this first, commit on its own)

1. Resolve the import-path strategy from 2.2 and prove it: build passes, one trivial `motion/react` import renders.
2. Port `src/lib/transitions.ts` and `src/lib/useReducedMotionSafe.tsx` from motion-lab into `frontend/src/lib/`. `transitions.ts` is generated — copy it, note the source commit, and don't hand-edit.
3. Rewrite `frontend/src/lib/motion.ts` per 3.3, including swapping `useMotion()` onto `useReducedMotionSafe`.
4. Scope the global colour transition per 2.4.
5. Handle the reduced-motion CSS/JS split per 2.5.
6. `npm run build` (`tsc -b && vite build`) and `npm run lint` clean. Walk every route in the browser and confirm **nothing changed visually yet** except theme-switch scoping. Phase A is a no-visible-regression phase.

Do not proceed until step 6 is genuinely clean. Everything after this compounds on it.

---

# Phase B — Replace the homegrown duplicates

Four places in the app hand-tuned a spring that motion-lab has already measured properly. Replacing them removes duplication *and* makes the whole site consistent, which is why this comes before the per-page work.

**B1 · `components/ui/Pill.tsx` → c28 `SegmentedToggle`.** `Thumb` uses `layoutId` with `{ type: 'spring', stiffness: 480, damping: 38 }` and `{ duration: 0 }` under reduced motion. Two consumers: `SegmentedNav` (react-router `NavLink`, `aria-current`) and `Segmented` (in-page state, `aria-pressed`). Replace the thumb mechanics with c28's measured pill and its `pillTransition` / `colorTransition` split. Keep both consumer shapes and both a11y patterns — c28 is generic over its item type, so `SegmentedNav` can stay link-based. `SEG_BASE` currently does `transition-colors duration-200`; that becomes c28's `colorTransition`, so remove the Tailwind class to avoid double-driving colour. Consumers to re-verify after: `AdminDashboard` tab switcher inside `PageHeading`, and `DictionaryPage`'s tier filter.

**B2 · `components/ui/SiteHeader.tsx` `nav-underline` → c31 `SmoothTabs` pill.** The header uses `layoutId="nav-underline"` with `{ spring, stiffness: 420, damping: 34 }` — a third, different spring for the same visual idea. Adopt c31's measured pill transition. The header is nav, not tabs, so take the pill mechanics and travel behaviour, not the panel cross-fade; keep the existing `aria-current` semantics rather than switching to `role="tablist"`. Note the existing behaviour where `FOCUS_PATHS` (`/translation`, `/text-to-sign`, `/dictionary`, `/lessons`, `/lesson-play`, `/community`) hides the link pill entirely — that transition (pill present → pill absent on route change) is currently instant and should animate out, not vanish.

**B3 · `components/ui/Button.tsx` `Arrow` + `LandingPage` `TextLink` → c08 `ArrowLink`.** Both do the same hover nudge in CSS (`group-hover:translate-x-0.5`, a flat 2px with no easing control). c08 has measured travel distance, axis, direction reversal and a separate `colorTransition`. Replace both. `Button`'s `withArrow` prop should keep its name and API; internally it renders `ArrowLinkGlyph`. `travel.hover` in the `motion` family is 4px, not 2 — trust the measurement.

**B4 · `pages/AuthPage.tsx` submit + `GoogleButton` → c17 `MultiStateButton`.** Today both swap label text and slot in `<ProgressActivity className="animate-spin" />` while `loading` is true, with no width projection — the button jumps. c17 exists precisely for this: `states` array with `{ value, label, iconPaths, announce, ariaLabel }`, layout width projection, icon stroke-draw, and `reducedMotion: 'measured' | 'static'`. Model the real states as `idle → submitting → error` (and `success` if you add the post-submit confirmation from §6.2). Keep `disabled={loading}`. The `announce` field is how the state change reaches assistive tech — populate it, don't leave it empty.

After B1–B4, delete the now-dead spring literals rather than leaving them commented out. Grep for `stiffness:` across `frontend/src` and confirm the only remaining values come from the token file.

---

# Phase C — The shared shell (highest leverage in the app)

These components appear on nearly every route, so fixing them raises the whole site at once. Do this before individual pages.

**C1 · `components/ui/SiteHeader.tsx` (335 lines).** Beyond B2: the header currently has one state. Add a scroll-condensed state — a shrink-on-scroll header. Build it directly, using the existing `transitions.ts` tokens (`gentle` tier, `motion` family); do **not** go back to motion.dev to study it. On scroll past a threshold the header reduces height, tightens padding, drops or shrinks the logo lockup, and gains a background/blur; on scroll back to top it restores. Use `layout` projection for the size change and drive the threshold with hysteresis so it can't flicker at the boundary. `PageShell` already has a `transparentHeader` mode and the header's pill classes switch on `transparent` — the condensed state must compose with that rather than fight it. Under reduced motion: snap between the two states with an opacity crossfade, no height animation.

The mobile sheet already uses `AnimatePresence` + `m.sheet` (`y: -8`, enter 0.22, exit 0.14) with `useFocusTrap` and `useDismiss`. Upgrade it to a proper sheet treatment built from the tokens — the current 8px slide is a token gesture, not a sheet. Keep the focus trap and dismiss behaviour exactly. Stagger the sheet's own links in on open (`stagger.tight`, `motion` family) and let them leave together rather than reverse-staggered, which reads as sluggish on exit.

**C2 · `components/ui/Drawer.tsx` (88 lines).** Used on **six** surfaces: `DictionaryPage` word list, `TranslationDashboard` history, `TextToSignPage` history, and three each on `CommunityPage` and `ProfilePage`. Currently: backdrop `bg-black/45 backdrop-blur-sm` opacity tween 0.2s, panel `x: '100%' → 0` with spring 360/36, body overflow lock, focus trap, right-anchored `sm:max-w-sm`. This is the fourth hand-tuned spring. Rebuild on the measured `gentle` tier of the `motion` family, make the entry side direction-aware per 3.5, and add a content stagger so the drawer's contents arrive after the panel rather than riding in pre-composed. Because six surfaces share it, one improvement here is six improvements. Keep the overflow lock and focus trap.

**C3 · `components/ui/DropdownMenu.tsx` (164 lines).** `role="menu"` with roving focus (ArrowUp/Down/Home/End/Tab), `AnimatePresence` + `m.sheet`, items as data (`MenuItem { label, icon, to, onSelect, tone, separated }`). Because items are already data, a stagger is nearly free: `stagger.tight` on enter, no stagger on exit, transform-origin at the trigger corner so it grows *from* the button instead of floating. Add `scaleIn`-style origin-aware entry. Roving focus must still land on the first item immediately on open — do not gate focus on animation completion.

**C4 · `components/ui/Card.tsx` (68 lines).** `transition-[transform,border-color,box-shadow,background-color] duration-200`; `interactive` adds `hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md`. The lift is fine in principle but it is a linear CSS default with no press state. Give `interactive` cards a proper press response (`snap` tier scale-down on `whileTap`) and move the lift onto the token easing. Cards are the most-repeated element in the app — appearing in `LessonsPage`, `TeamPage`, `ContactUsPage`, `AdminDashboard`, `CommunityPage`, `ProfilePage`, `UserDashboard` — so keep the change conservative and consistent. Do not add a hover scale on top of the lift; pick one.

**C5 · `components/ui/Field.tsx` (136 lines).** `CONTROL` has `transition-[border-color,box-shadow,background-color] duration-200` and `focus:ring-2 focus:ring-accent/40`; `INVALID` for the error state; `Wrapper` renders label/hint/error with `role="alert"`. The error currently appears instantly. Wrap it in `AnimatePresence` so validation messages fade+rise in and out, keeping `role="alert"` on the element that carries the text so the announcement still fires. Under reduced motion, opacity only. Add a shake **only** if you can keep it under ~120ms total and skip it entirely under reduced motion; a jitter that outlasts the read is worse than no jitter.

**C6 · `components/ui/Badge.tsx`, `components/ui/SiteFooter.tsx`.** CSS `transition-colors duration-200` only. Once 2.4 scopes the global colour rule, re-check both — they may be relying on the global rule for part of their hover feel. Route them through the token colour transition.

**C7 · Route transitions (new).** `App.tsx` renders routes with no transition; `ScrollToTop` jumps instantly. Add an `AnimatePresence` route wrapper keyed on `location.pathname`: outgoing page fades and drops slightly, incoming rises — `gentle` tier, and short (an exit longer than ~180ms makes navigation feel laggy). Two constraints: scroll restoration must still happen at the right moment (reset scroll on the *incoming* page's mount, not during the outgoing exit, or the user watches the old page scroll away), and focus must move to the new page's heading for keyboard users. Under reduced motion: crossfade only, no offset. Verify `ProtectedRoute` redirects don't produce a double transition.

---

# Phase D — Per-page, per-element map

This is the core of the job. Work the pages in the order given: public marketing first (lowest risk, most visible), then auth, then the app surfaces, then admin.

## D1 · `pages/LandingPage.tsx` (424 lines)

The most-seen page and the one with the biggest gap between current and possible.

**Hero.** `HeroVideo` with `scrim`, then a `motion.section variants={m.stagger}` over BadgeLink → `h1` → `p` → `ButtonLink`. The stagger exists but is the generic 0.06/0.04. Retune to `stagger.relaxed` on the `eased` family for editorial weight, and give the `h1` a distinct entrance from the body copy — currently all four children share one `fadeUp`. Consider per-line or per-word reveal on the `h1` via `clip-path` (motion-lab's queued **c33/c34 reveals**); if you do, the full text must be in one accessible node, not split into per-character spans that screen readers read letter by letter. `HeroVideo` has a `failed` state that currently swaps in silently — give it a crossfade, and note it uses framer-motion's `useReducedMotion` directly (fix per 2.6).

**`Section` helper — the highest-value single fix on this page.** It uses `whileInView` with `viewport={{ once: true, amount: 0.15 }}` and wraps **all children in ONE `m.fadeUp`**. That means the `Feature` and `Step` cards do not stagger individually — they are not motion elements at all, they ride inside one animating div. Restructure so `Section` renders a stagger parent and each `Feature`/`Step` is its own motion child. This one change transforms the entire scroll experience of the page. Use `stagger.base`, `amount: 0.2`, and keep `once: true` so scrolling back up doesn't re-run.

**`Feature` / `Step` cards.** Once individually animated: add hover lift via C4, and give `Step` a connecting-line or index-number reveal that runs in sequence with the card so the steps read as a progression rather than three independent boxes.

**`TextLink`.** CSS arrow nudge → c08 `ArrowLink` (B3).

**CTA band.** Currently has **no motion at all** — it's the last thing before the footer and the actual conversion target. Give it a scroll reveal, and make its primary button the most emphatic press response on the page.

**`wordCount`.** Fetched via `fetchAvailableWords` and rendered with no transition, so it pops in when the request resolves. Two changes: c30 `Skeleton` for the pending state, and an animated count-up when the value arrives. The count-up must be skipped under reduced motion (render the final number immediately) and the element needs `aria-live` handling that announces once, not on every tick — animate a visual copy and expose the final value to AT.

**`AboutTitle`, `BadgeLink`.** Fold into the restructured stagger; no bespoke treatment needed.

## D2 · `pages/TeamPage.tsx` (112 lines)

Already has `motion.ul variants={stagger}` + `motion.li variants={fadeUp}` + `Card interactive` — the best-structured page on the site. Retune to tokens, add the C4 press response, and give the STACK chips section its own stagger (`stagger.tight`) since it currently arrives as one block. Members are a grid: stagger in DOM order, not by grid position — diagonal stagger reads as a gimmick at this size.

## D3 · `pages/ContactUsPage.tsx` (109 lines)

`motion.div stagger` over `DETAILS.map()` Cards, then CTA `ButtonLink`s. Retune, add C4 press, c08 arrows on the CTAs. If you add a contact form here, it needs the full c17 `MultiStateButton` `idle → sending → sent` cycle and c38 toast confirmation — but do not invent a form with no backend to submit to. Check whether one exists before adding.

## D4 · The policy pages — `Prose.tsx` (197) + Privacy (109) / Terms (119) / Cookie (154) / Accessibility (130)

`Prose.tsx` is the shared layout: `useActiveSection` IntersectionObserver with `rootMargin: '-30% 0px -60% 0px'`, a `motion.div stagger`, a `motion.header fadeUp`, and a `Contents` sidebar. Three things:

- **Active-section indicator.** The `Contents` sidebar highlights the active section by colour only, instantly. Add a travelling `layoutId` marker (same mechanic as B2's header pill) so the reader's position moves rather than blinks. This is the single best addition to all four pages at once.
- **Section reveals.** Long legal text should reveal per section on scroll, `gentle` tier, subtle — a 24px rise on a wall of text is too much; use `travel.hover` (4px) and lean on opacity.
- **`AccessibilityPage` has no motion at all** — flat prose with one `ButtonLink`. It is also the page where motion quality is most conspicuously being judged. Route it through the same `Prose` treatment. Consider adding a live reduced-motion demonstration: a small "this is how the site behaves with reduced motion enabled" toggle using `ReducedMotionProvider` from 2.6. That is a real feature, it belongs on this page specifically, and you have the provider for free.
- **`CookiePolicyPage`.** Has a `cleared` state: `Button` disables after clear and a `role="status"` message appears with no transition. Convert to c17 `MultiStateButton` (`idle → clearing → cleared`) plus a c38 toast. Keep the `role="status"`.
- **Long-form Q&A.** Where any policy page has a question/answer or definitions structure, use c01 `Accordion` (`gentle` tier, `collapsible`). Do **not** collapse legally material text behind a disclosure by default — if content must be findable by Ctrl+F and by crawlers, leave it expanded and animate only genuinely supplementary content. c01 already covers the FAQ case; no separate FAQ component is needed.

## D5 · `pages/AuthPage.tsx` (410 lines)

State: `authMode`, `firstName`, `lastName`, `email`, `password`, `error`, `loading`, `googleLoading`. `storeUserData` writes localStorage + streak keys and dispatches `signai:sessionchange`.

- **Mode switch (`switchTo`) is the flagship interaction here and is currently completely unanimated.** Signup↔login swaps the `firstName`/`lastName` fields in and out with a hard jump. Animate it: `AnimatePresence` on the extra fields with height projection (`layout`, never raw height), the form container reflowing via projection, and the heading/subcopy crossfading. Direction matters — going to signup should feel like expanding, going to login like collapsing. This is the interaction a new user sees first; it should be the most polished thing on the page.
- **Error block** — `{error && (<div role="alert" …>)}` with **no `AnimatePresence`**. Wrap it; keep `role="alert"` on the text node. `snap`-to-`ui` tier, opacity + small rise.
- **Submit button and `GoogleButton`** — c17 per B4.
- **Post-success.** `storeUserData` then navigate happens instantly. Add a brief success state on the button (c17's `success` state) before the route transition so the user sees the action land. Keep it under ~400ms; do not delay navigation for decoration beyond that.
- **Page entrance.** Stagger the form's fields in on mount, `stagger.tight`, and do not stagger on the mode switch (that would double-animate).

## D6 · `pages/UserDashboard.tsx` (1222 lines — the largest file)

Structure: `CardOrbs`, `GlowCard`, `FeatureCard`, `DestinationCard`, `CardArt`; band variants `row(0.03)`, `row(0.14)`, `row(0.24)` with `enter`; `artIn` / `still`; three bands (two directions / three destinations / recent + in-progress).

- The three `row(delay)` bands are hardcoded delay offsets — a manual stagger. Replace with a real stagger parent per band plus a band-level sequence, so adding a fourth band doesn't require inventing a fourth magic number.
- **`GlowCard`** wraps React Bits `BorderGlow` with per-theme ring palettes (dark `#60A5FA/#A78BFA/#22D3EE`, light `#1D4ED8/#6D28D9/#0E7490`) and **must stay `overflow: visible`** with padding on the inner element. Any layout projection you add must not introduce `overflow: hidden` on the glow wrapper — that will clip the glow and the failure looks like "the glow disappeared", not like a motion bug. Note this in `ANIMATION-PROGRESS.md`.
- **`CardOrbs` / `CardArt` / `.art-lift`.** These use the `ambient` CSS keyframes (`orb-a/b/c` 9s, `art-float-a/b/c` 13s, `halo-sweep` 26s, `dust-drift` 22s) and `.art-lift`'s `transform 0.7s cubic-bezier(0.22, 1, 0.36, 1)`. Keep them as CSS — they are decorative, continuous, and cheaper in CSS than in JS. But per 2.5 they currently die under reduced motion, which is correct for these specific effects. Leave that; just confirm the cards still read well static.
- **Progress surfaces.** Anywhere the dashboard shows completion, use c21 `ProgressBar` with `trigger="inView"` and `ProgressBarGroup` stagger so the bars fill in sequence as the band enters. Real values only.
- **Recent / in-progress band.** Loading state → c30 `SkeletonReveal` with `wipe="mask"`. This band is data-dependent and currently pops.
- **`DestinationCard` / `FeatureCard`.** C4 press response, c08 arrows.

## D7 · `pages/TranslationDashboard.tsx` (824 lines)

The live-recognition surface. State: `connectionState`, `translatedTextEn`, `history`, `historyOpen`. Refs: `videoRef`, `canvasRef`, `wsRef`, `streamRef`, `intervalRef`.

This page is where §Mission's "honesty of state" rule matters most — everything here reflects a real WebSocket and a real model, and animation must not imply certainty the model doesn't have.

- **`connectionState`.** Currently a `role="status"` connecting bar with `animate-spin` and a `role="alert"` error bar with a dismiss `IconButton`, both appearing instantly. Model this as a proper state machine and animate the transitions with `AnimatePresence` — `connecting → connected → error → reconnecting`. c17 `MultiStateButton` is the right shape for the connect/disconnect control. Bars enter and leave; keep both roles.
- **Live dot.** `animate-pulse` red/amber. Under reduced motion this stops pulsing and the only remaining signal is colour, which is not sufficient. Add a text label ("Live" / "Paused") that is always present, and make the reduced-motion form a static filled dot plus label.
- **Recognition panel.** `dir="rtl"` with `aria-live="polite"`. New recognised words currently replace the text wholesale. Animate word arrival: new tokens fade+rise in, `stagger.tight`, RTL-aware direction per 3.5. Critical a11y constraint: `aria-live="polite"` on a container whose children animate in will re-announce on every mutation. Animate a visual layer and keep a single stable live region carrying the current full text, or throttle the live region to sentence boundaries.
- **Confidence `role="progressbar"`.** → c21 `ProgressBar`, using the `benchmark` prop to mark the acceptance threshold. This is exactly what `benchmark` is for. Animate to the real value; `motion.snap` tier since values update rapidly and a slow spring would lag behind the model.
- **Top-5 predictions list.** Currently a plain `.map()` that reorders instantly. This is the best `layout` projection opportunity in the app: give each prediction a stable `key` by label and add `layout` so items *slide* to their new rank instead of teleporting. Enormous perceived-quality gain. Watch performance — if predictions update faster than ~10Hz, throttle the reorder rather than animating every frame, and measure.
- **Hand-tracking strip.** Frame-by-frame canvas; leave the canvas alone. Animate only its container's appearance/disappearance.
- **Output bar.** Add a copy affordance — a copy button with a `copied` state and a c38 toast. Build it from the tokens (`snap` tier for the icon swap); no browser study needed.
- **History `Drawer`.** Inherits C2. Add `stagger.tight` on history items and `AnimatePresence` for individual item removal.
- **Hidden capture canvas.** No motion. Leave it.

## D8 · `pages/TextToSignPage.tsx` (762 lines)

State: `isListening`, `animArabicWords`, `animEnglishWords`, `animBoundaries`, `animMappings`, `engine: EngineState` (`'checking'` …), `conversations`, `historyOpen`.

- **`engine` state machine** (`checking` → ready → …). The `animate-bounce` dot on the canvas skeleton stage is a placeholder gesture. Replace with c30 `Skeleton` on the stage while the engine is checking, handing off via `SkeletonReveal` (`wipe="mask"`) when it becomes ready. This is a textbook c30 case and much better than a bouncing dot.
- **`isListening` / `Mic` button.** `animate-pulse` while listening. Model as c17 `MultiStateButton` with `idle → listening → processing`. Listening is continuous and open-ended, so a pulse is honest here — but give it a reduced-motion form (static state + label + `announce`) and make sure `aria-pressed`/`announce` reflect the real state. Do not animate a "processing" state while nothing is processing.
- **Word highlighting.** `animBoundaries` and `animMappings` mean you know which word is currently being signed. Animate the active-word indicator as a travelling `layoutId` marker across the word list, RTL-aware. This is the clearest storytelling opportunity on the page: the user sees exactly which word the avatar is on.
- **Floating controls.** `IconButton`s + `Button`. Give the control cluster an entrance (`stagger.tight`) tied to engine readiness, and a press response per C4/`snap`.
- **History `Drawer` grouped by date.** Inherits C2; stagger groups then items within groups (two-level stagger, `stagger.tight` inner, `stagger.base` outer).

## D9 · `pages/DictionaryPage.tsx` (855 lines)

State: `searchQuery`, `entries`, `counts`, `loading`, `loadError`, `tierFilter`, `visibleCount` (PAGE_SIZE paging), `selectedEntry`, `listOpen`, `animState: 'idle' | 'generating' | 'animating' | 'notfound'`, `pending`, `failure`, `isPlaying`, `speed`, `isLooping`, `animBoundaries`, `animFrame`.

The richest state surface in the app and currently one of the least animated.

- **`animState` — four states, zero transitions between them.** `idle → generating → animating`, plus `notfound`. Every transition should be animated with `AnimatePresence`; `generating` is a genuine loading state so use c30 `Skeleton` on the stage (replacing the `ProgressActivity animate-spin`), and `notfound` should enter as a distinct empty state rather than swapping content in place.
- **Search results list.** `entries` filtered by `searchQuery` re-renders instantly. Add `AnimatePresence` with `layout` on the list so filtered-out entries leave and remaining entries close the gap. Keys must be entry IDs, not indices — index keys will make items appear to morph into each other, which looks broken. `stagger.tight` on enter; no stagger on exit.
- **`tierFilter` `Segmented`.** Inherits B1's c28. The result-set change on filter should cross-fade directionally, matching the pill's travel direction — that's c31's panel behaviour applied to a filter.
- **`aria-live` count line.** Currently updates instantly. Animate the number (count-up like D1's `wordCount`), same announce-once rule.
- **`visibleCount` paging.** New entries appear with no transition on "load more". Stagger the newly appended page in only — do not re-animate the existing items. This means keying the stagger to the appended slice, and it is worth doing properly because it's the difference between "more items appeared" and "the list rebuilt itself".
- **Loading branch** (`{loading ? … }`). → c30 `SkeletonReveal`, matching the real row geometry. A skeleton whose shape doesn't match the loaded content causes a visible reflow at handoff, which is worse than no skeleton.
- **`loadError` / `failure`.** `AnimatePresence` + c38 toast for transient failures; keep an inline persistent error for load failure (a toast that disappears is the wrong container for "the dictionary didn't load").
- **Transport controls** (`isPlaying`, `speed`, `isLooping`, `IconButton`s). Play/pause → c17 `MultiStateButton` with icon stroke-draw between the two glyphs. `isLooping` is a toggle → `snap` tier state change. `speed` is a discrete set → c28 `SegmentedToggle` if it isn't already.
- **`animFrame` / `animBoundaries` scrubber.** If there is a progress indicator for the animation playhead, it is c21 `ProgressBar` driven by real frame position, `motion.snap` tier so it tracks rather than lags.
- **Word-list `Drawer`** (below `lg`). Inherits C2.
- **`selectedEntry`.** Selecting an entry from the list changes the stage. Use `layoutId` on the selected entry's thumbnail so it travels from list to stage — a shared-element transition, and the single most impressive animation available on this page. Verify it degrades cleanly when the drawer is the source (the source element unmounts as the drawer closes, which will strand the projection if not sequenced).

## D10 · `pages/LessonsPage.tsx` (180 lines) and `pages/LessonPlayPage.tsx` (534 lines)

**`LessonsPage`.** `ProgressRing` in the overview `GlowCard` and per-unit `Card`s, plus `motion.ul variants={fadeUp}`. `ProgressRing` (`components/ui/ProgressRing.tsx`, 87 lines) animates `strokeDashoffset` from `RING` to `RING * (1 - fraction)` with `{ duration: 0.6, delay: 0.25, ease: [0.22, 1, 0.36, 1] }` and has `role="progressbar"` + `aria-valuetext` — this is already decent and correctly compositor-safe. Keep the ring; move its timing onto tokens and its trigger onto `whileInView` so rings below the fold animate when seen rather than on mount (they currently all fire at once with a fixed 0.25s delay, including ones off-screen). Where a linear bar suits better than a ring, use c21. Per-unit cards: stagger with `ProgressBarGroup`-style sequencing so ring fills cascade.

**`LessonPlayPage`.** State: `idx`, `dir`, `maxUnlocked`, `unitFinished`, `celebrate`, `anim: AnimState`. Note it **already tracks `dir`** — the direction of navigation — which means directional transitions are half-built and just aren't being used.

- **Word advance (`idx` + `dir`).** This is the core loop of the page and it currently swaps instantly. `AnimatePresence` with `mode="wait"` (or `popLayout`), direction driven by `dir`, RTL-aware. The word heading and the hint should move together as a unit.
- **Unit dot rail (`maxUnlocked`).** Travelling `layoutId` indicator for the current dot; unlock of a new dot should animate (scale + colour, `snap` tier) so progression is felt.
- **`celebrate`.** Currently a state with no celebration. Add a brief confetti/burst effect, built from the tokens. Keep it brief, skip entirely under reduced motion (replace with a static success state), and make sure it cannot fire before the unit is genuinely complete.
- **`unitFinished` completion `Card` with two `Button`s.** Enter with `gentle` tier; the two buttons stagger in after the card settles, with the primary action last so the eye lands on it.
- **Canvas stage in `Card padding="none"`.** Canvas untouched; animate the container and use c30 `Skeleton` for `anim` loading states.

## D11 · `pages/CommunityPage.tsx` (700 lines) and `pages/ProfilePage.tsx` (712 lines)

These two share nearly all their interaction patterns (posts, comments, editing, three `Drawer`s each), so build the treatment once and apply twice. Do `CommunityPage` first, then port.

`CommunityPage` state: `posts`, `notifs`, `loading`, `loadError`, `me`, `draft`, `posting`, `editing`, `commentDraft`, `openComments`, `editingComment`, `query`, `results`, `bellOpen`.
`ProfilePage` state: `profile`, `loading`, `error`, `editing`, `form`, `saving`, `saveError`, `commentDraft`, `openComments`, `editingPost`, `editingComment`.

- **Post list (`posts.map()`).** `AnimatePresence` + `layout`. A new post prepends — it should push the list down via projection, not jump. A deleted post should collapse and the gap close. Keys by post ID. This is the most-felt animation on a social surface.
- **`posting` / `saving`.** → c17 `MultiStateButton` (`idle → posting → posted`). The composer `GlowCard` should react on submit (per D6's overflow-visible caveat).
- **`draft` composer.** Expand the composer on focus (`layout` height projection), collapse on blur when empty. Add the post button appearing only when there's content — animated in, `snap` tier.
- **`editing` / `editingPost` / `editingComment`.** Inline edit swaps display for input with no transition. Crossfade with height projection so the row doesn't jump. Three separate editing states means three instances of the same pattern — extract one component.
- **`openComments`.** A disclosure → **c01 `Accordion`** with height projection and blur. Exactly the component's use case. `gentle` tier.
- **`commentDraft`** and comment submission → same c17 treatment, smaller scale.
- **`notifs` / `bellOpen`.** Currently a plain popover. Give the bell a badge-count change animation (`snap` tier scale pop on increment, skipped under reduced motion) and the panel an origin-aware entrance per C3. New notifications arriving while open should animate in, not appear.
- **`query` / `results`.** Search results appear instantly. `AnimatePresence` + `stagger.tight`; c30 `Skeleton` while searching; a distinct animated empty state for no results.
- **`loading` / `loadError` / empty Cards — the three-branch problem.** All three branches mount and unmount with no transition, so the page flickers between them. Wrap the whole branch set in one `AnimatePresence` with a stable key per branch so `loading → loaded`, `loading → error` and `loading → empty` all crossfade. Do this on both pages. Use c30 `SkeletonReveal` for the `loading → loaded` path specifically, since that's the common case.
- **Reactions (`components/PostActions.tsx`, 148 lines).** Reaction buttons use `hover:scale-110 transition-transform duration-200` — a CSS scale with no press feedback and no confirmation that the reaction registered. Rebuild: `snap` tier press, an optimistic count change animation, and a distinct "reacted" state. **`PostActions` also has two popovers driven by `open` with no `AnimatePresence`** — wrap both, origin-aware per C3.
- **`components/UserAvatar.tsx`.** `active:scale-95 hover:opacity-90` in CSS. Move onto `snap` tier tap. If avatars link to profiles, consider `layoutId` continuity into `ProfilePage`'s header — only if C7's route transition doesn't fight it; test before committing to it.
- **`ProfilePage` header `GlowCard`.** Entrance on mount, overflow-visible caveat applies.
- **Six `Drawer`s across the two pages.** All inherit C2. Verify each one's contents stagger and that opening two in sequence doesn't strand a focus trap.

## D12 · `pages/AdminDashboard.tsx` (325 lines) and `UserManagementPanel.tsx` (449) / `AIToolsPanel.tsx` (220)

State: `adminName`, `isSuperAdmin`, `stats`, `signCount`, `posts`, `query`.

- **`Segmented` tab switcher in `PageHeading`.** → c31 `SmoothTabs`, using the full component here (pill *and* directional panel cross-fade) since these are genuinely tabs with panels. `activation="automatic"` for keyboard arrow-key switching, which is the expected tablist behaviour. This is c31's canonical use case in the app.
- **Stat `Card`s (`stats`, `signCount`).** Count-up on the numbers with `whileInView`, c30 `Skeleton` while loading, `ProgressBarGroup`-style stagger across the row. Same announce-once rule for the animated numbers.
- **`Card padding="none"` table with `IconButton` row actions.** Rows: `AnimatePresence` + `layout` so a deleted user or post collapses out. `query` filtering animates the same way as D9's list. Row actions are destructive — animate the *confirmation*, and make destructive confirmations require a deliberate second action, not a hover-triggered one. Do not animate a row out before the server confirms the delete; that is the "honesty of state" rule.
- **`isSuperAdmin` gated controls.** Appear conditionally with no transition; wrap in `AnimatePresence`.
- **`UserManagementPanel` / `AIToolsPanel`.** Apply the same table and stat treatments. `AIToolsPanel`'s long-running operations need honest progress — c21 with a real value if one exists, an indeterminate c30 skeleton if not. Never a fake determinate bar.

---

# Phase E — App-wide additions

**E1 · Mount c38 `ToastStack` once, globally.** `useToasts` + `ToastStack` need one host near the app root so any page can enqueue. Anchor to `viewport`. Set `maxMounted` conservatively (3–4) and keep `dismissOnEscape`. Every save, copy, delete, clear and transient error listed above routes through this one queue. Right now the app has **no** transient feedback mechanism at all, which is why so many pages resort to inline `role="status"` text that appears and never leaves. Toast content must still be announced — verify with a screen reader, since a visually-stacked queue can announce out of order.

**E2 · Build the missing pieces from the existing tokens — no browser, no re-measuring.** A handful of effects the pages above call for don't have a prebuilt component yet. Build each one directly inside SignAI (or as a small shared component under `components/motion/`) using `transitions.ts` and the tier assignment in 3.2. Do **not** open motion.dev, do **not** spec-and-verify against the source site — the timing system is already decided, just apply it. Order by how much SignAI needs them:

| order | piece | needed by |
| --- | --- | --- |
| 1 | Shrink-on-scroll header | C1 — every route |
| 2 | Copy button (`copied` state) | D7 output bar, D9 entries, any shareable value |
| 3 | Shared overlay/backdrop | C2/C3 backdrop, all six drawers, all popovers |
| 4 | Sheet foundation | C1 mobile sheet, better `Drawer` base |
| 5 | Scroll-reveal wrapper | D1 hero + all scroll sections |
| 6 | Confetti/burst | D10 `celebrate` |
| 7 | Command palette (optional) | E3 |

These are the only new components. Everything else reuses one of the 8 already in `../motion-lab`. If one of the 8 nearly fits but needs a prop it doesn't have, extend it (see Working style) rather than rebuilding.

**E3 · Command palette (optional, only if it earns its place).** The app has eight authenticated routes plus a dictionary of words — a `⌘K` palette is a defensible feature, not decoration. Build it only after Phases A–D are complete, from the existing tokens. If you add it: full keyboard support, `role="dialog"` with a focus trap, and results animating via the same `layout` list pattern as D9.

---

# Phase F — RTL and accessibility pass

Do this as a dedicated pass at the end, not as an afterthought inside each page.

**RTL.** Set `dir="rtl"` at the document root and walk every route. Check specifically: `Drawer` entry side (six surfaces), c31/c28 pill travel direction, c08 arrow direction, D5's field expand, D7's recognition panel, D8's word highlighting, D10's `dir`-driven word advance, C7's route transition offset. Any horizontal motion that doesn't mirror is a bug.

**Reduced motion.** Emulate `prefers-reduced-motion: reduce` and walk every route again. For each animation confirm: the state change is still communicated, no motion remains beyond opacity and instant position changes, and nothing has become *invisible* rather than static. Specifically re-check the effects from 2.5 that lose their only signal: the D7 live dot, every `animate-spin` loading indicator, `pulse-ring`, and D10's confetti. Toggle the OS setting mid-session on at least one page to confirm 2.6's live hook actually updates without reload.

**Keyboard.** Tab through every route. Confirm: focus rings still visible against every animated surface, focus never lands on an element mid-exit, `AnimatePresence` exits don't trap focus in an unmounting node, all six `Drawer` focus traps still work, `DropdownMenu` roving focus lands on item one immediately on open, c31's tablist responds to arrow keys, and the skip link still reaches main content past C7's route wrapper.

**Screen reader.** The three highest-risk spots, all created by this work: D7's `aria-live` recognition panel re-announcing on every animated mutation, E1's toast queue announcing out of order, and every count-up number announcing on each tick. Test all three. `role`/`aria-*` on all pre-existing elements must be unchanged from before this work — diff them if unsure.

**Touch.** All `IconButton`s are 44×44 and must stay so; a scale-down press must not reduce the *hit* area, only the visual. Verify on the transport controls (D9) and floating controls (D8), which are the densest control clusters.

---

# Phase G — Verification

Per page, before marking it done:

1. `npm run build` (`tsc -b && vite build`) and `npm run lint` clean. Zero new warnings, not just zero errors.
2. Open the page in a real browser and interact with **every** element you touched. Not a screenshot — actually click, hover, focus, submit, scroll.
3. Interrupt every animation mid-flight: click a toggle twice fast, navigate away during a route transition, close a drawer while it's opening, filter a list while it's staggering in. Interruption is where hand-written motion breaks and where Motion's interruption handling has to be doing the work. Anything that snaps, jumps, or strands an element is a defect.
4. Record a frame sequence (~0 / 100 / 250 / 500ms / settled) for the page's headline animation and check the interpolation shape matches the spec, not just the endpoints.
5. Check for dropped frames on the heaviest surfaces: D6 (`GlowCard` + orbs + bands), D7 (live video + canvas + reordering list), D9 (canvas + long list). If any of these drop frames, the fix is fewer simultaneous animations, not a shorter duration.
6. Test at 375px and 1440px. Mobile is where a 24px travel becomes disproportionate — reduce travel on small viewports rather than disabling motion.
7. Update `ANIMATION-PROGRESS.md` and commit with the page named.

Do **not** mark a page done on a clean build alone. Build passing means the code compiles; it says nothing about whether the motion is right.

---

# Working style

- **Order:** Phase A → B → C → D1–D4 (public) → D5 (auth) → D6–D11 (app) → D12 (admin) → E → F → G-final. Build a Phase E piece the moment a Phase C/D task needs it — don't stub it, and don't go to the browser for it; build it from the tokens.
- **`ANIMATION-PROGRESS.md`** at the repo root is the source of truth on disk. One row per page/component: `target | motion-lab component(s) | status | notes`. Also record the 2.2 import decision, the 2.4 theme-scoping approach, the `GlowCard` overflow caveat, and any place you deviated from this brief and why. Assume you will lose context and have to resume from this file alone.
- **Commit granularity:** one commit per page or per shared component, page named in the message. Phase A gets its own commit. Never bundle a motion-lab component build with a SignAI port in one commit — they're different repos anyway, but keep the histories legible.
- **Report to me:** after Phase A, after Phase B, after the first page in Phase D (so I can confirm the pattern before you scale it to eleven more), then roughly every three pages. Don't narrate individual file writes.
- **When something defeats you twice:** stop tweaking. Diagnose the cause, tell me your alternative, and wait. Two failed attempts at the same approach means the approach is wrong, not that the values need another nudge.
- **If a motion-lab component doesn't fit** a SignAI use case, say so and extend the component's props (in motion-lab if you want both repos to benefit, or in the SignAI copy otherwise). Do not silently fork and let the two drift — and do not reach for the browser to "check how the original did it." The tokens are the answer.

---

# Done when

- Every route in `App.tsx` has been through Phase D and Phase G.
- All four homegrown springs are gone; `grep -r 'stiffness:' frontend/src` returns only the generated token file.
- Every conditional render in the app has an exit animation. `AnimatePresence` count goes from 3 files to wherever it needs to be — the current 3 is the clearest single measure of how much is missing.
- Reduced motion, RTL, keyboard and screen-reader passes are all clean, with every pre-existing `role`/`aria-*` unchanged.
- `ANIMATION-PROGRESS.md` is complete and would let a fresh session pick up mid-work.
- The site feels like one motion system. Not eleven pages that each got animated by someone with a different opinion.

---

# Appendix — reference numbers

Verified from the two repos; use these rather than re-deriving.

**SignAI frontend:** React 18.3.1 · framer-motion ^13.1.1 · Tailwind ^3.4.10 · lucide-react ^1.34.0 · ogl · react-router-dom ^6.26.0 · axios · @react-oauth/google · Vite ^5.4.2 · TS ^5.5.3. 43 `.tsx` files, ~12,165 lines. 21 files import framer-motion; 19 call `useMotion()`; **only 3 use `AnimatePresence`** (`Drawer`, `DropdownMenu`, `SiteHeader`). Motion element counts: 93 `motion.div`, 16 `motion.section`, 8 `motion.p`, 8 `motion.h*`, 6 `motion.ul`, 5 `motion.span`, 4 `motion.li`, 2 each `motion.header` / `motion.form` / `motion.circle` / `motion.article`.

**motion-lab:** React 19.2.8 · motion ^13.1.1 · Tailwind 4.3.3 · clsx · oxlint · TS ~6.0.2 · Vite ^8.2.2. 8 of 68 animations verified, 17 skipped.

**Token values you'll reach for most** (from `motion-lab/src/lib/transitions.ts`):

```
motion.snap : spring { stiffness 1204.1, damping 69.1 } · ease [0.22, 1, 0.36, 1] · 0.15s
motion.ui   : spring { stiffness  302.8, damping 32.9 } · ease [0.22, 1, 0.36, 1] · 0.30s
eased.ui    : spring { stiffness  153.8, damping 23.8, mass 1 } · ease [0.16, 1, 0.3, 1] · 0.42s
motion.stagger { tight 0.04, base 0.08, relaxed 0.15 } · travel { hover 4, enter 24, section 48 }
eased.stagger  { tight 0.06, base 0.12, relaxed 0.22 } · travel { hover 6, enter 32, section 64 }
```

**Springs to delete:** `Pill.tsx` 480/38 · `SiteHeader.tsx` 420/34 · `Drawer.tsx` 360/36 · `ProgressRing.tsx` fixed `{ duration: 0.6, delay: 0.25 }`.

**`index.css` facts:** global colour transition 280ms `cubic-bezier(0.23, 1, 0.32, 1)` on a wide selector list · reduced-motion `!important` block · `:lang(ar), [dir='rtl']` → Noto Sans Arabic · `:focus-visible` 2px accent outline, 2px offset · keyframes `halo-sweep` 26s, `art-float-a/b/c` 13s, `orb-a/b/c` 9s, `dust-drift` 22s, `pulse-ring` 2s · `.art-lift` `transform 0.7s cubic-bezier(0.22, 1, 0.36, 1)`.

**`tailwind.config.js` facts:** `transitionDuration.DEFAULT: 200ms` · `transitionTimingFunction { soft: cubic-bezier(0.23,1,0.32,1), snap: cubic-bezier(0.77,0,0.175,1) }` · `animation { fade-in, fade-in-scale, slide-up, shimmer 1.5s ease-in-out infinite, float/gradient (legacy aliases) }` · shadows `glow`, `glow-lg`, `glow-accent`, `card`, `card-hover`.
