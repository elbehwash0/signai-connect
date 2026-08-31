# SignAI Connect — page transitions, smooth scroll, nav & button animation

> Paste everything below the line into Claude Code with cwd = `D:\mozakra\signai-connect`.
> A working reference implementation of the exact transition specified here lives at
> `./page-transition-demos.html` — open it in a browser first. Option 1 (“Blur-through”) at
> the “Cinematic” feel is the approved target. Use its **Inspect → frame-by-frame** control
> to see the interpolation, and read the right-hand notes panel for the per-value rationale.

---

# Where this picks up

`ANIMATION-PROGRESS.md` records that Phase A (foundation) is complete. You already have,
and must build on rather than re-do:

- `vite.config.ts` `resolve.alias` + `tsconfig.json` `paths` mapping `motion/react` and
  `motion` → `framer-motion`. **Pasted code importing from `motion/react` already works.**
- `frontend/src/lib/transitions.ts` — the measured token families.
- `frontend/src/lib/useReducedMotionSafe.tsx`, with `useMotion()` rewritten onto it.
- `frontend/src/lib/motion.ts` with `APP_FAMILY = 'motion'`, `directional()`,
  `listStagger()`, `useReveal()`.
- The global 280ms colour transition gated behind `html[data-theme-changing]`.

Everything below is additive to that. Keep appending to `ANIMATION-PROGRESS.md`, commit per
task, and name the task in the message.

## Authority and limits

You may add, remove, restructure or replace any element, and add any state or feature the
motion needs. Two things you may not trade away:

1. **Accessibility.** Existing `role`, `aria-*`, `aria-live`, focus traps, focus-visible
   rings, 44px touch targets and label associations stay correct. Three of the four tasks
   below involve pasted third-party code with real a11y defects — I flag each one, and you
   must fix them rather than paste verbatim.
2. **Honesty of state.** No animation that implies progress or success that hasn't happened.

## Non-negotiables

- Animate `transform`, `opacity`, `filter`, `clip-path` only. Layout properties exclusively
  through Motion's projection (`layout`, `layoutId`).
- Every animation needs a reduced-motion form that still communicates the state change.
- No new dependency. `framer-motion@13.1.1` and `lucide-react` are installed.
- `npm run build` (`tsc -b && vite build`) and `npm run lint` clean before each commit.

---

# Task 1 — Page transitions (blur-through, cinematic)

Kill the current instant route swap. `App.tsx` renders routes with no `AnimatePresence`, so
a navigation is a hard cut, and each page then runs its own `whileInView` reveals a beat
later — that double-take is most of what reads as cheap. The incoming page must own the
first ~600ms instead of competing with its own children.

## 1.0 Read this before you write any transition code — the structural blocker

`PageShell.tsx` renders `<SiteHeader>` and `<SiteFooter>` **inside itself**, and every page
renders its own `PageShell`. So the header is part of the route element and unmounts on every
navigation. Nothing else in Task 1 or Task 3 works until that changes:

- You cannot animate the route container without animating the header with it — and blurring
  or scaling a wrapper that contains `SiteHeader` is forbidden (see 1.5).
- The nav indicator cannot travel. `layoutId` needs the same element alive on both sides of
  the change; a remounting header gives you a fresh indicator that appears in place. This is
  the actual reason the nav "flashes" on navigation.

**Hoist the chrome.** `App.tsx` renders the header once, above the animated route area:

```tsx
<div className="relative flex min-h-screen flex-col bg-page text-ink">
  <SiteHeader />                                 {/* persistent, never keyed */}
  <AnimatePresence mode="wait" initial={false}>
    <motion.div key={pathname} className="flex-1 min-h-0" {...routeContainer}>
      <Routes location={location} key={pathname}>…</Routes>
    </motion.div>
  </AnimatePresence>
</div>
```

Consequences to handle, all of them:

- `SiteHeader`'s `transparent` prop no longer has a caller. Derive it: transparent on `/`
  only (`useLocation().pathname === '/'`). Same for anything else PageShell passed down.
- `PageShell` keeps `main`, the background layer and the footer, and loses the header. The
  footer staying inside the animated area is correct — it should leave with the page.
- `fullHeight` pages (`DictionaryPage`, `LessonPlayPage`, `TextToSignPage`,
  `TranslationDashboard`) currently get `h-screen overflow-hidden` on a root that *includes*
  the header. With the header hoisted, `h-screen` overflows by the header's height. Fix it
  with flex, not arithmetic: the outer shell is `min-h-screen flex flex-col`, the route
  container is `flex-1 min-h-0`, and a `fullHeight` page becomes `h-full overflow-hidden`.
  Do not introduce a `--header-h` magic number; the header's height changes at the `sm`
  breakpoint and again if the shrink-on-scroll work lands.
- `ScrollToTop` moves too — see Task 2.

Verify the hoist on its own, before adding any motion: all 17 pages render, the four
`fullHeight` pages show no document scrollbar, and the landing hero still sits below the
header. Commit that as its own step.

## 1.1 The exact specification

