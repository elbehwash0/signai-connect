/**
 * Read-only view of the session, for chrome that needs to know who is signed in.
 *
 * This is not an auth refactor: the tokens still live in the same localStorage
 * keys that api.ts, ProtectedRoute and every page already read, and nothing here
 * changes how sign-in works. It exists because the shared header needs the same
 * five values on every page, and having each page re-read localStorage to build
 * its own navbar is how the 17 navbars drifted apart in the first place.
 *
 * The storage plumbing itself lives in `lib/session.ts`, so `api.ts` can clear
 * the session without importing this module (which imports `api.ts`).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { clearSession, readSession, writeSession, type Session } from './session';

export { clearSession, readSession, writeSession, SESSION_KEYS, isPublicPath } from './session';
export type { Session } from './session';

export interface UseAuth extends Session {
    /** Clear the session and go to the landing page. */
    logout: () => void;
}

export function useAuth(): UseAuth {
    const navigate = useNavigate();
    const [session, setSession] = useState<Session>(readSession);

    useEffect(() => {
        const refresh = () => setSession(readSession());
        // `storage` covers sign-out in another tab; the custom event covers this
        // one, since a tab does not receive its own storage events.
        window.addEventListener('storage', refresh);
        window.addEventListener('signai:sessionchange', refresh);
        return () => {
            window.removeEventListener('storage', refresh);
            window.removeEventListener('signai:sessionchange', refresh);
        };
    }, []);

    // The name and avatar in localStorage were written at sign-in and go stale
    // when the profile is edited elsewhere. Pages already re-fetch this on
    // mount one by one; doing it once here keeps the header honest.
    useEffect(() => {
        if (!session.isLoggedIn || !session.userId) return;
        let cancelled = false;
        api.get(`/users/${session.userId}/profile/`)
            .then((res) => {
                if (cancelled) return;
                /* A *missing* userName means the response was not a profile, so
                   leave the cache alone. An *empty* userAvatar is a different
                   thing: it is the server saying "this person has no photo", and
                   the previous `avatar || s.avatarUrl` read that as "no answer"
                   and kept whatever was cached. So an account that had ever had
                   a photo could never go back to the generated avatar — which is
                   why the redesigned one only ever appeared on brand-new
                   accounts. The server is the authority on both fields. */
                if (typeof res.data?.userName !== 'string') return;
                const name = res.data.userName;
                const avatar =
                    typeof res.data.userAvatar === 'string' ? res.data.userAvatar : '';
                /* writeSession dispatches `signai:sessionchange`, which the
                   listener above turns into a re-read — so no setSession here.
                   The effect's deps are isLoggedIn and userId, neither of which
                   this changes, so it cannot re-trigger itself. */
                writeSession({ user_name: name, profile_picture: avatar });
            })
            .catch(() => {
                // Offline, or a 404 on a deleted account: keep the cached values
                // rather than blanking the header. A 401 is handled by api.ts,
                // which clears the session — and only redirects if the current
                // route needs one, so this does not throw a visitor reading the
                // landing page onto the sign-in form.
            });
        return () => { cancelled = true; };
    }, [session.isLoggedIn, session.userId]);

    /**
     * Deliberate sign-out lands on the landing page, not the sign-in form.
     *
     * The two are different intents that used to share one destination. Being
     * *sent* to `/login` — by `ProtectedRoute` guarding a page, or by `api.ts`
     * on a 401 — means "we need credentials to continue", so the form is the
     * right place to stand. Choosing to sign out means the opposite: the reader
     * is done, and answering that with the form reads as a demand to sign back
     * in. `/` is the public front door, and the header there offers sign-in as
     * an option rather than a prompt.
     */
    const logout = useCallback(() => {
        clearSession();
        navigate('/');
    }, [navigate]);

    return { ...session, logout };
}
