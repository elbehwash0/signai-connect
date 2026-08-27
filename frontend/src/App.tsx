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
 * Routes that cover the ambient background with their own full-viewport art —
 * the landing hero's video and the auth screens' clip. The aurora is hidden and
 * paused on these rather than unmounted; see `AuroraBackground`.
 */
const OPAQUE_ROUTES = new Set(['/', '/login', '/signup']);

function App() {
    const location = useLocation();
    const bare = BARE_ROUTES.has(location.pathname);
    const ambient = !OPAQUE_ROUTES.has(location.pathname);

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
                on the route container, `flex-1 min-h-0` on a full-height page —
                so nothing needs to know how tall the header is. */}
            <div className="relative flex min-h-screen flex-col bg-page text-ink">
                {/* ── Page backdrop ──────────────────────────────────────────
                    The site's ambient layer, mounted once for the session.

                    It is here, and not in the page, for two separate reasons.

                    Layout: it is `position: fixed` and the route container
                    animates `transform`, which makes that container a containing
                    block — so a fixed layer inside it is clipped to its box for
                    the length of every transition. The container starts below the
                    header, so the visible symptom was a flat band across the top
                    of every incoming page that filled in once the animation
                    ended.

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
                    <AuroraBackground paused={!ambient} />
                </div>

                {!bare && <SiteHeader transparent={location.pathname === '/'} />}

                <RouteTransition locationKey={location.pathname} className="relative z-10 flex flex-1 flex-col">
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