Two layers. The **route container** fades and scales; the **content inside it** resolves
from blurred to sharp, staggered. These are separate animations on separate elements and
must stay that way.

### Timing (cinematic feel — these are the shipping values)

| stage | duration | notes |
| --- | --- | --- |
| container exit | 330ms | `0.15s × 2.2` |
| hold | 70ms | empty beat between out and in — do not remove it |
| container enter | 616ms | `0.28s × 2.2` |
| reveal lead | 88ms | before the first content block starts |
| reveal step | 121ms | between content blocks |
| headline word step | 75ms | between words in the `h1` |
| grid card step | 84ms | second-level stagger inside a `.grid` |
| easing | `cubic-bezier(0.16, 1, 0.3, 1)` | flatter than the app's `[0.22,1,0.36,1]` — see 1.4 |

### Container variants

```ts
// lib/motion.ts — additive
export const ROUTE_EASE = [0.16, 1, 0.3, 1] as const;

export const routeContainer = {
  initial: { opacity: 0, scale: 1.018 },
  animate: { opacity: 1, scale: 1,
             transition: { duration: 0.616, ease: ROUTE_EASE } },
  exit:    { opacity: 0, scale: 0.9775,
             transition: { duration: 0.330, ease: ROUTE_EASE } },
} as const;
```

Set `transform-origin: 50% 18%` on the route container. The scale then anchors near the
headline rather than the geometric centre, so the page grows from where the eye already is.

### Content reveal variants

```ts
export const revealItem = {
  hidden: { opacity: 0, y: 18, filter: 'blur(12px)' },
  shown:  { opacity: 1, y: 0,  filter: 'blur(0px)',
            transition: { duration: 0.71, ease: ROUTE_EASE } },
  leaving:{ opacity: 0, y: -6, filter: 'blur(7.5px)',
            transition: { duration: 0.28, ease: ROUTE_EASE } },
} as const;

export const revealGroup = {
  shown: { transition: { delayChildren: 0.088, staggerChildren: 0.121 } },
  leaving: { transition: { staggerChildren: 0 } },  // exits together, see 1.3
} as const;
```

## 1.2 Weighted reveal — the detail that makes it read as hierarchy

Do not apply one blur value to everything. Multiply both `blur` and `y` per element role:

| element | weight |
| --- | --- |
| `h1` / page headline (`.ttl`-equivalent) | 1.35 |
| default content block | 1.0 |
| cards inside a grid | 0.9 |
| canvas / camera stage container | 0.85 |
| eyebrow badge, kicker, section label | 0.7 |

Uniform blur reads as a filter applied to the page. Weighted blur reads as typographic
hierarchy arriving in order, which is the difference you noticed on the sites you like.

**Headline word reveal.** The page `h1` resolves word by word at 75ms intervals. This is
an accessibility hazard done naively — split spans make screen readers read fragments, and
per-character splits are read letter by letter. Required structure: the split, animated copy
is `aria-hidden="true"`, and a visually-hidden sibling carries the real sentence.

```tsx
<h1 className={cls}>
  <span className="sr-only">{text}</span>
  <span aria-hidden="true">
    {words.map((w, i) => (
      <motion.span key={i} className="inline-block whitespace-pre" variants={revealItem} />
    ))}
  </span>
</h1>
```

Add an `sr-only` utility if the project lacks one. Preserve any gradient `<em>` inside the
headline by walking child nodes rather than flattening to `textContent`.

## 1.3 Exit is one gesture, entrance is a sequence

The outgoing page's content blurs out **together**, not reverse-staggered, over roughly 85%
of the container exit. The user has already decided to leave; making them watch a reverse
stagger is the one delay they will consciously resent. Keep the out:in ratio near 1 : 1.9.

## 1.4 Why the easing changes for route transitions

The app's `[0.22, 1, 0.36, 1]` front-loads almost all its movement into the first third.
Correct at 280ms; stretched to 616ms you get a visible lurch followed by a long crawl. Route
transitions therefore use `[0.16, 1, 0.3, 1]`, which distributes movement more evenly. Do
not change the app-wide `EASE` — component-level motion keeps it. Add `ROUTE_EASE` alongside.

## 1.5 Implementation requirements

**Interruptibility.** Clicking a second link mid-transition must cancel the in-flight
transition and start the new one. Do not gate navigation behind a `busy` flag — swallowed
clicks feel like a broken site, and this is the most common way a "smooth" transition
becomes a support complaint. Use `AnimatePresence mode="wait"` with a `location.pathname`
key, and confirm a rapid double-click lands on the right route with no orphaned page.

**Scroll timing.** Reset scroll on the **incoming** page's mount, never during the outgoing
exit — otherwise the user watches the old page scroll away before it leaves. This means
changing `components/ScrollToTop.tsx`, which currently fires `window.scrollTo(0, 0)` in a
`useEffect` on `pathname` change, i.e. at exactly the wrong moment. See Task 2.

**Layer hygiene.** Add `will-change` before an animation and remove it after, and make sure
every element lands on `filter: none` rather than `filter: blur(0px)`. A left-behind
`will-change` or a `blur(0px)` keeps that subtree rasterized for the life of the page — which
is precisely how "smoother animation" turns into janky scrolling. Verify with DevTools
Layers that no route retains extra composited layers 1s after a transition settles.

