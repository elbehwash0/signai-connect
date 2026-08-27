/**
 * PORTED VERBATIM from ../motion-lab `src/lib/useReducedMotionSafe.tsx` @ commit
 * 22580a3. Imports only from `react` (React 18.3's `useSyncExternalStore`), so it
 * runs here unchanged. Re-sync from motion-lab rather than hand-editing.
 * See ANIMATION-PROGRESS.md.
 */

/**
 * `prefers-reduced-motion`, as a definite boolean that tracks changes, with an
 * override for demos.
 *
 * Two problems with reading the preference directly, both of which this file
 * exists to solve exactly once rather than in all 68 components.
 *
 * The shape. Motion's `useReducedMotion()` returns `boolean | null` — `null`
 * before it has read the media query. That is honest for a hook that cannot know
 * yet, but it pushes a three-state check into every component, and the tempting
 * `if (reduced)` shortcut silently treats "don't know" as "don't reduce". Here it
 * resolves to `false`, once, in one place.
 *
 * The staleness, which is the substantive reason this hook subscribes to
 * `matchMedia` itself instead of delegating. Motion's version is:
 *
 *     const [shouldReduceMotion] = useState(prefersReducedMotion.current)
 *     // TODO See if people miss automatically updating shouldReduceMotion
 *
 * — the preference is captured at mount and never updated. Motion keeps a
 * module-level `change` listener, so `prefersReducedMotion.current` stays
 * correct, but the hook has already destructured its initial state and holds no
 * subscription. A visitor who turns on "reduce motion" while the page is open is
 * therefore ignored until they reload, which is the moment they are most likely
 * to be reaching for the setting. `useSyncExternalStore` subscribes properly, so
 * the answer is live.
 *
 * That staleness is also what four failing checks in `c01-verify.mjs` were
 * actually reporting: CDP emulates the media query after the page has mounted,
 * so a mount-time read never saw it and the reduced-motion measurements were of
 * full motion.
 *
 * The override exists because the gallery needs to *show* the reduced fallback
 * without the OS setting changing underneath it. Authoritative verification
 * still emulates the real media query; this is for looking at.
 */

import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

/** The explicit form, matching what the CSS in `index.css` tests for. */
const QUERY = '(prefers-reduced-motion: reduce)'

const query = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(QUERY)
    : null

const subscribe = (onChange: () => void) => {
  const mq = query()
  if (!mq) return () => {}
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

const getSnapshot = () => query()?.matches ?? false

/** No media query on the server, so the animated path is the safe default. */
const getServerSnapshot = () => false

/** `undefined` = defer to the media query. A boolean forces the answer. */
const ReducedMotionOverride = createContext<boolean | undefined>(undefined)

export function ReducedMotionProvider({
  value,
  children,
}: {
  value: boolean | undefined
  children: ReactNode
}) {
  return (
    <ReducedMotionOverride.Provider value={value}>
      {children}
    </ReducedMotionOverride.Provider>
  )
}

/**
 * `true` when motion should be reduced. Never `null`, and re-renders when the
 * preference changes.
 *
 * A component reading this must still render something meaningful — the brief's
 * rule is a reduced or static fallback, not a disabled component.
 */
export function useReducedMotionSafe(): boolean {
  const override = useContext(ReducedMotionOverride)
  const preference = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  )
  return override ?? preference
}
