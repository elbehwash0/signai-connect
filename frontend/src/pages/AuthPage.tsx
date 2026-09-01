import { useState, useEffect, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useGoogleLogin } from '@react-oauth/google';
import api from '../api';
import HeroVideo from '../components/ui/HeroVideo';
import Logo from '../components/ui/Logo';
import ThemeToggle from '../components/ui/ThemeToggle';
import Button from '../components/ui/Button';
import Field from '../components/ui/Field';
import { Error as ErrorIcon, ProgressActivity } from '../components/ui/icons';
import { GOOGLE_NOT_CONFIGURED, GOOGLE_READY } from '../lib/googleAuth';
import { writeSession } from '../lib/session';

type AuthMode = 'signup' | 'login';

export default function AuthPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();

    const [authMode, setAuthMode] = useState<AuthMode>(() => {
        const mode = searchParams.get('mode');
        if (mode === 'login') return 'login';
        if (mode === 'signup') return 'signup';
        return window.location.pathname === '/signup' ? 'signup' : 'login';
    });
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [googleLoading, setGoogleLoading] = useState(false);

    const isSignup = authMode === 'signup';

    // Sync auth mode with URL query parameter or path
    useEffect(() => {
        const mode = searchParams.get('mode');
        if (mode === 'login') setAuthMode('login');
        else if (mode === 'signup') setAuthMode('signup');
        else if (window.location.pathname === '/signup') setAuthMode('signup');
        else if (window.location.pathname === '/login') setAuthMode('login');
    }, [searchParams]);

    const storeUserData = (data: any) => {
        /* One writeSession rather than six setItem calls, so the header re-reads
           the session once, at the end, instead of not at all. */
        writeSession({
            user_id: String(data.id),
            access_token: data.access,
            refresh_token: data.refresh,
            user_role: data.role,
            user_name: data.full_name || `${data.first_name} ${data.last_name}`.trim(),
            profile_picture: data.profile_picture || '',
        });

        // Update login streak on every login
        const userId = data.id;
        const todayStr = new Date().toDateString();
        const lastLoginKey = `signai_last_login_user_${userId}`;
        const streakKey = `signai_streak_count_user_${userId}`;

        const lastLogin = localStorage.getItem(lastLoginKey);
        const storedStreak = localStorage.getItem(streakKey);
        let currentStreak = storedStreak ? parseInt(storedStreak) : 0;

        if (lastLogin) {
            const lastDate = new Date(lastLogin);
            const todayDate = new Date(todayStr);
            const diffTime = todayDate.getTime() - lastDate.getTime();
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays === 0) {
                // Same day — keep streak unchanged
            } else if (diffDays === 1) {
                currentStreak += 1; // Consecutive day
            } else {
                currentStreak = 1; // Missed days — reset
            }
        } else {
            currentStreak = 1; // First ever login
        }

        localStorage.setItem(streakKey, currentStreak.toString());
        localStorage.setItem(lastLoginKey, todayStr);

        // Tell any mounted useAuth() consumer that the session changed. A
        // `storage` event does not fire in the tab that wrote the keys.
        window.dispatchEvent(new CustomEvent('signai:sessionchange'));
    };

    // ── Real Google OAuth handler ──────────────────────────────────────────
    // The hook that talks to Google is in `GoogleSignIn`, mounted only when a
    // client id exists. This is the half that does not depend on one.
    const handleGoogleToken = async (accessToken: string) => {
        setGoogleLoading(true);
        setError('');
        try {
            const res = await api.post('/google-auth/', {
                access_token: accessToken,
            });
            storeUserData(res.data);
            navigate('/dashboard', { replace: true });
        } catch (err: any) {
            const msg =
                err.response?.data?.error ||
                err.response?.data?.detail ||
                'Google sign-in failed. Please try again.';
            setError(msg);
        } finally {
            setGoogleLoading(false);
        }
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setLoading(true);

        try {
            if (authMode === 'signup') {
                const selectedRole = 'STUDENT';
                const formData = new FormData();
                formData.append('first_name', firstName);
                formData.append('last_name', lastName);
                formData.append('email', email);
                formData.append('password', password);
                formData.append('role', selectedRole);

                const res = await api.post('/register/', formData, {
                    headers: { 'Content-Type': 'multipart/form-data' },
                });
                storeUserData(res.data);
                navigate('/dashboard', { replace: true });
            } else {
                const res = await api.post('/login/', { email, password });
                storeUserData(res.data);
                navigate('/dashboard', { replace: true });
            }
        } catch (err: any) {
            const msg =
                err.response?.data?.detail ||
                err.response?.data?.password?.[0] ||
                err.response?.data?.email?.[0] ||
                err.response?.data?.error ||
                'Something went wrong. Please try again.';
            setError(msg);
        } finally {
            setLoading(false);
        }
    };

    const switchTo = (mode: AuthMode) => {
        setError('');
        setAuthMode(mode);
        navigate(mode === 'signup' ? '/signup' : '/login');
    };

    return (
        /* Same full-bleed clip as the landing page, so arriving here does not feel
           like a different site. It replaces two earlier attempts that both failed
           for the same reason — a hard vertical seam down the middle in one, a
           framed panel next to a framed form in the other. A single backdrop with
           the form floating on it has no seam to match and no frame to line up,
           and nothing is drawn over the clip, so the hand never fades out.

           The form is pinned to the left edge rather than centred in a max-width
           container: the hand sits at a fixed *fraction* of the frame, so its left
           edge moves right as the viewport widens, while a centred container moves
           right faster and eventually walks the card into it. Left-aligned copy is
           also what the design does, for the same reason. */
        /* `data-reveal-root`, like every other page — and its absence here is most
           of what "the transtion between the landing page and the sign in page …
           showing that empty page" was.

           Without it the reveal walk stopped on this element: it paints (`bg-page`)
           and it contains a `<video>`, so it was classified as one un-blurred stage
           and animated as a single slab from `opacity: 0`. The page's own background
           is *inside* that slab, so for the first third of a second there was
           nothing on screen but the shell's flat `bg-page` — and the aurora is
           hidden on this route, so there was nothing behind it either. Marked as the
           root, this element is descended through instead of animated: the backdrop
           and the clip are solid from the first frame, and the header row and the
           card resolve out of a blur over the top of them, which is the effect every
           other page gets. */
        <div
            data-reveal-root=""
            className="relative min-h-screen bg-page text-ink flex flex-col overflow-hidden"
        >
            {/* Decorative, and only above xl. Narrower than that the clip is a band
                at the top (see the `band:` screen) and the form would sit on it. */}
            <HeroVideo className="hidden xl:block" />

            <div className="relative z-10 flex items-center justify-between px-4 sm:px-8 pt-4 sm:pt-6">
                <Link
                    to="/"
                    className="group inline-flex items-center gap-2.5 text-ink hover:text-accent transition-colors duration-200"
                >
                    <span className="flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-surface border border-line shadow-sm group-hover:-translate-y-0.5 transition-transform duration-200 motion-reduce:transform-none">
                        <Logo size={18} />
                    </span>
                    <span className="text-nav-lg font-semibold tracking-tight">SignAI</span>
                </Link>
                <ThemeToggle />
            </div>

            {/* Padding stops at md rather than following the hero's lg:px-28: the
                card is wider than the hero's copy column, and at 1280 the hand's
                left edge is at x 484. */}
            <div className="relative z-10 flex-1 flex items-center px-6 sm:px-12 md:px-20 py-6 sm:py-10">
                <main
                    id="main"
                    /* See the note in PageShell: the skip link needs a focusable
                       target, and `outline-none` keeps a plain click on the copy
                       from ringing the whole column. */
                    tabIndex={-1}
                    className="w-full flex flex-col items-center xl:items-start gap-5 outline-none"
                >
                    {/* The card arrives as one block from `lib/routeReveal`, which
                        walks this page as it walks every other. The stagger that used
                        to run here wrote an inline `opacity` onto the heading, the
                        blurb, the buttons and the form — the exact thing that makes
                        the walk skip an element — so the auth card animated itself in
                        and then sat still through the route transition. */}
                    <div className="w-full max-w-md xl:max-w-sm rounded-3xl border border-line/60 bg-card shadow-panel p-6 sm:p-8">
                        <h1 className="text-hero sm:text-hero-lg font-semibold tracking-tight text-ink">
                            {isSignup ? 'Create your account' : 'Welcome back'}
                        </h1>
                        <p className="mt-2 mb-7 text-body-sm text-ink-2">
                            {isSignup
                                ? 'An account keeps your translation history and lesson progress between visits.'
                                : 'Sign in to reach the translator, the dictionary and your lessons.'}
                        </p>

                        {/* A form-level failure belongs at the top of the form, next
                            to the button that produced it — and announced, since
                            nothing else about the page changes. */}
                        {error && (
                            <div
                                role="alert"
                                className="flex items-start gap-2.5 mb-5 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-body-sm text-danger"
                            >
                                <ErrorIcon size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
                                <span>{error}</span>
                            </div>
                        )}

                        <div>
                            {GOOGLE_READY ? (
                                <GoogleSignIn
                                    loading={googleLoading}
                                    label={isSignup ? 'Sign up with Google' : 'Log in with Google'}
                                    onToken={handleGoogleToken}
                                    setError={setError}
                                />
                            ) : (
                                <GoogleButton
                                    loading={false}
                                    onClick={() => setError(GOOGLE_NOT_CONFIGURED)}
                                    label={isSignup ? 'Sign up with Google' : 'Log in with Google'}
                                />
                            )}
                        </div>

                        <div className="flex items-center gap-4 my-6">
                            <span className="h-px flex-1 bg-line" />
                            <span className="text-micro font-semibold uppercase tracking-wider text-ink-3">
                                or with email
                            </span>
                            <span className="h-px flex-1 bg-line" />
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-4">
                            {isSignup && (
                                <div className="flex flex-col sm:flex-row gap-4">
                                    <Field
                                        label="First name"
                                        className="flex-1"
                                        autoComplete="given-name"
                                        placeholder="Jane"
                                        required
                                        value={firstName}
                                        onChange={(e) => setFirstName(e.target.value)}
                                    />
                                    <Field
                                        label="Last name"
                                        className="flex-1"
                                        autoComplete="family-name"
                                        placeholder="Doe"
                                        required
                                        value={lastName}
                                        onChange={(e) => setLastName(e.target.value)}
                                    />
                                </div>
                            )}

                            <Field
                                label="Email address"
                                type="email"
                                autoComplete="email"
                                placeholder="name@example.com"
                                required
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                            />

                            <Field
                                label="Password"
                                type="password"
                                autoComplete={isSignup ? 'new-password' : 'current-password'}
                                placeholder={isSignup ? 'Create a password' : 'Enter your password'}
                                required
                                minLength={isSignup ? 8 : undefined}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                /* The exact rules the server enforces, stated before
                                   submitting rather than as a rejection afterwards. */
                                hint={
                                    isSignup
                                        ? 'At least 8 characters, with an uppercase letter, a lowercase letter, a digit and a symbol.'
                                        : undefined
                                }
                            />

                            {/* Swept only at rest. Once the request is in flight the
                                control is a plain filled button with a spinner: a
                                fill that floods on hover while the server is
                                deciding would be motion promising something that
                                has not happened. The variant switch is also the
                                honest signal that the press landed — the hairline
                                pill becomes solid accent. `solid` is the filled
                                variant by name now; it used to be called
                                `primary`, which is the swept one. */}
                            <Button
                                type="submit"
                                variant={loading ? 'solid' : 'sweep'}
                                disabled={loading}
                                className="w-full mt-2"
                            >
                                {loading && (
                                    <ProgressActivity size={17} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                                )}
                                {loading
                                    ? isSignup ? 'Creating account…' : 'Signing in…'
                                    : isSignup ? 'Create account' : 'Sign in'}
                            </Button>
                        </form>

                        <p className="mt-7 text-body-sm text-ink-2">
                            {isSignup ? 'Already have an account? ' : "Don't have an account? "}
                            <button
                                type="button"
                                onClick={() => switchTo(isSignup ? 'login' : 'signup')}
                                className="font-semibold text-accent hover:text-accent-hover transition-colors duration-200 cursor-pointer"
                            >
                                {isSignup ? 'Sign in' : 'Create one'}
                            </button>
                        </p>
                    </div>

                    {/* Under the card rather than over the clip, so its contrast is
                        a known quantity instead of whatever frame is playing. */}
                    <p className="hidden xl:block w-full max-w-sm text-body-sm text-ink-3">
                        Type a sentence and watch a skeleton sign it, word by word — or sign to the
                        camera and read the words back.
                    </p>
                </main>
            </div>

            <p className="relative z-10 px-6 sm:px-12 md:px-20 pb-5 text-micro text-ink-3">
                By continuing you agree to our{' '}
                <Link to="/terms-of-service" className="text-accent hover:text-accent-hover transition-colors duration-200">
                    terms
                </Link>{' '}
                and{' '}
                <Link to="/privacy-policy" className="text-accent hover:text-accent-hover transition-colors duration-200">
                    privacy policy
                </Link>
                .
            </p>
        </div>
    );
}