**Blur is expensive and it changes containment.** `filter: blur()` forces the subtree to
rasterize every frame, and it creates a containing block, so any `position: fixed` or
`sticky` descendant stops being fixed while the filter is active. Two consequences that are
not optional:

- The blur goes on content blocks only. **Never** on a wrapper containing `SiteHeader`, and
  never on both a parent and its child (you pay twice and the result muddies).
- On the four canvas routes — `/translation`, `/text-to-sign`, `/dictionary`, `/lesson-play`
  — do not blur the canvas stage itself. Blurring a container holding a live `<video>`, a
  WebSocket render loop or a `requestAnimationFrame` avatar renderer will drop frames.
  Reveal the surrounding chrome with the full treatment; give the stage opacity + scale only.
- `GlowCard` must stay `overflow: visible`. Do not add a blur or a clip to any wrapper
  containing one, and do not let layout projection introduce `overflow: hidden` on it.
- Two `sticky` elements exist and both must be excluded from the blur: `Prose.tsx:99`'s
  `lg:sticky` table of contents (the four policy pages) and `DictionaryPage.tsx:511`'s sticky
  filter bar. A blurred ancestor makes them scroll away with the content instead of sticking.
  Give those blocks opacity + `y` only. `Drawer`, `ToastStack`, `LessonPlayPage.tsx:509` and
  `PageShell`'s background layer are `position: fixed` — they must never sit under a blurring
  ancestor either, which the hoist in 1.0 already handles for the first two.

**Route container height.** Give the route container a `min-height` so the page collapsing
between unmount and mount cannot jump the scrollbar or the footer.

**Focus.** On route change, move focus to the incoming page's `h1` (or a skip target) so
keyboard users are not left on a removed element. Do not gate focus on animation completion.

**Reduced motion.** Under `useReducedMotionSafe()`: crossfade only — no scale, no blur, no
word split, no stagger. Roughly 90ms out / 130ms in. The transition must still be perceptible
as a change of page; do not reduce it to zero.

**Per-route feel.** Cinematic is the default and the approved look. Apply it to the public
and marketing routes (`/`, `/team`, `/contact`, the four policy pages) and the dictionary.
For the routes a user hits many times per session — `/translation`, `/lessons`,
`/community`, `/dashboard` — expose a `feel` prop on the transition component so those can
be dropped to a 1.55× ("relaxed") multiplier later without a refactor. Ship everything on
cinematic; make the dial exist.

---

# Task 2 — Smooth scrolling

`index.css:105` already sets `html { scroll-behavior: smooth }` and correctly overrides it
to `auto` inside the `prefers-reduced-motion` block. Keep both. The remaining work is the
things that fight it:

**2.1 `ScrollToTop` is the main offender.** It calls `window.scrollTo(0, 0)` in a `useEffect`
on `pathname` change. With `scroll-behavior: smooth` in force this animates a scroll *while*
the route is transitioning, so the outgoing page visibly scrolls away. Rewrite it to run on
the incoming page's mount and to jump instantly rather than smoothly:
`window.scrollTo({ top: 0, behavior: 'instant' })`. Smooth scrolling is for in-page
navigation the user initiated, not for route resets they did not ask for.

**2.2 Hash links need scroll padding.** `SiteHeader` is sticky, and the landing page's
`#features` / `#about` hash links currently scroll the target under it. Add
`scroll-padding-top` on `html` matching the header height (and the condensed height, if the
shrink-header work lands). Also add `scroll-margin-top` on the hash targets themselves as a
fallback for browsers that resolve fragment navigation before `scroll-padding` applies.

**2.3 Do not add a scroll-hijacking library.** Lenis, Locomotive and friends replace native
scrolling with a rAF-driven transform. That breaks native keyboard scrolling, focus
scroll-into-view, browser find-in-page, the scrollbar drag position, and `IntersectionObserver`
timing — which `Prose.tsx`'s `useActiveSection` and every `whileInView` reveal depend on.
It would also fight the blur reveals in Task 1 by running two animation loops. If you believe
a specific effect genuinely requires it, stop and explain rather than adding it.

**2.4 Fix what actually makes scrolling feel rough.** The real causes here are layer churn
and long tasks, not the scroll interpolation: retained `will-change`, retained `blur(0px)`,
animating non-compositor properties, and the ambient CSS keyframes (`orb-a/b/c` 9s,
`art-float-a/b/c` 13s, `halo-sweep` 26s, `dust-drift` 22s) all running on the dashboard at
once. Audit those, and add `content-visibility: auto` to long below-the-fold sections on the
policy pages and `CommunityPage`. Measure before and after with a Performance recording —
report the numbers in `ANIMATION-PROGRESS.md` rather than asserting improvement.

---

# Task 3 — Navigation bar, with the `FluidTabs` indicator

Restore the navigation bar and adopt the `FluidTabs` indicator motion. The reference code is
at the end of this document.

