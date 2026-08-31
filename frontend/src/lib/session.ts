/**
 * The session, as plain functions.
 *
 * Split out of `lib/auth.ts` so that `api.ts` can clear the session on a 401
 * without importing the React hook module that imports `api.ts` in turn. Same
 * localStorage keys as before; nothing here changes how sign-in works.
 */

/** Every key the session writes. Signing out must clear all of them. */
export const SESSION_KEYS = [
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

export type SessionKey = typeof SESSION_KEYS[number];

/**
 * Write session values, then tell this tab they changed.
 *
 * Both halves matter. A tab does not receive its own `storage` events, so code
 * that called `localStorage.setItem` directly — which was all four of the places
 * that write these keys — updated storage and left every mounted `useAuth`
 * showing the old value until a full reload. That is why editing your name on
 * the profile page did not change the name in the header or the admin table.
 *
 * `?? ''` is the second half: `setItem(k, undefined)` stores the *string*
 * `"undefined"`, which is truthy, so a missing avatar field became a photo url
 * of `"undefined"` and rendered as a broken image.
 */
export function writeSession(values: Partial<Record<SessionKey, string | undefined>>) {
    try {
        for (const [key, value] of Object.entries(values)) {
            localStorage.setItem(key, value ?? '');
        }
    } catch {
        /* private mode blocks localStorage; the in-memory session still updates */
    }
    window.dispatchEvent(new Event('signai:sessionchange'));
}

export function clearSession() {
    try {
        // The old per-page logout handlers cleared five keys and missed
        // `user_id`, so a stale id outlived the sign-out and the next account's
        // "is this my profile" checks compared against it.
        for (const key of SESSION_KEYS) localStorage.removeItem(key);
    } catch {
        /* nothing to clear */
    }
    window.dispatchEvent(new Event('signai:sessionchange'));
}

/**
 * Routes that render without a session.
 *
 * This exists because of a real bug: `api.ts` used to hard-navigate to /login on
 * *any* 401, from anywhere. Opening the site with an expired token in
 * localStorage rendered the landing page, the header's profile refresh 401'd,
 * and the interceptor threw you onto the sign-in form — so the site appeared to
 * boot into sign-in. Being signed out on a public page is a normal state, not a
 * redirect.
 */
const PUBLIC_PATHS = new Set([
    '/',
    '/login',
    '/signup',
    '/contact',
    '/team',
    '/privacy',
    '/privacy-policy',
    '/cookies',
    '/cookie-policy',
    '/terms',
    '/terms-of-service',
    '/accessibility',
]);

export function isPublicPath(pathname: string): boolean {
    // Tolerate a trailing slash so /team/ is not treated as protected.
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    return PUBLIC_PATHS.has(path || '/');
}
