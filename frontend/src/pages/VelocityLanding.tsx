import { useNavigate } from 'react-router-dom';

/* ═══════════════════════════════════════════════════════
   Arabic SignAI — Home Page (Stitch Design)
   Dashboard-style home with stats, quick actions
   Design: Corporate Modern / Dark-mode first
   ═══════════════════════════════════════════════════════ */

function CircularProgress({ pct, color, label }: { pct: number; color: string; label: string }) {
    return (
        <div className="relative size-20 flex items-center justify-center">
            <svg className="size-full -rotate-90" viewBox="0 0 36 36">
                <path className="text-slate-100 dark:text-slate-700" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeWidth="3" />
                <path className={color} d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeDasharray={`${pct}, 100`} strokeLinecap="round" strokeWidth="3" />
            </svg>
            <span className="absolute text-sm font-bold text-slate-900 dark:text-white">{label}</span>
        </div>
    );
}

const IMG = {
    translator: 'https://lh3.googleusercontent.com/aida-public/AB6AXuBCUyTEug0Q1JSs-DaeSCfdw27OaeWIjBOz-IvqihcWTFfq2KXyyOH4z4HmLoQPqGcYorStgNEyagykKhYyh_6u-8OV2Kn3B8izmzeK2tTCFXzvU4SxMaS5gRGkH-AbaF6XOk-uL2cgxXLapRNN3tjn11p2xl4ez2eYwunBpdOazv8cghcyukJ3tPdNczgcue-5KlU7qKDs_VNCZuBVoaT8yhGJA-qcxe3ce_hie_0wdemK01EHnNlXhpp1OZ2AE-ZVwFmqQ_xrFSc',
    lesson: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAJJqXSbZaREsjcmS25LEGj0n8-6Gm8UfYb4mJEtTuYmmeZ91Tfr_KwmsAX8R1M30LA_9IWGgAhvRJa1evdbqSm4ODNxAH6nODFPCJCEEUmpZ1V8d8bmTvMEsuXvegZMn7ItuAzP3CasZcJW5Q_6j0OY5XiOAi8Vv39APBxme_optmgVfO5-vuqYnVBHOhIqBx1cPkOPiUCLzhD3_9mB175VEGNJDcxCFY0TkRnJmVJDXOuhoJZO5Qf9bbZwg36hWKGbTqTrexa6IQ',
    community: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCE7GpuyIInqcHXDlt1HiaBIjlcmz3A3MtdJ5ShAltKwNOpLZ6r2UIOZBQPsIbP817X8kiCGkiuYnIz3en8kkpHwOVIYmVSQox8PQ1NHcJ8E58lib_dNxAvx7GlzCF9liTZlv24QJ7vyMTKqBcjqKAnLqKEKosz_PvcZCs-kzbDcYYXd2Z2n7vOjBo9IRLhfvZvBG0-iqFe5MWtac0E9-NdDIudwZV9deUQhR-wpu83MRle8ENC1VJvkdMBqqcOvS3BW3wWGVLTGdM',
    profile: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDIAxSJX74fjJ4odcKTU3tO-suUeB4BMo4pC8THdigMTIDW20ZbTIseVgDouUVPE7VIFShADlOlSA9le6rmPwbZZO2iPJ-0ajPyBBSV2T0yVUJlFSqbASwsm1UMfWzO5n2f8CxX4PIizYxPx57PEhf6GmewfG2ci48xZwr0GOgOrWnyR-_ecGai6vwqKrHiC6MchD6oQrLNkBgRoQLT82Jf-W-AS6QXakp_YQ-vo7JEbZxVzVE4uSfNv7Wn1ZEpy5RaT2m9TRrXCTU',
};

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