## 3.1 Take the motion, not the roles — this one matters

`FluidTabs` is a **tabs** component: `role="tablist"`, `role="tab"`, `aria-selected`, arrow-key
manual activation. Site navigation that changes the URL is **not** a tab set. Using tab
semantics for router links is a real accessibility regression: it tells a screen reader user
that activating the control will reveal a panel in place, when it actually navigates.

So, for `SiteHeader`:

- Keep `<nav aria-label="…">` with react-router `NavLink`s and `aria-current="page"`.
- Do **not** apply `role="tablist"` / `role="tab"` / `aria-selected` to the site nav.
- Do **not** add arrow-key roving focus to the nav. Links are Tab-navigable by convention,
  and hijacking arrow keys in a navigation landmark surprises keyboard users.
- Take from `FluidTabs`: the `layoutId` indicator, the `INDICATOR_SPRING`, the
  `LABEL_TRANSITION` scale-settle on the active label, and the focus-ring approach.

Use the genuine `FluidTabs` component — roles, roving focus, `useTabSelection` and all — for
the places that really are tab sets: the `AdminDashboard` tab switcher in `PageHeading` and
`DictionaryPage`'s tier filter. Those currently use `Pill.tsx`'s `Segmented`.

## 3.2 The indicator spring

```ts
const INDICATOR_SPRING = { type: 'spring', stiffness: 380, damping: 34, mass: 0.75 };
const LABEL_TRANSITION = { duration: 0.28, ease: [0.32, 0.72, 0, 1] };
```

These are good values — keep them, but understand where they land. Phase A already removed
every hand-written spring literal from the components: `grep -rn "stiffness" src` returns
`lib/transitions.ts` only, and the travelling indicators all read `spring('snap')` —
`Pill.tsx:46` (the `Thumb`) and `SiteHeader.tsx:169` (`layoutId="nav-underline"`). In the
`motion` family, `snap` is `1204.1 / 69.1 / 1` at a 0.15s reference duration. That is correct
for a 4px hover nudge and wrong for an indicator crossing 200–400px: it arrives so fast that
the travel is not perceived, which is exactly why the current underline still reads as a cut
even though it is technically animated.

So do not put 380/34/0.75 in a component. Add it to `lib/motion.ts` as one named export and
point both indicators at it:

```ts
/** The travelling-indicator spring. Deliberately outside the tier system: tiers
 *  are scaled for short distances, and an indicator crossing the nav needs a
 *  softer spring than `snap` regardless of family. ~417ms to visual settle. */
export const INDICATOR_SPRING = {
  type: 'spring', stiffness: 380, damping: 34, mass: 0.75,
} as const;
```

Then `Pill.tsx`'s `Thumb`, the nav indicator, and `FluidTabs` all use `INDICATOR_SPRING`.
Leave `Drawer.tsx`'s `spring('gentle')` and `Button.tsx`'s `spring('snap')` alone — those are
not travelling indicators. Afterwards, `grep -rn "stiffness" frontend/src` must return
`lib/transitions.ts` and this one constant, nothing else.

For reference, that spring settles visually in ~417ms (its mathematical tail runs to ~780ms;
the demo trims at 0.4% deviation). If you ever need it as a WAAPI `linear()` easing rather
than a Motion spring, sample it rather than approximating with a bezier.

## 3.3 Required adaptations to the pasted code

The reference code is written for Next.js + React 19 + shadcn/ui. This project is Vite +
React 18 + Tailwind 3.4 with its own token set. Every item below will break or silently
misrender if pasted verbatim:

| in the reference | in this project |
| --- | --- |
| `use(FluidTabsContext)` | **React 19 only.** Use `useContext(FluidTabsContext)`. This is a hard build error, not a subtlety. |
| `"use client"` | Remove. No-op in Vite, misleading. |
| `import { motion } from "motion/react"` | Works as-is — the alias is already configured. |
| `cn` from `@/lib/utils` | **Does not exist.** There is no `cn` helper and no `@` path alias. Either add `lib/cn.ts` wrapping `clsx` (already a dependency) and a `@` alias, or use the project's existing class-composition style. Pick one and note it. |
| `bg-muted`, `bg-background`, `text-primary-foreground`, `bg-primary`, `ring`, `ring-offset-background` | shadcn CSS variables that **do not exist** in `tailwind.config.js`. Map to the project's semantic tokens: `bg-surface` / `bg-card` / `bg-page`, `text-on-accent`, `bg-accent`, `ring-accent/40`. An unmapped Tailwind class emits nothing and fails silently — verify visually in both themes. |
| `[&_svg]:size-[18px]` | `size-*` exists in 3.4, so this is fine. Confirm the arbitrary-variant syntax compiles under 3.4. |
| `motion-reduce:transition-none` | Keep, but the JS spring is not covered by it — gate `INDICATOR_SPRING` on `useReducedMotionSafe()` and fall back to an opacity swap with no travel. |

## 3.4 "Restore the navigation bar" — what is actually missing

The nav is not deleted. `SiteHeader.tsx` has a `FOCUS_PATHS` set —

