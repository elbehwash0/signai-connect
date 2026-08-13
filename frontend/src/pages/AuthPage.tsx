import { useState, useEffect, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useGoogleLogin } from '@react-oauth/google';
import api from '../api';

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

    // Sync auth mode with URL query parameter or path
    useEffect(() => {
        const mode = searchParams.get('mode');
        if (mode === 'login') setAuthMode('login');
        else if (mode === 'signup') setAuthMode('signup');
        else if (window.location.pathname === '/signup') setAuthMode('signup');
        else if (window.location.pathname === '/login') setAuthMode('login');
    }, [searchParams]);

    const storeUserData = (data: any) => {
        localStorage.setItem('user_id', data.id);
        localStorage.setItem('access_token', data.access);
        localStorage.setItem('refresh_token', data.refresh);
        localStorage.setItem('user_role', data.role);
        localStorage.setItem('user_name', data.full_name || `${data.first_name} ${data.last_name}`.trim());
        localStorage.setItem('profile_picture', data.profile_picture || '');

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
    };

    // ── Real Google OAuth handler ──────────────────────────────────────────
    const googleLogin = useGoogleLogin({
        onSuccess: async (tokenResponse) => {
            setGoogleLoading(true);
            setError('');
            try {
                const res = await api.post('/google-auth/', {
                    access_token: tokenResponse.access_token,
                });
                storeUserData(res.data);
                if (res.data.is_admin) {
                    navigate('/admin-dashboard');
                } else {
                    navigate('/dashboard');
                }
            } catch (err: any) {
                const msg =
                    err.response?.data?.error ||
                    err.response?.data?.detail ||
                    'Google sign-in failed. Please try again.';
                setError(msg);
            } finally {
                setGoogleLoading(false);
            }
        },
        onError: () => {
            setError('Google sign-in was cancelled or failed. Please try again.');
            setGoogleLoading(false);
        }
    });


    const triggerGoogleLogin = () => {
        const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
        if (!clientId || clientId.trim() === '' || clientId.includes('YOUR_GOOGLE_CLIENT_ID_HERE')) {
            setError('Google Client ID is not configured. Please open "frontend/.env" and replace "YOUR_GOOGLE_CLIENT_ID_HERE" with your actual Google OAuth Client ID, then restart the frontend dev server.');
            return;
        }
        googleLogin();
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
                if (res.data.role === 'ADMIN') {
                    navigate('/admin-dashboard');
                } else {
                    navigate('/dashboard');
                }
            } else {
                const res = await api.post('/login/', { email, password });
                storeUserData(res.data);
                if (res.data.is_admin) {
                    navigate('/admin-dashboard');
                } else {
                    navigate('/dashboard');
                }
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

    if (authMode === 'login') {
        return (
            <div className="bg-background text-on-background min-h-screen flex flex-col font-body-base">
                <style>{`
                    .glass-panel {
                        background: rgba(28, 36, 51, 0.4);
                        backdrop-filter: blur(12px);
                        -webkit-backdrop-filter: blur(12px);
                        border: 1px solid rgba(140, 144, 160, 0.1);
                    }
                `}</style>

                {/* Main Content Area */}
                <main className="flex-grow flex items-center justify-center p-gutter">
                    <div className="max-w-[1024px] w-full flex flex-col md:flex-row rounded-xl overflow-hidden shadow-2xl glass-panel relative z-10">
                        {/* Left Side: Form */}
                        <div className="w-full md:w-1/2 p-8 md:p-12 flex flex-col justify-center">
                            <div className="mb-8">
                                <h1 className="font-display-hero text-display-hero text-on-background mb-2">Welcome back</h1>
                                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Log in to your account to continue.</p>
                            </div>

                            {/* Custom Styled Real Google Sign-In button */}
                            <button
                                onClick={triggerGoogleLogin}
                                disabled={googleLoading}
                                className="flex items-center justify-center gap-3 w-full h-12 bg-white dark:bg-[#1c1f27] border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors shadow-sm mb-6 disabled:opacity-60"
                                type="button"
                            >
                                {googleLoading ? (
                                    <>
                                        <svg className="animate-spin h-5 w-5 text-[#2b6cee]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                                        </svg>
                                        <span className="text-slate-700 dark:text-slate-200 font-medium">Connecting Google...</span>
                                    </>
                                ) : (
                                    <>
                                        <svg height="20" viewBox="0 0 24 24" width="20" xmlns="http://www.w3.org/2000/svg">
                                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"></path>
                                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"></path>
                                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"></path>
                                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.66l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"></path>
                                        </svg>
                                        <span className="text-slate-700 dark:text-slate-200 font-medium">Log in with Google</span>
                                    </>
                                )}
                            </button>

                            <div className="flex items-center gap-4 mb-6">
                                <div className="h-px bg-outline-variant flex-grow"></div>
                                <span className="font-caption-xs text-caption-xs text-[#F0F0F8]-variant">OR CONTINUE WITH EMAIL</span>
                                <div className="h-px bg-outline-variant flex-grow"></div>
                            </div>

                            {error && (
                                <div className="bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-lg text-sm mb-4">
                                    {error}
                                </div>
                            )}

                            <form onSubmit={handleSubmit} className="space-y-4">
                                <div>
                                    <label className="block font-label-bold text-label-bold text-[#F0F0F8] mb-1" htmlFor="login-email">Email address</label>
                                    <input
                                        className="w-full bg-surface-container border border-outline-variant rounded-lg px-4 py-3 text-[#F0F0F8] placeholder:text-[#F0F0F8]-variant focus:border-primary-container focus:ring-1 focus:ring-primary-container focus:outline-none transition-shadow"
                                        id="login-email"
                                        name="email"
                                        placeholder="name@example.com"
                                        required
                                        type="email"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                    />
                                </div>
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block font-label-bold text-label-bold text-[#F0F0F8]" htmlFor="login-password">Password</label>
                                        <a className="font-caption-xs text-caption-xs text-primary-container hover:text-primary-fixed transition-colors" href="#">Forgot password?</a>
                                    </div>
                                    <input
                                        className="w-full bg-surface-container border border-outline-variant rounded-lg px-4 py-3 text-[#F0F0F8] placeholder:text-[#F0F0F8]-variant focus:border-primary-container focus:ring-1 focus:ring-primary-container focus:outline-none transition-shadow"
                                        id="login-password"
                                        name="password"
                                        placeholder="Enter your password"
                                        required
                                        type="password"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                    />
                                </div>
                                <button
                                    disabled={loading}
                                    className="w-full bg-primary-container hover:bg-inverse-primary text-on-primary-container font-label-bold text-label-bold rounded-lg px-4 py-3 mt-6 transition-all shadow-[0_0_15px_rgba(43,108,238,0.3)] hover:shadow-[0_0_20px_rgba(43,108,238,0.5)] disabled:opacity-60"
                                    type="submit"
                                >
                                    {loading ? 'Logging in...' : 'Log In'}
                                </button>
                            </form>

                            <p className="mt-8 text-center font-body-base text-body-base text-[#F0F0F8]-variant">
                                Don't have an account?{' '}
                                <a
                                    onClick={(e) => {
                                        e.preventDefault();
                                        setAuthMode('signup');
                                        navigate('/signup');
                                    }}
                                    className="text-primary-container font-label-bold hover:text-primary-fixed transition-colors cursor-pointer"
                                    href="/signup"
                                >
                                    Sign Up
                                </a>
                            </p>
                        </div>

                        {/* Right Side: Hero Image Area */}
                        <div className="hidden md:block w-1/2 relative overflow-hidden bg-surface-container">
                            <div className="absolute inset-0 bg-gradient-to-br from-surface-container via-surface-container-high to-surface-container-highest"></div>
                            <div className="absolute top-[-20%] right-[-10%] w-[120%] h-[120%] bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-primary-container/20 via-transparent to-transparent opacity-60"></div>
                            <div className="absolute bottom-[-10%] left-[-20%] w-[100%] h-[100%] bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-secondary-container/10 via-transparent to-transparent opacity-40"></div>
                            
                            <div className="absolute inset-0 flex items-center justify-center p-12">
                                <div className="w-full h-full border border-outline-variant/30 rounded-2xl relative glass-panel overflow-hidden">
                                    <div className="absolute top-8 left-8 text-[#F0F0F8]-variant/50 font-display-hero text-6xl opacity-20 transform -rotate-12">ع</div>
                                    <div className="absolute bottom-16 right-12 text-primary-container/30 font-display-hero text-8xl opacity-30 transform rotate-6">م</div>
                                    <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-32 h-32 border-4 border-primary-container/40 rounded-full"></div>
                                    <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-48 h-48 border border-secondary-container/20 rounded-full animate-[spin_10s_linear_infinite]"></div>
                                    <div className="absolute bottom-8 left-8 right-8">
                                        <h3 className="font-headline-section text-headline-section text-[#F0F0F8] mb-2">High-Performance Linguistic Mastery</h3>
                                        <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Accelerating your journey in Arabic sign language comprehension.</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </main>
            </div>
        );
    }

    // ── Signup page ───────────────────────────────────────────────────────
    return (
        <div className="bg-background-light dark:bg-background-dark font-display text-slate-900 dark:text-slate-100 min-h-screen flex flex-col overflow-x-hidden">
            {/* Header / Navbar */}
            <header className="flex items-center justify-between border-b border-solid border-slate-200 dark:border-white/[0.06] bg-white/80 dark:bg-[#111318]/90 backdrop-blur-sm px-6 py-4 sticky top-0 z-50">
                <div className="flex items-center gap-4 text-primary">
                    <h2 onClick={() => navigate('/')} className="text-slate-900 dark:text-white text-xl font-bold leading-tight tracking-tight cursor-pointer">Arabic SignAI</h2>
                </div>
                <div className="flex items-center gap-8">
                    <div className="flex gap-3">
                        <button
                            onClick={() => {
                                setAuthMode('login');
                                navigate('/login');
                            }}
                            className="flex cursor-pointer items-center justify-center overflow-hidden rounded-lg h-10 px-6 bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.04] text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 text-sm font-bold leading-normal transition-all"
                        >
                            <span className="truncate">Log In</span>
                        </button>
                    </div>
                </div>
            </header>

            {/* Main Content Area */}
            <main className="flex-grow flex items-center justify-center p-4 md:p-10">
                <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
                    {/* Left Column: Form Section */}
                    <div className="flex flex-col gap-6">
                        {/* Headings */}
                        <div className="flex flex-col gap-2">
                            <h1 className="text-slate-900 dark:text-white text-3xl md:text-5xl font-black leading-tight tracking-tight">
                                Create your account
                            </h1>
                            <p className="text-slate-500 dark:text-[#8888A0] text-lg font-normal leading-relaxed">
                                Join our inclusive community to learn, interpret, and connect through sign language AI.
                            </p>
                        </div>

                        {error && (
                            <div className="bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-lg text-sm max-w-[480px]">
                                {error}
                            </div>
                        )}

                        {/* Registration Form */}
                        <form onSubmit={handleSubmit} className="flex flex-col gap-5 w-full max-w-[480px]">
                            {/* Name Fields */}
                            <div className="flex flex-col md:flex-row gap-4">
                                <label className="flex flex-col flex-1 gap-2">
                                    <span className="text-slate-900 dark:text-slate-200 text-sm font-medium">First Name</span>
                                    <input
                                        className="form-input w-full rounded-lg border-slate-300 dark:border-slate-700 bg-white dark:bg-[#1c1f27] text-slate-900 dark:text-white h-12 px-4 focus:ring-2 focus:ring-primary focus:border-primary placeholder-slate-400 dark:placeholder-slate-600 transition-shadow"
                                        placeholder="Jane"
                                        type="text"
                                        required
                                        value={firstName}
                                        onChange={(e) => setFirstName(e.target.value)}
                                    />
                                </label>
                                <label className="flex flex-col flex-1 gap-2">
                                    <span className="text-slate-900 dark:text-slate-200 text-sm font-medium">Last Name</span>
                                    <input
                                        className="form-input w-full rounded-lg border-slate-300 dark:border-slate-700 bg-white dark:bg-[#1c1f27] text-slate-900 dark:text-white h-12 px-4 focus:ring-2 focus:ring-primary focus:border-primary placeholder-slate-400 dark:placeholder-slate-600 transition-shadow"
                                        placeholder="Doe"
                                        type="text"
                                        required
                                        value={lastName}
                                        onChange={(e) => setLastName(e.target.value)}
                                    />
                                </label>
                            </div>

                            {/* Email Field */}
                            <label className="flex flex-col gap-2">
                                <span className="text-slate-900 dark:text-slate-200 text-sm font-medium">Email Address</span>
                                <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8888A0] material-symbols-outlined text-[20px]">mail</span>
                                    <input
                                        className="form-input w-full rounded-lg border-slate-300 dark:border-slate-700 bg-white dark:bg-[#1c1f27] text-slate-900 dark:text-white h-12 pl-11 pr-4 focus:ring-2 focus:ring-primary focus:border-primary placeholder-slate-400 dark:placeholder-slate-600 transition-shadow"
                                        placeholder="jane.doe@example.com"
                                        type="email"
                                        required
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                    />
                                </div>
                            </label>

                            {/* Password Field */}
                            <label className="flex flex-col gap-2">
                                <span className="text-slate-900 dark:text-slate-200 text-sm font-medium">Password</span>
                                <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8888A0] material-symbols-outlined text-[20px]">lock</span>
                                    <input
                                        className="form-input w-full rounded-lg border-slate-300 dark:border-slate-700 bg-white dark:bg-[#1c1f27] text-slate-900 dark:text-white h-12 pl-11 pr-4 focus:ring-2 focus:ring-primary focus:border-primary placeholder-slate-400 dark:placeholder-slate-600 transition-shadow"
                                        placeholder="Create a secure password"
                                        type="password"
                                        required
                                        minLength={8}
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                    />
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-500 mt-1">Must be at least 8 characters, containing uppercase, lowercase, digit, and special char.</p>
                            </label>

                            {/* Submit Button */}
                            <button
                                disabled={loading}
                                className="mt-4 w-full h-12 bg-primary hover:bg-primary/90 text-white font-bold rounded-lg transition-colors shadow-lg shadow-primary/25 flex items-center justify-center gap-2 group disabled:opacity-60"
                                type="submit"
                            >
                                <span>{loading ? 'Creating Account...' : 'Create Account'}</span>
                                <span className="material-symbols-outlined text-[20px] group-hover:translate-x-1 transition-transform">arrow_forward</span>
                            </button>

                            <div className="flex items-center gap-4 text-[#8888A0] text-xs uppercase font-bold my-2">
                                <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800"></div>
                                <span>or</span>
                                <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800"></div>
                            </div>

                            {/* Custom Styled Real Google Sign-Up button */}
                            <button
                                onClick={triggerGoogleLogin}
                                disabled={googleLoading}
                                className="flex items-center justify-center gap-3 w-full h-12 bg-white dark:bg-[#1c1f27] border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors shadow-sm mb-4 disabled:opacity-60"
                                type="button"
                            >
                                {googleLoading ? (
                                    <>
                                        <svg className="animate-spin h-5 w-5 text-[#2b6cee]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                                        </svg>
                                        <span className="text-slate-700 dark:text-slate-200 font-medium">Connecting Google...</span>
                                    </>
                                ) : (
                                    <>
                                        <svg height="20" viewBox="0 0 24 24" width="20" xmlns="http://www.w3.org/2000/svg">
                                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"></path>
                                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"></path>
                                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"></path>
                                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.66l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"></path>
                                        </svg>
                                        <span className="text-slate-700 dark:text-slate-200 font-medium">Sign up with Google</span>
                                    </>
                                )}
                            </button>

                            {/* Footer Links */}
                            <p className="text-center text-slate-500 dark:text-[#8888A0] text-sm mt-2">
                                Already have an account?{' '}
                                <a
                                    onClick={(e) => {
                                        e.preventDefault();
                                        setAuthMode('login');
                                        navigate('/login');
                                    }}
                                    className="text-primary hover:text-primary/80 font-semibold underline decoration-2 underline-offset-2 cursor-pointer"
                                    href="/login"
                                >
                                    Log In
                                </a>
                            </p>
                        </form>
                    </div>

                    {/* Right Column: Illustration/Visual */}
                    <div className="hidden lg:flex flex-col justify-center items-center h-full min-h-[600px] relative rounded-3xl overflow-hidden bg-gradient-to-br from-slate-100 to-slate-200 dark:from-[#1c1f27] dark:to-[#111318] border border-slate-200 dark:border-white/[0.06] p-8 group/card">
                        <div className="absolute top-[-20%] right-[-20%] w-[500px] h-[500px] bg-primary/20 rounded-full blur-[100px]"></div>
                        <div className="absolute bottom-[-20%] left-[-20%] w-[500px] h-[500px] bg-purple-500/10 rounded-full blur-[100px]"></div>
                        
                        {/* Floating Cards Illustration */}
                        <div className="relative z-10 w-full max-w-md flex flex-col gap-6 transform transition-transform duration-700 hover:scale-[1.02]">
                            {/* Card 1: Translation Active */}
                            <div className="bg-white dark:bg-[#252a33] p-6 rounded-2xl shadow-xl border border-slate-100 dark:border-slate-700/50 backdrop-blur-xl bg-opacity-80 dark:bg-opacity-80 translate-y-4 translate-x-4">
                                <div className="flex items-center gap-4 mb-4 border-b border-slate-100 dark:border-slate-700/50 pb-4">
                                    <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center">
                                        <span className="material-symbols-outlined text-primary">translate</span>
                                    </div>
                                    <div>
                                        <h3 className="text-slate-900 dark:text-white font-bold text-lg">Real-time Translation</h3>
                                        <p className="text-slate-500 dark:text-[#8888A0] text-xs">AI Processing Active</p>
                                    </div>
                                    <div className="ml-auto flex gap-1">
                                        <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
                                    </div>
                                </div>
                                <div className="flex flex-col gap-3">
                                    <div className="h-16 w-full rounded-lg bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                                        <div className="absolute inset-0 flex items-center justify-center gap-1 opacity-50">
                                            <div className="w-1 h-4 bg-primary rounded-full animate-[pulse_1s_ease-in-out_infinite]"></div>
                                            <div className="w-1 h-8 bg-primary rounded-full animate-[pulse_1.2s_ease-in-out_infinite]"></div>
                                            <div className="w-1 h-6 bg-primary rounded-full animate-[pulse_0.8s_ease-in-out_infinite]"></div>
                                            <div className="w-1 h-10 bg-primary rounded-full animate-[pulse_1.5s_ease-in-out_infinite]"></div>
                                            <div className="w-1 h-5 bg-primary rounded-full animate-[pulse_1.1s_ease-in-out_infinite]"></div>
                                        </div>
                                    </div>
                                    <div className="flex justify-between items-center text-sm">
                                        <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-3 py-1 rounded-full text-xs font-medium">ASL Input</span>
                                        <span className="material-symbols-outlined text-[#8888A0] text-sm">arrow_right_alt</span>
                                        <span className="bg-primary/10 text-primary px-3 py-1 rounded-full text-xs font-medium">Text Output</span>
                                    </div>
                                </div>
                            </div>

                            {/* Card 2: Learning Progress */}
                            <div className="bg-white dark:bg-[#252a33] p-6 rounded-2xl shadow-lg border border-slate-100 dark:border-slate-700/50 backdrop-blur-xl bg-opacity-90 dark:bg-opacity-90 -translate-y-8 -translate-x-4 z-20">
                                <div className="flex justify-between items-start mb-4">
                                    <div className="flex flex-col">
                                        <span className="text-xs font-semibold text-primary uppercase tracking-wider mb-1">Daily Progress</span>
                                        <h3 className="text-2xl font-black text-slate-900 dark:text-white">85%</h3>
                                    </div>
                                    <div className="w-10 h-10 rounded-full bg-orange-500/10 flex items-center justify-center">
                                        <span className="material-symbols-outlined text-orange-500">local_fire_department</span>
                                    </div>
                                </div>
                                <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2.5 overflow-hidden">
                                    <div className="bg-gradient-to-r from-primary to-purple-500 h-2.5 rounded-full" style={{ width: '85%' }}></div>
                                </div>
                                <p className="text-xs text-slate-500 dark:text-[#8888A0] mt-3 flex items-center gap-1">
                                    <span className="material-symbols-outlined text-green-500 text-sm">trending_up</span>
                                    <span>You learned 12 new signs today!</span>
                                </p>
                            </div>
                        </div>

                        <div className="relative z-10 text-center max-w-sm mt-8">
                            <p className="text-slate-900 dark:text-white font-bold text-xl mb-2">Breaking Barriers</p>
                            <p className="text-slate-500 dark:text-[#8888A0] text-sm">Our AI helps bridge communication gaps instantly, empowering both students and professionals.</p>
                        </div>
                    </div>
                </div>
            </main>

            {/* Footer simplified */}
            <footer className="py-6 text-center border-t border-slate-200 dark:border-white/[0.06] mt-auto">
                <p className="text-slate-500 dark:text-slate-600 text-sm">© 2026 Arabic SignAI. All rights reserved.</p>
            </footer>
        </div>
    );
}
