import { Component, type ErrorInfo, type ReactNode } from 'react';
import Button, { ButtonLink } from './Button';
import { Error as ErrorIcon } from './icons';

/**
 * The last thing between a thrown error and a white screen.
 *
 * React unmounts the entire tree when a render or an effect throws and nothing
 * catches it, so one bad line anywhere under `<Routes>` used to empty the
 * document — no header, no message, nothing to click. That is what "it shows an
 * empty page" was: `AuthPage` mounted, `useGoogleLogin` initialised Google's
 * client with a blank id (a clone has no `frontend/.env`), Google threw
 * "Missing required parameter client_id." from inside the effect, and the site
 * went blank on `/login` and `/signup` while every other route still worked.
 *
 * That specific throw is fixed at its source in `AuthPage` — the hook is not
 * mounted at all without a client id — and this exists so the *next* one costs a
 * legible page instead of a blank one.
 *
 * Mounted inside `RouteTransition`, whose container is keyed on the pathname, so
 * a navigation remounts this boundary and clears the error without needing a
 * reset prop: the failed page is left behind with the container it was in.
 */
interface State {
    error: Error | null;
}

export default class RouteErrorBoundary extends Component<{ children: ReactNode }, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        // Kept: the component stack is the only part of this that says *which*
        // page failed, and it is gone from the DOM by the time anyone looks.
        console.error('[route] unhandled error', error, info.componentStack);
    }

    render() {
        const { error } = this.state;
        if (!error) return this.props.children;

        return (
            <div data-reveal-root="" className="flex flex-1 items-center justify-center px-6 py-16">
                <main id="main" tabIndex={-1} className="w-full max-w-lg outline-none">
                    <div className="rounded-3xl border border-line/60 bg-card shadow-panel p-6 sm:p-8">
                        <div className="flex items-start gap-2.5 text-danger">
                            <ErrorIcon size={19} aria-hidden="true" className="mt-0.5 shrink-0" />
                            <h1 className="text-hero font-semibold tracking-tight">
                                This page could not be displayed
                            </h1>
                        </div>
                        <p className="mt-3 text-body-sm text-ink-2">
                            Something in the page failed while it was loading. The rest of the
                            site is unaffected — go back to the home page, or reload to try this
                            one again.
                        </p>
                        {/* The message, verbatim. It is the difference between "the
                            site is broken" and a setting someone can go and fill in
                            — the blank-client-id failure reads as exactly what it
                            is, for instance. */}
                        <p
                            role="alert"
                            className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 font-mono text-micro text-ink-2 break-words"
                        >
                            {error.message || String(error)}
                        </p>
                        <div className="mt-6 flex flex-wrap gap-3">
                            <Button variant="sweep" onClick={() => window.location.reload()}>
                                Reload this page
                            </Button>
                            <ButtonLink to="/" variant="subtle">
                                Back to home
                            </ButtonLink>
                        </div>
                    </div>
                </main>
            </div>
        );
    }
}