```ts
const FOCUS_PATHS = new Set(['/translation','/text-to-sign','/dictionary','/lessons','/lesson-play','/community']);
```

— and `showLinks = !FOCUS_PATHS.has(pathname)`, so on the six signed-in working screens the
link pill and the mobile menu button both disappear and only the logo plus the account menu
remain. That is what reads as the nav vanishing, and it is worse than it sounds: those six are
where a signed-in user spends their session, so in practice the nav is absent from the whole
app and present only on the marketing pages.

The original reasoning in the file's comment is sound — a second row of pills competes with
the camera controls and the player. Do not simply delete `FOCUS_PATHS` and hand those screens
a full-width link pill. Restore the nav there in condensed form:

- Same four `APP_LINKS`, same `NavLink`s, rendered as an icon-only rail using the existing
  `SheetIcon` mapping. Each link keeps a visible-on-hover/focus label or an `aria-label` —
  never an icon with no accessible name.
- 44×44 minimum per target, and the pill stays in the same header row so nothing new is added
  to the vertical budget.
- The indicator travels between the condensed and the full form, because the header no longer
  unmounts (1.0). Use one `layoutId` across both so switching from `/team` to `/dictionary`
  slides the indicator rather than cross-fading it.
- If a screen genuinely cannot spare the row, hide on scroll rather than by route — the user
  gets it back with an upward flick. Do not make "no nav" the resting state of a page.

Two more things the current header needs:

**The indicator becomes a fill, not an underline.** `FluidTabs` moves a filled pill behind the
active label; `SiteHeader` moves a 2px underline. Adopt the fill so the nav matches the
`Segmented` controls it sits above, and so the active item is legible without relying on a
hairline. Keep `layoutId`, swap the element. The label colour flip (`text-ink-2` →
`text-on-accent`) must be a colour transition, not an opacity crossfade, or you get a
one-frame washed-out label as the fill arrives.

**Hash links have no active state.** `PUBLIC_LINKS` mixes two routes with two landing-page
hash links (`#features`, `#about`). A travelling fill has to resolve where it sits when the
user is at `/#features`. Wire the two hash links to an `IntersectionObserver` (there is
already a `useActiveSection` in `Prose.tsx` — reuse it, do not write a second one) and let the
indicator sit on the section in view. If you decide that is too noisy on the landing page,
the acceptable alternative is: indicator only for route links, hash links get an underline on
hover/focus and no indicator. Pick one and write down which, in `ANIMATION-PROGRESS.md`.

---

# Task 4 — Buttons, with `InteractiveHoverButton`

The dot that expands to fill the button while the label slides out and a second label slides
in. It is a good effect and it is also the easiest one in this document to ship badly.

## 4.1 Extend `Button.tsx`; do not add a parallel component

`Button.tsx` already owns `BASE` + `VARIANTS` + `SIZES`, `buttonClass()`, `Button`,
`ButtonLink`, `IconButton`, `MultiStateButton` and the `Arrow` nudge, and pages import from
it. A second button component with its own hover language would give the site two primary CTA
styles. Add this as a `sweep` variant (or an `interactive` prop) that composes with the
existing sizes and the existing focus ring, and make sure `ButtonLink` can take it too — the
hero CTA is a link, and a `<button>` that navigates is the more common accessibility bug here.

## 4.2 Defects in the pasted implementation — fix all six

1. **`children` is rendered twice with no `aria-hidden`.** A screen reader reads the label
   twice, and any `id` inside it is duplicated in the document. The second (incoming) layer is
   decoration: `aria-hidden="true"`, and it must never contain focusable content.
2. **The two layers must carry the same words.** Do not use the swap to reveal different copy
   ("Get started" → "Let's go"). The visible label would stop matching the accessible name,
   which breaks voice control and fails 2.5.3 Label in Name.
3. **`transition-all duration-300`** on three elements including one that scales by 100×.
   `all` means the browser watches every animatable property. Narrow each to what actually
   moves: `transition-transform`, and `transition-[transform,opacity]` on the labels.
4. **`group-hover:scale-[100.8]` is a guess.** A 2px dot at 100.8× is 201.6px — narrower than
   a wide CTA, so the fill stops short and you see a circle instead of a filled pill. Compute
   it: the dot must cover a rectangle `w × h` from a point at the left inset, so the required
   diameter is `2 × hypot(w, h)`. Either scale from a token-sized dot with a value derived per
   size (`sm` / `md` / `lg` have known paddings), or drop the dot and animate a
   `clip-path: circle()` from `0%` at the dot's position to `150%` — same look, one property,
   no magic number. The demo in `page-transition-demos.html` uses `scale(46)` on an 8px dot,
   which is the same maths for the `md` size.
5. **Hover-only means keyboard and touch get nothing.** Add `focus-visible` as a trigger
   alongside `group-hover`, and wrap the effect in `@media (hover: hover)` so a tap on mobile
   does not leave a button stuck mid-sweep. On touch, the button keeps the existing press
   feedback and that is enough.