/**
 * The Google button, plus the hook that requires a real client id.
 *
 * A separate component for one reason: a hook cannot be called conditionally,
 * and `useGoogleLogin` must not run at all without a client id (see
 * `lib/googleAuth`). As a child it is simply never mounted in that case, so
 * there is no effect to throw.
 */
function GoogleSignIn({
    loading,
    label,
    onToken,
    setError,
}: {
    loading: boolean;
    label: string;
    onToken: (accessToken: string) => void;
    setError: (message: string) => void;
}) {
    const login = useGoogleLogin({
        onSuccess: (tokenResponse) => onToken(tokenResponse.access_token),
        onError: () => setError('Google sign-in was cancelled or failed. Please try again.'),
    });

    return (
        <GoogleButton
            loading={loading}
            label={label}
            /* Wrapped rather than passed straight through: `login` takes an
               override config, and handing it a click event would send the event
               to Google as one. */
            onClick={() => {
                setError('');
                login();
            }}
        />
    );
}

/**
 * Google sign-in, drawn to match the rest of the form.
 *
 * Google's own brand mark stays exactly as supplied — it is the one thing on this
 * page that must not be restyled, or the button stops reading as "Google".
 */
function GoogleButton({
    loading,
    onClick,
    label,
}: {
    loading: boolean;
    onClick: () => void;
    label: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={loading}
                    className="flex items-center justify-center gap-3 w-full min-h-11 py-2.5 rounded-full bg-card border border-line text-body-sm font-medium text-ink hover:bg-surface hover:border-line-strong transition-[background-color,border-color,box-shadow,opacity] duration-200 ease-soft motion-reduce:transition-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
        >
            {loading ? (
                <>
                    <ProgressActivity size={17} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                    Connecting to Google…
                </>
            ) : (
                <>
                    <svg height="18" width="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05" />
                        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.66l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                    </svg>
                    {label}
                </>
            )}
        </button>
    );
}
