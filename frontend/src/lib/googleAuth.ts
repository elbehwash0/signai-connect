/**
 * Whether Google sign-in is configured on this copy of the site.
 *
 * `VITE_GOOGLE_CLIENT_ID` lives in `frontend/.env`, which is gitignored — so a
 * fresh clone and every Codespace start with no client id at all, and the site
 * has to work without one. It does: the email form on `/signup` needs no
 * configuration.
 *
 * What it must not do is initialise Google's client with a blank id. That is a
 * throw (`Missing required parameter client_id.`) from inside the effect
 * `useGoogleLogin` runs on mount, and an error thrown from an effect with
 * nothing to catch it unmounts the whole React tree — which is why /login and
 * /signup were a white page on any copy without an `.env` while every other
 * route rendered fine.
 *
 * So this flag gates two things: whether the provider loads Google's script at
 * all (`main.tsx`), and whether the component holding the hook is mounted
 * (`pages/AuthPage.tsx`). Both read the same value, so they cannot disagree —
 * `useGoogleLogin` outside a `GoogleOAuthProvider` is its own error.
 */
export const GOOGLE_CLIENT_ID = (
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? ''
).trim();

/** True when there is a client id worth handing to Google. */
export const GOOGLE_READY =
    GOOGLE_CLIENT_ID !== '' && !GOOGLE_CLIENT_ID.includes('YOUR_GOOGLE_CLIENT_ID_HERE');

/** Shown when someone presses the Google button on a copy that has no client id. */
export const GOOGLE_NOT_CONFIGURED =
    'Google sign-in is not set up on this copy of the site. Copy "frontend/.env.example" ' +
    'to "frontend/.env", put your Google OAuth client id in VITE_GOOGLE_CLIENT_ID and ' +
    'restart the dev server — or create an account with the email form below, which needs no setup.';
