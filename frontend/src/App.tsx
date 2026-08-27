import { Routes, Route, Navigate } from 'react-router-dom';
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
import { ToastProvider } from './components/ui/ToastStack';


function App() {
    return (
        <ToastProvider>
            <ScrollToTop />
            <Routes>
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
        </ToastProvider>
    );
}

export default App;
