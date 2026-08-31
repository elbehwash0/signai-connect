import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import AuthPage from './pages/AuthPage';
import AdminDashboard from './pages/AdminDashboard';
import LandingPage from './pages/LandingPage';
import UserDashboard from './pages/UserDashboard';
import TranslationDashboard from './pages/TranslationDashboard';
import TextToSignPage from './pages/TextToSignPage';
import DictionaryPage from './pages/DictionaryPage';
import LessonsPage from './pages/LessonsPage';
import LessonPlayPage from './pages/LessonPlayPage';
import CommunityPage from './pages/CommunityPage';
import ProfilePage from './pages/ProfilePage';
import ContactUsPage from './pages/ContactUsPage';
import TeamPage from './pages/TeamPage';
import PrivacyPolicyPage from './pages/PrivacyPolicyPage';
import CookiePolicyPage from './pages/CookiePolicyPage';
import TermsOfServicePage from './pages/TermsOfServicePage';
import AccessibilityPage from './pages/AccessibilityPage';
import ProtectedRoute from './components/ProtectedRoute';
import SiteHeader from './components/ui/SiteHeader';
import RouteTransition from './components/ui/RouteTransition';
import AuroraBackground from './components/ui/AuroraBackground';
import { ToastProvider } from './components/ui/ToastStack';

/**
 * Routes that own their whole viewport and their own minimal chrome.
 *
 * `AuthPage` puts a card over the hero clip with just the logo and the theme
 * toggle beside it — deliberately no nav, because the one thing that page asks
 * for is the form. Giving it the site header would add four links inviting the
 * user away from the task they are mid-way through.
 */
const BARE_ROUTES = new Set(['/login', '/signup']);

/**
 * The route container's classes, and the reason there are two of them.
 *
 * The header is `position: fixed`, so it takes no space, and the room for it is
 * reserved by the *page's own* top padding instead. That looks like a detour and
 * it is the fix for "the transition between the landing page and the sign in page
 * have a very very tiny buggy effect showing that empty page".
 *
 * The header used to be conditionally rendered here, in flow. React removed it in
 * the same commit that mounted the sign-in page, so the flow above the route
 * container lost 88px on the frame the transition started — while the landing
 * page the reader was still looking at was pinned by `RouteTransition` and
 * therefore did not move. `RouteTransition` corrected the pin for that (see the
 * note on `pin`), which kept the outgoing page still but left the 88px it no
 * longer covered showing the *incoming* page: a strip of flat `bg-page` across
 * the top of a dark hero video, for the whole 330ms of the exit. That strip is the
 * "empty page", and reversing the navigation showed the same strip at the bottom
 * plus the header snapping back at full opacity over a page that had not arrived.
 *
 * With the space owned by each container, nothing above them changes when the
 * route does: the padding belongs to the element that has it, the outgoing
 * container keeps its own, and the incoming one is laid out from the first frame
 * exactly where it will live. The header is then free to cross-fade with the page
 * it is chrome for, which is what `chromeless` does.
 */
const CONTAINER = 'relative z-10 flex flex-1 flex-col pt-[var(--header-h)]';
const CONTAINER_BARE = 'relative z-10 flex flex-1 flex-col';

/**
 * Routes that cover the ambient background with their own full-viewport art —
 * the landing hero's video and the auth screens' clip. The aurora is hidden and
 * paused on these rather than unmounted; see `AuroraBackground`.
 */
const OPAQUE_ROUTES = new Set(['/', '/login', '/signup']);

/**
 * The backdrop's fade, in ms. Must match the `duration-500` class below — the
 * class is what the browser reads and this is what the pause is timed against,
 * and if they disagree the aurora stops mid-fade.
 */
const BACKDROP_FADE = 500;

/**
 * `paused` for the aurora, held open across the fade.
 *
 * The flag itself is instant: `ambient` is derived from `location.pathname`, so
 * it flips on the frame the route changes. The layer it controls is not — it
 * fades over `BACKDROP_FADE`. Pausing on the flip therefore stopped the curtain
 * dead while it was still half visible, which is the other half of "the
 * background disappears": leaving a working screen for the landing page or the
 * sign-in card cut the aurora instead of fading it.
 *
 * So: unpause immediately (a layer about to fade *in* must already be moving, or
 * the first thing the reader sees is a still image that then starts), and pause
 * only once the fade out has finished and there is nothing left to see.
 */
function useAmbientPause(ambient: boolean): boolean {
    const [paused, setPaused] = useState(!ambient);
    useEffect(() => {
        if (ambient) {
            setPaused(false);
            return;
        }
        const id = window.setTimeout(() => setPaused(true), BACKDROP_FADE);
        return () => window.clearTimeout(id);
    }, [ambient]);
    return paused;
}

