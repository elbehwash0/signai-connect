import { useEffect } from 'react';

/**
 * Puts the incoming page at the top.
 *
 * Mounted inside the keyed route container, so its one effect runs when the new
 * page arrives — not on every location change. That distinction matters: the
 * outgoing page is still mounted while it animates out and still sees context
 * updates, so a `[pathname]` dependency would scroll the page the user is
 * watching leave, which is the jump this transition exists to remove. The hash
 * is read from the document rather than from `useLocation`, so there is no
 * dependency to justify and nothing to re-run.
 *
 * `behavior: 'instant'` rather than the document's `scroll-behavior: smooth`.
 * The page has already been replaced; smoothly scrolling the *new* page's
 * content up from wherever the old one happened to be is motion that describes
 * nothing, and it races the entrance animation. A hash target is left alone —
 * the landing page and `Prose` scroll to it themselves, smoothly, because there
 * the movement does mean something.
 */
export default function ScrollToTop() {
    useEffect(() => {
        if (window.location.hash) return;
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }, []);

    return null;
}