6. **`ArrowRight` from `lucide-react`.** The package is installed (`^1.34.0`), but every icon
   in the app comes from `components/ui/icons.ts`. Use that set, and mirror it in RTL —
   `[dir=rtl] &  svg { transform: scaleX(-1) }` — along with the slide direction, which must
   travel the other way in Arabic. `Arrow` in `Button.tsx` has the same latent RTL bug; fix it
   while you are there.

## 4.3 Contrast, and both themes

The expanded fill inverts the label's background mid-hover, so the label colour has to change
with it. Use `bg-accent` + `text-on-accent` rather than shadcn's `bg-primary` /
`text-primary-foreground` — the project's `on-accent` exists precisely because the dark theme's
accent is light blue and white text on it measures 3.7:1 (see the `primary` variant comment in
`Button.tsx`). Check the label against the fill in both themes at the midpoint of the
animation, not just at the end, and check the `outline` variant, where the resting state has
no fill at all.

## 4.4 Where it goes, and where it must not

Apply it to the page-level primary calls to action: the landing hero, the sign-up and sign-in
submits' resting state, the dictionary's empty-state prompt, the lessons "Start lesson" card
CTA. That is roughly one per screen — the effect earns attention, and a screen with four of
them has none left to give.

Do **not** apply it to:

- `MultiStateButton`. Its label *is* the request's state; a hover that hides the label and
  slides in a copy of it will fight `loading` / `success` / `error` and can show "Working…"
  sliding in as if it were a new state. Honesty of state outranks the effect.
- `IconButton`. There is no label to swap, and the sweep would erase the icon.
- The `danger` variant. A destructive action should not be the most inviting thing on screen.
- Dense rows: `AdminDashboard`'s tables, `UserManagementPanel`, `PostActions`. `size="sm"`
  keeps the plain hover.
- Anything inside a `GlowCard` wrapper that would need `overflow: hidden` added to clip the
  sweep. The button clips itself; do not add a clip to an ancestor.

Reduced motion: no sweep, no slide. The hover state becomes the filled background applied
directly, over ~120ms of colour only. The control must still visibly respond to hover.

---

# Verification and definition of done

Run these, in this order, and do not skip to the next task on a red result.

**Per commit**

- `npm run build` (`tsc -b && vite build`) — clean.
- `npm run lint` — clean, no new disables.
- `grep -rn "stiffness" frontend/src` → `lib/transitions.ts` + `INDICATOR_SPRING` only.
- `grep -rn "blur(0px)" frontend/src` → nothing. Animations end on `filter: none`.
- `grep -rn "will-change" frontend/src` → every occurrence is either a CSS class removed after
  the animation, or set and cleared in JS. No permanent `will-change` on a route container.

**Interaction pass** — do this by hand, on `/`, `/team`, `/dictionary`, `/translation` and
`/dashboard` at minimum:

- Rapid double-click two different nav links mid-transition: you land on the second one, with
  no orphaned page and no stuck blur. Then browser Back, twice — same behaviour.
- Tab through the header from the skip link: skip link → logo → each nav link → theme toggle →
  account menu, focus ring visible on every stop, no focus lost after a navigation.
- With a screen reader, navigate to a page with a split headline: the `h1` reads as one
  sentence, once. Not word by word, and not twice.
- Toggle OS reduced motion **while the app is open**: the next navigation is a crossfade with
  no blur and no word split. (This is what `useReducedMotionSafe` buys over Motion's
  mount-time capture — if it needs a reload, it is wired wrong.)
- Switch to Arabic / RTL: reveal `y` is unchanged, any x-travel and every arrow mirror.
- Both themes, on each of the four canvas routes: the stage does not blur, the video/avatar
  does not drop frames during the transition.

**Instrumented pass**

- DevTools → Layers, 1s after a transition settles: no retained composited layers beyond the
  baseline. Record the count before and after.
- Performance recording of a navigation and of a scroll down `PrivacyPolicyPage` and
  `CommunityPage`, before and after Task 2. Report dropped frames and the longest task —
  numbers, in `ANIMATION-PROGRESS.md`. "Feels smoother" is not a result.
- Throttle CPU 4× and navigate: the transition degrades gracefully rather than stuttering
  through the blur. If it does not, reduce the blur radius before reducing the duration.

**Done means**

`ANIMATION-PROGRESS.md` has an appended section per task with: what changed, which files, the
decisions where this document offered a choice (the `cn` question in 3.3, the hash-link
indicator in 3.4), the before/after performance numbers, and anything you deliberately did not
do. One commit per task, task named in the message.

---

# Appendix — reference code, verbatim

Provided for reference only. Every adaptation in 3.3 and 4.2 applies before any of this
compiles or behaves correctly in this project.


## `shared.ts`

