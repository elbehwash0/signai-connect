/**
 * Read-only view of the session, for chrome that needs to know who is signed in.
 *
 * This is not an auth refactor: the tokens still live in the same localStorage
 * keys that api.ts, ProtectedRoute and every page already read, and nothing here
 * changes how sign-in works. It exists because the shared header needs the same
 * five values on every page, and having each page re-read localStorage to build
 * its own navbar is how the 17 navbars drifted apart in the first place.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';

/** Every key the session writes. Logout must clear all of them — see below. */
const SESSION_KEYS = [
    'access_token',
    'refresh_token',
    'user_role',
    'user_name',
    'profile_picture',
    'user_id',
] as const;

export interface Session {
    isLoggedIn: boolean;
    isAdmin: boolean;
    name: string;
    role: string;
    userId: string;
    avatarUrl: string;
}

function read(key: string): string {
    try {
        return localStorage.getItem(key) || '';
    } catch {
        return '';
    }
}

export function readSession(): Session {
    const role = read('user_role');
    return {
        isLoggedIn: !!read('access_token'),
        isAdmin: role === 'ADMIN',
        name: read('user_name') || 'User',
        role,
        userId: read('user_id'),
        avatarUrl: read('profile_picture'),
    };
}

export function clearSession() {
    try {
        // Note that the existing per-page logout handlers clear five keys and
        // miss `user_id`, so a stale id outlives the sign-out and the next
        // account's "is this my profile" checks compare against it. Clearing
        // the whole set here is the fix.
        for (const key of SESSION_KEYS) localStorage.removeItem(key);
    } catch {
        /* nothing to clear */
    }
    window.dispatchEvent(new Event('signai:sessionchange'));
}

export interface UseAuth extends Session {
    /** Clear the session and go to the sign-in page. */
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
                const name = res.data?.userName;
                const avatar = res.data?.userAvatar;
                if (!name && !avatar) return;
                try {
                    if (name) localStorage.setItem('user_name', name);
                    if (avatar) localStorage.setItem('profile_picture', avatar);
                } catch {
                    /* ignore */
                }
                setSession((s) => ({
                    ...s,
                    name: name || s.name,
                    avatarUrl: avatar || s.avatarUrl,
                }));
            })
            .catch(() => {
                // Offline or a 404 on a deleted account: keep the cached values
                // rather than blanking the header. A 401 is already handled by
                // api.ts, which clears the session and redirects.
            });
        return () => { cancelled = true; };
    }, [session.isLoggedIn, session.userId]);

    const logout = useCallback(() => {
        clearSession();
        navigate('/login');
    }, [navigate]);

    return { ...session, logout };
}