export default function VelocityLanding() {
    const navigate = useNavigate();
    const token = localStorage.getItem('access_token');
    const userName = localStorage.getItem('user_name') || 'User';
    const profilePicture = localStorage.getItem('profile_picture') || '';
    const firstName = userName.split(' ')[0];
    const isLoggedIn = !!token;

    const handleLogout = () => {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user_role');
        localStorage.removeItem('user_name');
        localStorage.removeItem('profile_picture');
        navigate('/login');
    };

    /* ── Guest landing ── */
    if (!isLoggedIn) {
        return (
            <div className="bg-background-light dark:bg-background-dark font-display antialiased min-h-screen flex flex-col overflow-x-hidden">
                <header className="sticky top-0 z-50 w-full border-b border-slate-200 dark:border-white/[0.06] bg-background-light/80 dark:bg-background-dark/80 backdrop-blur-md">
                    <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <div className="flex items-center justify-center size-10 rounded-xl bg-primary text-white"><span className="material-symbols-outlined !text-2xl">sign_language</span></div>
                            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">SignAI</h1>
                        </div>
                        <div className="flex items-center gap-4">
                            <button id="header-login" onClick={() => navigate('/login?mode=login')} className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-primary transition-colors">Login</button>
                            <button id="header-signup" onClick={() => navigate('/login?mode=signup')} className="px-4 py-2 bg-primary hover:bg-blue-600 text-white font-semibold rounded-lg transition-colors text-sm">Sign Up</button>
                        </div>
                    </div>
                </header>
                <main className="flex-1 flex items-center justify-center">
                    <div className="max-w-3xl mx-auto px-6 py-20 text-center">
                        <h2 className="text-4xl md:text-5xl font-black text-slate-900 dark:text-white mb-6 tracking-tight">Mastering the Motion of Language</h2>
                        <p className="text-lg text-slate-600 dark:text-[#8888A0] mb-10 max-w-xl mx-auto">Bridging communication gaps with advanced, real-time AI sign language translation.</p>
                        <button id="hero-primary-cta" onClick={() => navigate('/login?mode=signup')} className="px-8 py-4 bg-primary hover:bg-blue-600 text-white font-bold rounded-lg text-lg transition-all hover:shadow-[0_0_20px_rgba(43,108,238,0.5)]">Get Started Free</button>
                    </div>
                </main>
            </div>
        );
    }

    /* ── Logged-in Dashboard (Stitch) ── */
    return (
        <div className="bg-background-light dark:bg-background-dark font-display antialiased min-h-screen flex flex-col overflow-x-hidden">
            <header id="home-header" className="sticky top-0 z-50 w-full border-b border-slate-200 dark:border-white/[0.06] bg-background-light/80 dark:bg-background-dark/80 backdrop-blur-md">
                <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="flex items-center justify-center size-10 rounded-xl bg-primary text-white"><span className="material-symbols-outlined !text-2xl">sign_language</span></div>
                        <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">SignAI</h1>
                    </div>
                    <nav className="hidden md:flex items-center gap-8">
                        <a className="text-sm font-medium text-primary" href="#">Dashboard</a>
                        <a className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-primary dark:hover:text-primary transition-colors" href="#">Lessons</a>
                        <a className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-primary dark:hover:text-primary transition-colors" href="#">Dictionary</a>
                        <a className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-primary dark:hover:text-primary transition-colors" href="#">Community</a>
                    </nav>
                    <div className="flex items-center gap-4">
                        <button className="relative p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] rounded-full transition-colors">
                            <span className="material-symbols-outlined">notifications</span>
                            <span className="absolute top-2 right-2 size-2 bg-red-500 rounded-full border-2 border-white dark:border-background-dark"></span>
                        </button>
                        <div onClick={handleLogout} className="size-10 rounded-full bg-slate-200 dark:bg-slate-700 bg-center bg-cover border-2 border-white dark:border-white/[0.06] cursor-pointer" style={profilePicture ? { backgroundImage: `url(${profilePicture})` } : { backgroundImage: `url(${IMG.profile})` }} title="Click to log out" />
                    </div>
                </div>
            </header>

            <main className="flex-1 w-full max-w-[1280px] mx-auto px-6 py-8 md:py-12">
                {/* Welcome */}
                <div className="mb-10 flex flex-col md:flex-row md:items-end justify-between gap-4">
                    <div>
                        <h2 className="text-3xl md:text-4xl font-black text-slate-900 dark:text-white mb-2">Hello, {firstName}!</h2>
                        <p className="text-slate-600 dark:text-[#8888A0] text-lg">Ready to continue your sign language journey today?</p>
                    </div>
                    <div className="flex items-center gap-2 px-4 py-2 bg-primary/10 dark:bg-primary/20 rounded-full border border-primary/20">
                        <span className="material-symbols-outlined text-primary text-xl">local_fire_department</span>
                        <span className="text-sm font-bold text-primary">12 Day Streak</span>
                    </div>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
                    <div className="bg-white dark:bg-surface-dark rounded-xl p-6 border border-slate-200 dark:border-slate-700 shadow-sm flex items-center justify-between">
                        <div>
                            <p className="text-sm font-medium text-slate-500 dark:text-[#8888A0] mb-1">Lessons Completed</p>
                            <div className="flex items-baseline gap-2"><span className="text-3xl font-bold text-slate-900 dark:text-white">12</span><span className="text-lg text-[#8888A0] dark:text-slate-500">/ 40</span></div>
                            <p className="text-sm text-green-600 dark:text-green-400 font-medium mt-2 flex items-center gap-1"><span className="material-symbols-outlined text-base">trending_up</span>+2 this week</p>
                        </div>
                        <CircularProgress pct={30} color="text-primary" label="30%" />
                    </div>
                    <div className="bg-white dark:bg-surface-dark rounded-xl p-6 border border-slate-200 dark:border-slate-700 shadow-sm flex items-center justify-between">
                        <div>
                            <p className="text-sm font-medium text-slate-500 dark:text-[#8888A0] mb-1">Sign Accuracy Score</p>
                            <span className="text-3xl font-bold text-slate-900 dark:text-white">85%</span>
                            <p className="text-sm text-green-600 dark:text-green-400 font-medium mt-2 flex items-center gap-1"><span className="material-symbols-outlined text-base">arrow_upward</span>Top 10% of students</p>
                        </div>
                        <CircularProgress pct={85} color="text-[#0bda5e]" label="B+" />
                    </div>
                    <div className="hidden lg:flex bg-gradient-to-br from-primary to-blue-700 rounded-xl p-6 border border-primary shadow-sm flex-col justify-between text-white relative overflow-hidden">
                        <div className="absolute right-[-20px] top-[-20px] text-white opacity-10"><span className="material-symbols-outlined text-[150px]">emoji_events</span></div>
                        <div><p className="text-sm font-medium text-blue-100 mb-1">Weekly Goal</p><p className="text-2xl font-bold">5 Lessons</p></div>
                        <div className="w-full bg-blue-900/30 h-2 rounded-full mt-4 overflow-hidden"><div className="bg-white h-full w-3/5 rounded-full"></div></div>
                        <p className="text-xs text-blue-100 mt-2">3 more to reach your goal!</p>
                    </div>
                </div>

                {/* Quick Actions */}
                <div className="flex items-center justify-between mb-6">
                    <h3 className="text-2xl font-bold text-slate-900 dark:text-white">Quick Actions</h3>
                    <button className="text-primary text-sm font-medium hover:underline">Edit Shortcuts</button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                    {/* AI Translator */}
                    <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-surface-dark border border-slate-200 dark:border-slate-700 shadow-sm transition-all hover:shadow-lg hover:border-primary/50 dark:hover:border-primary/50 flex flex-col h-full">
                        <div className="h-40 w-full bg-cover bg-center relative" style={{ backgroundImage: `url('${IMG.translator}')` }}>
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 to-transparent" />
                            <div className="absolute bottom-4 left-4 flex items-center gap-2"><div className="p-2 bg-primary rounded-lg text-white"><span className="material-symbols-outlined">videocam</span></div><span className="text-white font-bold text-lg">AI Translator</span></div>
                        </div>
                        <div className="p-5 flex flex-col flex-1">
                            <p className="text-sm text-slate-600 dark:text-[#8888A0] mb-6 flex-1">Use your webcam for real-time sign language recognition. Go to the dedicated camera page for full interaction.</p>
                            <button onClick={() => navigate('/translation')} className="w-full py-2.5 px-4 bg-primary hover:bg-blue-600 text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 text-sm group-hover:shadow-lg group-hover:shadow-primary/25"><span>Go to Camera Page</span><span className="material-symbols-outlined text-sm">arrow_forward</span></button>
                        </div>
                    </div>
                    {/* Dictionary */}
                    <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-surface-dark border border-slate-200 dark:border-slate-700 shadow-sm transition-all hover:shadow-lg hover:border-primary/50 dark:hover:border-primary/50 flex flex-col h-full">
                        <div className="h-40 w-full bg-slate-100 dark:bg-slate-800 relative flex items-center justify-center">
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/40 to-transparent" />
                            <div className="absolute bottom-4 left-4 flex items-center gap-2 z-10"><div className="p-2 bg-emerald-500 rounded-lg text-white"><span className="material-symbols-outlined">menu_book</span></div><span className="text-white font-bold text-lg drop-shadow-md">Dictionary</span></div>
                            <div className="absolute top-4 right-4 text-emerald-500 opacity-20"><span className="material-symbols-outlined text-8xl">translate</span></div>
                        </div>
                        <div className="p-5 flex flex-col flex-1">
                            <p className="text-sm text-slate-600 dark:text-[#8888A0] mb-6 flex-1">Access our comprehensive sign language dictionary with videos and animations.</p>
                            <button className="w-full py-2.5 px-4 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-900 dark:text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 text-sm"><span>Go to Dictionary</span><span className="material-symbols-outlined text-sm">arrow_forward</span></button>
                        </div>
                    </div>
                    {/* Current Lesson */}
                    <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-surface-dark border border-slate-200 dark:border-slate-700 shadow-sm transition-all hover:shadow-lg hover:border-primary/50 dark:hover:border-primary/50 flex flex-col h-full">
                        <div className="h-40 w-full bg-cover bg-center relative" style={{ backgroundImage: `url('${IMG.lesson}')` }}>
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 to-transparent" />
                            <div className="absolute bottom-4 left-4 flex items-center gap-2"><div className="p-2 bg-[#8B5CF6] rounded-lg text-white"><span className="material-symbols-outlined">school</span></div><span className="text-white font-bold text-lg">Current Lesson</span></div>
                        </div>
                        <div className="p-5 flex flex-col flex-1">
                            <h4 className="text-base font-bold text-slate-900 dark:text-white mb-1">Unit 3: Emotions</h4>
                            <p className="text-sm text-slate-600 dark:text-[#8888A0] mb-6 flex-1">Continue where you left off. 15 minutes remaining.</p>
                            <button className="w-full py-2.5 px-4 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-900 dark:text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 text-sm"><span>Resume Learning</span><span className="material-symbols-outlined text-sm">play_arrow</span></button>
                        </div>
                    </div>
                    {/* Community */}
                    <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-surface-dark border border-slate-200 dark:border-slate-700 shadow-sm transition-all hover:shadow-lg hover:border-primary/50 dark:hover:border-primary/50 flex flex-col h-full">
                        <div className="h-40 w-full bg-cover bg-center relative" style={{ backgroundImage: `url('${IMG.community}')` }}>
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 to-transparent" />
                            <div className="absolute bottom-4 left-4 flex items-center gap-2"><div className="p-2 bg-[#F59E0B] rounded-lg text-white"><span className="material-symbols-outlined">groups</span></div><span className="text-white font-bold text-lg">Community</span></div>
                        </div>
                        <div className="p-5 flex flex-col flex-1">
                            <div className="flex -space-x-3 mb-4">
                                {AVATARS.map((url, i) => (<div key={i} className="size-8 rounded-full border-2 border-white dark:border-surface-dark bg-slate-300 bg-cover bg-center" style={{ backgroundImage: `url('${url}')` }} />))}
                                <div className="size-8 rounded-full border-2 border-white dark:border-surface-dark bg-slate-800 flex items-center justify-center text-[10px] text-white font-bold">+42</div>
                            </div>
                            <p className="text-sm text-slate-600 dark:text-[#8888A0] mb-6 flex-1">Join 40+ students online now. Practice with peers.</p>
                            <button className="w-full py-2.5 px-4 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-900 dark:text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 text-sm"><span>Find a Partner</span><span className="material-symbols-outlined text-sm">chat</span></button>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