```tsx
// shared.ts
import { type FocusEvent, type KeyboardEvent, useCallback, useState } from "react";
import { cn } from "@/lib/utils";

/** Visible focus ring — use with a matching border-radius class. */
export function tabFocusClass(radiusClass: string) {
  return cn(
    radiusClass,
    "outline-none focus-visible:z-10",
    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  );
}

export function useTabSelection({
  defaultActiveIndex = 0,
  activeIndex: activeIndexProp,
  onActiveIndexChange,
}: {
  defaultActiveIndex?: number;
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
}) {
  const [uncontrolledIndex, setUncontrolledIndex] = useState(defaultActiveIndex);
  const [keyboardFocusIndex, setKeyboardFocusIndex] = useState<number | null>(null);
  const activeIndex = activeIndexProp ?? uncontrolledIndex;
  const focusedIndex = keyboardFocusIndex ?? (activeIndex >= 0 ? activeIndex : 0);

  const setActiveIndex = useCallback(
    (index: number) => {
      onActiveIndexChange?.(index);
      if (activeIndexProp === undefined) {
        setUncontrolledIndex(index);
      }
      setKeyboardFocusIndex(null);
    },
    [activeIndexProp, onActiveIndexChange],
  );

  const setFocusedIndex = useCallback((index: number) => {
    setKeyboardFocusIndex(index);
  }, []);

  return { activeIndex, setActiveIndex, focusedIndex, setFocusedIndex };
}

export function focusTabInList(tablist: HTMLElement, index: number) {
  queueMicrotask(() => {
    tablist.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
  });
}

export function handleTabListFocusCapture(
  event: FocusEvent<HTMLElement>,
  activeIndex: number,
  setFocusedIndex: (index: number) => void,
) {
  const related = event.relatedTarget as Node | null;
  if (related && event.currentTarget.contains(related)) {
    return;
  }
  const index = activeIndex >= 0 ? activeIndex : 0;
  setFocusedIndex(index);
  focusTabInList(event.currentTarget, index);
}

/** Manual activation: arrows move focus; Enter / Space select the focused tab. */
export function handleTabListKeyDown(
  event: KeyboardEvent<HTMLElement>,
  count: number,
  setActiveIndex: (index: number) => void,
  setFocusedIndex: (index: number) => void,
) {
  if (count < 1) {
    return;
  }

  const tablist = event.currentTarget;
  const tabs = tablist.querySelectorAll<HTMLElement>('[role="tab"]');
  const target = event.target as HTMLElement;
  const currentTab = target.closest<HTMLElement>('[role="tab"]');

  if (!currentTab || !tablist.contains(currentTab)) {
    return;
  }

  const currentIndex = Array.from(tabs).indexOf(currentTab);
  if (currentIndex === -1) {
    return;
  }

  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    setActiveIndex(currentIndex);
    setFocusedIndex(currentIndex);
    return;
  }

  if (count < 2) {
    return;
  }

  let next: number | null = null;
  switch (event.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = (currentIndex + 1) % count;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = (currentIndex - 1 + count) % count;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = count - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  setFocusedIndex(next);
  focusTabInList(tablist, next);
}
```

## `fluid-tabs.tsx`