function App() {
    const location = useLocation();
    const bare = BARE_ROUTES.has(location.pathname);
    const ambient = !OPAQUE_ROUTES.has(location.pathname);
    const paused = useAmbientPause(ambient);

    return (
        <ToastProvider>
            {/* ── The app shell ──────────────────────────────────────────────
                One header for the whole app, outside the route container.

                It used to live inside `PageShell`, which every page renders, so
                it was destroyed and rebuilt on every navigation: that is what
                reset `layoutId` and made the nav indicator appear in place
                instead of travelling, and it is why the route container could
                not be animated without animating the header with it.

                Sizing is flex all the way down — `min-h-screen` here, `flex-1`
                on the route container, `flex-1 min-h-0` on a full-height page.
                The one height that is not derived is the header's, because the
                header is out of flow: the route container reserves it as top
                padding from the measured `--header-h`. */}
            <div className="relative flex min-h-screen flex-col bg-page text-ink">
                {/* ── Page backdrop ──────────────────────────────────────────
                    The site's ambient layer, mounted once for the session.

                    It is here, and not in the page, for two separate reasons.

                    Layout: it is `position: fixed` and the route container
                    animates `transform`, which makes that container a containing
                    block — so a fixed layer inside it is clipped to its box for
                    the length of every transition. The container used to start
                    below the header, so the visible symptom was a flat band across
                    the top of every incoming page that filled in once the
                    animation ended.

                    Cost: fifteen pages used to pass their own
                    `<AuroraBackground />` to `PageShell`, so navigating between
                    any two of them destroyed a WebGL context and compiled the
                    simplex-noise fragment shader again, synchronously, in the
                    frame the reader was waiting on — and then the new canvas sat
                    blank until `data-route-animating` cleared. That is what "the
                    motion background takes so much time to appear" was. Mounted
                    once, there is nothing to rebuild and nothing to wait for.

                    z-0 against the route container's z-10: a positioned element
                    paints above a static sibling's content regardless of the
                    depth of the z-index inside it, so the container has to be
                    lifted explicitly rather than relying on `<main>`.

                    Opacity, not conditional rendering — unmounting is the thing
                    this change exists to stop. The fade is compositor-only, and
                    a reader who asked for reduced motion gets the cut. */}
                <div
                    id="page-backdrop"
                    aria-hidden="true"
                    className={[
                        'pointer-events-none fixed inset-0 z-0',
                        'transition-opacity duration-500 motion-reduce:transition-none',
                        ambient ? 'opacity-100' : 'opacity-0',
                    ].join(' ')}
                >
                    <AuroraBackground paused={paused} />
                </div>

                {/* Always mounted, on every route. `chromeless` is the sign-in
                    screens asking for no nav, and it is answered with a fade
                    rather than an unmount — see `CONTAINER` above for what the
                    unmount cost. */}
                <SiteHeader chromeless={bare} transparent={location.pathname === '/'} />

                <RouteTransition locationKey={location.pathname} className={bare ? CONTAINER_BARE : CONTAINER}>
                    {/* `location` is passed explicitly, not read from context: the
                        outgoing page is still mounted while it animates out, and
                        without the prop it would re-render as the *new* route
                        half-way through leaving. */}
                    <Routes location={location}>
                        <Route path="/" element={<LandingPage />} />
                        <Route path="/login" element={<AuthPage />} />
                        <Route path="/signup" element={<AuthPage />} />

                        <Route path="/contact" element={<ContactUsPage />} />
                        <Route path="/team" element={<TeamPage />} />
                        <Route path="/privacy" element={<Navigate to="/privacy-policy" replace />} />
                        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
                        <Route path="/cookies" element={<Navigate to="/cookie-policy" replace />} />
                        <Route path="/cookie-policy" element={<CookiePolicyPage />} />
                        <Route path="/terms" element={<Navigate to="/terms-of-service" replace />} />
                        <Route path="/terms-of-service" element={<TermsOfServicePage />} />
                        <Route path="/accessibility" element={<AccessibilityPage />} />

                        <Route
                            path="/dashboard"
                            element={
                                <ProtectedRoute>
                                    <UserDashboard />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/translation"
                            element={
                                <ProtectedRoute>
                                    <TranslationDashboard />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/text-to-sign"
                            element={
                                <ProtectedRoute>
                                    <TextToSignPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/dictionary"
                            element={
                                <ProtectedRoute>
                                    <DictionaryPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/lessons"
                            element={
                                <ProtectedRoute>
                                    <LessonsPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/lesson-play"
                            element={
                                <ProtectedRoute>
                                    <LessonPlayPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/community"
                            element={
                                <ProtectedRoute>
                                    <CommunityPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/profile/:userId"
                            element={
                                <ProtectedRoute>
                                    <ProfilePage />
                                </ProtectedRoute>
                            }
                        />

                        <Route
                            path="/admin-dashboard"
                            element={
                                <ProtectedRoute adminOnly>
                                    <AdminDashboard />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/user-management"
                            element={
                                <ProtectedRoute adminOnly>
                                    <Navigate to="/admin-dashboard?tab=user-management" replace />
                                </ProtectedRoute>
                            }
                        />
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                </RouteTransition>
            </div>
        </ToastProvider>
    );
}

export default App;
