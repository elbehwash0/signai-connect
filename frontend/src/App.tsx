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
import ScrollToTop from './components/ScrollToTop';
import SiteHeader from './components/ui/SiteHeader';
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

function App() {
    const location = useLocation();
    const bare = BARE_ROUTES.has(location.pathname);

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
                {!bare && <SiteHeader transparent={location.pathname === '/'} />}

                <div className="flex flex-1 flex-col">
                    {/* Inside the route container, so it runs when the incoming
                        page mounts rather than while the old one is leaving. */}
                    <ScrollToTop />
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
                </div>
            </div>
        </ToastProvider>
    );
}

export default App;