```tsx
// fluid-tabs.tsx
"use client";

import { motion } from "motion/react";
import {
  Children,
  type ComponentProps,
  createContext,
  type FocusEvent,
  isValidElement,
  type KeyboardEvent,
  type ReactNode,
  use,
  useId,
  useMemo,
} from "react";
import { cn } from "@/lib/utils";
import {
  handleTabListFocusCapture,
  handleTabListKeyDown,
  tabFocusClass,
  useTabSelection,
} from "./shared";

const INDICATOR_SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 34,
  mass: 0.75,
};

const LABEL_TRANSITION = {
  duration: 0.28,
  ease: [0.32, 0.72, 0, 1] as const,
};

type FluidTabsContextValue = {
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  focusedIndex: number;
  setFocusedIndex: (index: number) => void;
  indicatorLayoutId: string;
};

const FluidTabsContext = createContext<FluidTabsContextValue | null>(null);

type FluidTabSlotContextValue = {
  index: number;
};

const FluidTabSlotContext = createContext<FluidTabSlotContextValue | null>(null);

function useFluidTabs() {
  const context = use(FluidTabsContext);
  if (!context) {
    throw new Error("FluidTabs primitives must be used within <FluidTabs>.");
  }
  return context;
}

function FluidTabSlot({ index, children }: { index: number; children: ReactNode }) {
  const value = useMemo(() => ({ index }), [index]);
  return <FluidTabSlotContext.Provider value={value}>{children}</FluidTabSlotContext.Provider>;
}

function useFluidTabSlot() {
  const context = use(FluidTabSlotContext);
  if (!context) {
    throw new Error("FluidTabs.Tab must be a direct child of <FluidTabs.List>.");
  }
  return context;
}

type FluidTabsRootProps = {
  children: ReactNode;
  defaultActiveIndex?: number;
  activeIndex?: number;
  onActiveIndexChange?: (index: number) => void;
  className?: string;
};

function FluidTabsRoot({
  children,
  defaultActiveIndex = 0,
  activeIndex: activeIndexProp,
  onActiveIndexChange,
  className,
}: FluidTabsRootProps) {
  const { activeIndex, setActiveIndex, focusedIndex, setFocusedIndex } = useTabSelection({
    defaultActiveIndex,
    activeIndex: activeIndexProp,
    onActiveIndexChange,
  });
  const indicatorLayoutId = `fluid-tab-indicator-${useId().replace(/:/g, "")}`;

  const rootContext = useMemo(
    () => ({
      activeIndex,
      setActiveIndex,
      focusedIndex,
      setFocusedIndex,
      indicatorLayoutId,
    }),
    [activeIndex, setActiveIndex, focusedIndex, setFocusedIndex, indicatorLayoutId],
  );

  return (
    <FluidTabsContext.Provider value={rootContext}>
      <div className={cn("flex w-full max-w-md items-center justify-center", className)}>
        {children}
      </div>
    </FluidTabsContext.Provider>
  );
}

type FluidTabsListProps = ComponentProps<"nav"> & {
  "aria-label"?: string;
};

function FluidTabsList({
  className,
  children,
  "aria-label": ariaLabel = "Tabs",
  onKeyDown,
  onFocusCapture,
  ...props
}: FluidTabsListProps) {
  const { activeIndex, setActiveIndex, setFocusedIndex } = useFluidTabs();
  const tabs = Children.toArray(children).filter(isValidElement);
  const count = tabs.length;

  return (
    <nav
      aria-label={ariaLabel}
      className={cn("relative overflow-visible rounded-full bg-muted p-1 shadow-sm", className)}
      {...props}
    >
      <div
        role="tablist"
        tabIndex={0}
        onFocusCapture={(event: FocusEvent<HTMLElement>) => {
          onFocusCapture?.(event);
          handleTabListFocusCapture(event, activeIndex, setFocusedIndex);
        }}
        onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
          onKeyDown?.(event);
          if (!event.defaultPrevented) {
            handleTabListKeyDown(event, count, setActiveIndex, setFocusedIndex);
          }
        }}
        className="flex w-full gap-1"
      >
        {tabs.map((tab, index) => (
          <FluidTabSlot key={tab.key ?? index} index={index}>
            {tab}
          </FluidTabSlot>
        ))}
      </div>
    </nav>
  );
}

function FluidTabsIcon({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 empty:hidden [&_svg]:size-[18px]", className)}
      {...props}
    />
  );
}

function FluidTabsLabel({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("whitespace-nowrap", className)} {...props} />;
}

type FluidTabsTabProps = ComponentProps<"button"> & {
  label?: string;
};

function FluidTabsTab({
  className,
  children,
  label,
  onClick,
  onFocus,
  ...props
}: FluidTabsTabProps) {
  const { activeIndex, setActiveIndex, setFocusedIndex, indicatorLayoutId } = useFluidTabs();
  const { index } = useFluidTabSlot();
  const isSelected = activeIndex === index;

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isSelected}
      {...(label ? { "aria-label": label } : {})}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          setActiveIndex(index);
        }
      }}
      onFocus={(event: FocusEvent<HTMLButtonElement>) => {
        onFocus?.(event);
        if (!event.defaultPrevented) {
          setFocusedIndex(index);
        }
      }}
      className={cn(
        tabFocusClass("rounded-full"),
        "relative z-10 flex flex-1 items-center justify-center px-4 py-2.5 text-sm font-semibold",
        "motion-reduce:transition-none",
        className,
      )}
      {...props}
    >
      {isSelected ? (
        <motion.span
          layoutId={indicatorLayoutId}
          className="absolute inset-0 block rounded-full bg-background shadow-sm"
          transition={INDICATOR_SPRING}
          aria-hidden
        />
      ) : null}
      <motion.span
        className="relative z-10 inline-flex items-center justify-center gap-2"
        animate={{ scale: isSelected ? 1 : 0.98 }}
        transition={LABEL_TRANSITION}
      >
        {children}
      </motion.span>
    </button>
  );
}

const FluidTabs = Object.assign(FluidTabsRoot, {
  List: FluidTabsList,
  Tab: FluidTabsTab,
  Icon: FluidTabsIcon,
  Label: FluidTabsLabel,
});

export default FluidTabs;
export { FluidTabsIcon, FluidTabsLabel, FluidTabsList, FluidTabsRoot, FluidTabsTab, useFluidTabs };
```

## `interactive-hover-button.tsx`

```tsx
// interactive-hover-button.tsx
import { ArrowRight } from "lucide-react"
import { cn } from "@/lib/utils"

export function InteractiveHoverButton({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        "group bg-background relative w-auto cursor-pointer overflow-hidden rounded-full border p-2 px-6 text-center font-semibold",
        className
      )}
      {...props}
    >
      <div className="flex items-center justify-center gap-2">
        <div className="bg-primary h-2 w-2 rounded-full transition-all duration-300 group-hover:scale-[100.8]"></div>
        <span className="inline-block transition-all duration-300 group-hover:translate-x-12 group-hover:opacity-0">
          {children}
        </span>
      </div>
      <div className="text-primary-foreground absolute top-0 z-10 flex h-full w-full translate-x-12 items-center justify-center gap-2 opacity-0 transition-all duration-300 group-hover:-translate-x-5 group-hover:opacity-100">
        <span>{children}</span>
        <ArrowRight />
      </div>
    </button>
  )
}
```
