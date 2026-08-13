import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import api from '../api';

const IMG = {
    translator: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCJtaZXZOTH-UwYek-onpDcUS9MBdzD21wEhrL-xxEa7xpJxiq0fqursXtVIPkQjI-EeQZov_GoB0oYS6eEGMEOHtaVHVTCS0UQMVjFy_bcA-lUCXivfRuvg5wlh2eG8wGZc6VoumidlU5AqtzP4hdpRrWah1zvxpJxUlBT-wEVW8FlaTy0dfW97EgZ4yQB9e5dou9_jYhActBKbFz7mpWc6mLcsZ7_UBmv79EB-rMBT_8pAs-YPQ2UJ0J-bux6r2u1BbslVqRRM5c',
    lesson: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAJJqXSbZaREsjcmS25LEGj0n8-6Gm8UfYb4mJEtTuYmmeZ91Tfr_KwmsAX8R1M30LA_9IWGgAhvRJa1evdbqSm4ODNxAH6nODFPCJCEEUmpZ1V8d8bmTvMEsuXvegZMn7ItuAzP3CasZcJW5Q_6j0OY5XiOAi8Vv39APBxme_optmgVfO5-vuqYnVBHOhIqBx1cPkOPiUCLzhD3_9mB175VEGNJDcxCFY0TkRnJmVJDXOuhoJZO5Qf9bbZwg36hWKGbTqTrexa6IQ',
    community: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCE7GpuyIInqcHXDlt1HiaBIjlcmz3A3MtdJ5ShAltKwNOpLZ6r2UIOZBQPsIbP817X8kiCGkiuYnIz3en8kkpHwOVIYmVSQox8PQ1NHcJ8E58lib_dNxAvx7GlzCF9liTZlv24QJ7vyMTKqBcjqKAnLqKEKosz_PvcZCs-kzbDcYYXd2Z2n7vOjBo9IRLhfvZvBG0-iqFe5MWtac0E9-NdDIudwZV9deUQhR-wpu83MRle8ENC1VJvkdMBqqcOvS3BW3wWGVLTGdM',
    profile: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDIAxSJX74fjJ4odcKTU3tO-suUeB4BMo4pC8THdigMTIDW20ZbTIseVgDouUVPE7VIFShADlOlSA9le6rmPwbZZO2iPJ-0ajPyBBSV2T0yVUJlFSqbASwsm1UMfWzO5n2f8CxX4PIizYxPx57PEhf6GmewfG2ci48xZwr0GOgOrWnyR-_ecGai6vwqKrHiC6MchD6oQrLNkBgRoQLT82Jf-W-AS6QXakp_YQ-vo7JEbZxVzVE4uSfNv7Wn1ZEpy5RaT2m9TRrXCTU',
};

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

export default function UserDashboard() {
    const navigate = useNavigate();
    const userName = localStorage.getItem('user_name') || 'User';
    const profilePicture = localStorage.getItem('profile_picture') || '';
    const myId = localStorage.getItem('user_id') || '';

    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [currentName, setCurrentName] = useState(userName);
    const [currentPic, setCurrentPic] = useState(profilePicture);

    const [streakCount, setStreakCount] = useState(() => {
        const streakKey = myId ? `signai_streak_count_user_${myId}` : 'signai_streak_count';
        const stored = localStorage.getItem(streakKey);
        return stored ? parseInt(stored) : 1;
    });

    // Fetch latest profile from DB on mount
    useEffect(() => {
        if (myId) {
            api.get(`/users/${myId}/profile/`)
                .then(res => {
                    const fullName = res.data.userName;
                    const avatar = res.data.userAvatar;
                    setCurrentName(fullName);
                    setCurrentPic(avatar);
                    localStorage.setItem('user_name', fullName);
                    localStorage.setItem('profile_picture', avatar);
                })
                .catch(err => {
                    console.error('Failed to load profile on mount:', err);
                });
        }
    }, [myId]);

    useEffect(() => {
        if (!myId) return;
        const lastLoginKey = `signai_last_login_user_${myId}`;
        const streakKey = `signai_streak_count_user_${myId}`;
        const lastLogin = localStorage.getItem(lastLoginKey);
        const todayStr = new Date().toDateString();

        if (lastLogin) {
            if (lastLogin !== todayStr) {
                const lastDate = new Date(lastLogin);
                const todayDate = new Date(todayStr);
                const diffTime = todayDate.getTime() - lastDate.getTime();
                const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

                if (diffDays === 1) {
                    const newStreak = streakCount + 1;
                    setStreakCount(newStreak);
                    localStorage.setItem(streakKey, newStreak.toString());
                } else if (diffDays > 1) {
                    setStreakCount(1);
                    localStorage.setItem(streakKey, '1');
                }
                localStorage.setItem(lastLoginKey, todayStr);
            }
        } else {
            localStorage.setItem(lastLoginKey, todayStr);
            localStorage.setItem(streakKey, streakCount.toString());
        }
    }, [myId]);

    const handleLogout = () => {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user_role');
        localStorage.removeItem('user_name');
        localStorage.removeItem('profile_picture');
        navigate('/login');
    };

    const handleNameChange = (newName: string) => {
        setCurrentName(newName);
    };

    const handleSaveName = async () => {
        if (!currentName.trim()) return;
        try {
            const parts = currentName.trim().split(/\s+/);
            const first = parts[0] || 'User';
            const last = parts.slice(1).join(' ') || '';

            const res = await api.put('/users/update-profile/', {
                first_name: first,
                last_name: last
            });
            localStorage.setItem('user_name', res.data.full_name);
            setCurrentName(res.data.full_name);
        } catch (err) {
            console.error('Failed to save name to backend:', err);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.currentTarget.blur();
        }
    };

    const handleSelectPreset = async (url: string) => {
        setCurrentPic(url);
        localStorage.setItem('profile_picture', url);
        try {
            const res = await api.put('/users/update-profile/', {
                profile_picture: url
            });
            localStorage.setItem('profile_picture', res.data.profile_picture);
            setCurrentPic(res.data.profile_picture);
        } catch (err) {
            console.error('Failed to update preset avatar in backend:', err);
        }
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onloadend = async () => {
                const result = reader.result as string;
                setCurrentPic(result);
                localStorage.setItem('profile_picture', result);
                try {
                    const res = await api.put('/users/update-profile/', {
                        profile_picture: result
                    });
                    localStorage.setItem('profile_picture', res.data.profile_picture);
                    setCurrentPic(res.data.profile_picture);
                } catch (err) {
                    console.error('Failed to upload avatar to backend:', err);
                }
            };
            reader.readAsDataURL(file);
        }
    };

    const firstName = currentName.split(' ')[0] || 'User';

    const getStreakStyle = (count: number) => {
        if (count === 0) {
            return {
                iconClass: "text-[#8888A0]",
                textClass: "text-[#8888A0]",
                bgClass: "bg-[#14141f] border-white/[0.06] text-[#8888A0]",
                glowStyle: {},
                animationClass: ""
            };
        } else {
            return {
                iconClass: "text-[#00CEC9]",
                textClass: "text-transparent bg-clip-text bg-gradient-to-r from-[#6C5CE7] to-[#00CEC9] font-bold",
                bgClass: "bg-[#14141f] border-white/[0.12]",
                glowStyle: { filter: "drop-shadow(0 0 10px rgba(0,206,201,0.4))" },
                animationClass: "animate-pulse"
            };
        }
    };

    const streakStyle = getStreakStyle(streakCount);

    return (
        <div className="bg-[#06060b] bg-mesh font-sans antialiased min-h-screen flex flex-col overflow-x-hidden text-[#F0F0F8]">
            {/* Header */}
            <header className="sticky top-0 z-50 w-full border-b border-white/[0.06] bg-[#06060b]/80 backdrop-blur-xl">
                <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between">
                    <div className="flex items-center gap-3 cursor-pointer" onClick={() => navigate('/')}>
                        <h1 className="text-xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-[#6C5CE7] to-[#00CEC9] tracking-tight text-gradient">Arabic SignAI</h1>
                    </div>
                    <nav className="hidden md:flex items-center gap-8">
                        <button
                            onClick={() => navigate('/dictionary')}
                            className="text-sm font-medium text-[#8888A0] hover:text-[#F0F0F8] transition-colors border-b-2 border-transparent hover:border-[#6C5CE7] py-1"
                        >
                            Dictionary
                        </button>
                        <button
                            onClick={() => navigate('/lessons')}
                            className="text-sm font-medium text-[#8888A0] hover:text-[#F0F0F8] transition-colors border-b-2 border-transparent hover:border-[#6C5CE7] py-1"
                        >
                            Lessons
                        </button>
                        <button
                            onClick={() => navigate('/community')}
                            className="text-sm font-medium text-[#8888A0] hover:text-[#F0F0F8] transition-colors border-b-2 border-transparent hover:border-[#6C5CE7] py-1"
                        >
                            Community
                        </button>
                    </nav>
                    <div className="flex items-center gap-4">


                        <button
                            onClick={() => navigate('/translation')}
                            className="hidden md:flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-[#6C5CE7] to-[#00CEC9] hover:opacity-90 text-[#F0F0F8] font-semibold rounded-lg transition-colors shadow-[0_0_15px_rgba(108,92,231,0.4)] text-sm"
                        >
                            <span className="material-symbols-outlined text-[18px]">videocam</span>
                            Launch Translator
                        </button>
                        
                        {/* Profile Dropdown Trigger */}
                        <div className="relative">
                            <UserAvatar
                                url={currentPic}
                                name={currentName}
                                userId={myId}
                                className="size-10 border-2 border-[#06060b] cursor-pointer"
                                onClick={() => setShowProfileMenu(prev => !prev)}
                                title="Profile Settings"
                            />
                            
                            {/* Profile Dropdown Window */}
                            {showProfileMenu && (
                                <div className="absolute right-0 mt-3 w-80 rounded-2xl border border-white/[0.06] bg-[#14141f] glass-elevated animate-fade-in-scale shadow-2xl p-6 z-50 text-[#F0F0F8] flex flex-col items-center">
                                    {/* Large Avatar */}
                                    <div className="relative group mb-4">
                                        <UserAvatar
                                            url={currentPic}
                                            name={currentName}
                                            userId={myId}
                                            className="size-20 border-4 border-[#06060b] text-3xl font-bold"
                                        />
                                        <label className="absolute bottom-0 right-0 p-1.5 bg-[#6C5CE7] hover:opacity-90 text-white rounded-full border border-[#06060b] cursor-pointer shadow-md transition-colors flex items-center justify-center">
                                            <span className="material-symbols-outlined text-[16px]">edit</span>
                                            <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
                                        </label>
                                    </div>

                                    {/* Display Info */}
                                    <div className="w-full text-center mb-4">
                                        <input
                                            type="text"
                                            value={currentName}
                                            onChange={(e) => handleNameChange(e.target.value)}
                                            onBlur={handleSaveName}
                                            onKeyDown={handleKeyDown}
                                            className="w-full text-center text-lg font-bold bg-transparent border-b border-transparent hover:border-white/[0.12] focus:border-[#6C5CE7] focus:outline-none px-2 py-0.5"
                                            title="Click to edit name"
                                            placeholder="Your Name"
                                        />
                                    </div>

                                    {/* Preset Avatars Selection */}
                                    <div className="w-full border-t border-white/[0.06] pt-4 mb-4">
                                        <p className="text-xs font-semibold text-[#8888A0] mb-2 text-left">Choose preset avatar</p>
                                        <div className="flex justify-center gap-2">
                                            {AVATARS.map((url, i) => (
                                                <UserAvatar
                                                    key={i}
                                                    url={url}
                                                    name={currentName}
                                                    userId={i}
                                                    className="size-8 cursor-pointer border border-white/[0.06] hover:scale-110 active:scale-95 transition-all"
                                                    onClick={() => handleSelectPreset(url)}
                                                />
                                            ))}
                                        </div>
                                    </div>

                                    {/* Action Buttons */}
                                    <div className="w-full flex flex-col gap-2 border-t border-white/[0.06] pt-4">
                                        {(localStorage.getItem('user_role') === 'ADMIN' || localStorage.getItem('user_role') === 'SUPER_ADMIN') && (
                                            <button
                                                onClick={() => navigate('/admin-dashboard')}
                                                className="w-full py-2 bg-[#6C5CE7]/10 hover:bg-[#6C5CE7]/20 text-[#6C5CE7] font-semibold rounded-lg text-sm transition-colors"
                                            >
                                                Admin Dashboard
                                            </button>
                                        )}
                                        <button
                                            onClick={() => setShowProfileMenu(false)}
                                            className="w-full py-2 bg-[#0d0d14] hover:bg-white/[0.04] text-[#F0F0F8] font-semibold rounded-lg text-sm transition-colors"
                                        >
                                            Done
                                        </button>
                                        <button
                                            onClick={handleLogout}
                                            className="w-full py-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold rounded-lg text-sm transition-colors"
                                        >
                                            Log Out
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </header>

            {/* Main Content */}
            <main className="flex-grow w-full max-w-[1280px] mx-auto px-6 py-8 md:py-12">
                {/* Greeting & Streak */}
                <div className="mb-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                        <h2 className="text-3xl md:text-4xl font-black text-[#F0F0F8]">Hello, <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#6C5CE7] to-[#00CEC9]">{firstName}</span>!</h2>
                    </div>
                    <div
                        className={`flex items-center gap-2 px-4 py-2 rounded-full border transition-all ${streakStyle.bgClass}`}
                        style={streakStyle.glowStyle}
                    >
                        <span className={`material-symbols-outlined text-xl ${streakStyle.iconClass} ${streakStyle.animationClass}`}>local_fire_department</span>
                        <span className={`text-sm ${streakStyle.textClass}`}>{streakCount} Day Streak</span>
                    </div>
                </div>

                <div className="flex items-center justify-between mb-6">
                    <h3 className="text-2xl font-bold text-[#F0F0F8]">Quick Actions</h3>
                </div>

                <div className="flex flex-col gap-6">
                    {/* Translator Card */}
                    <div className="card group relative overflow-hidden rounded-2xl bg-[#0d0d14] border border-white/[0.06] shadow-sm transition-all duration-300 hover:border-white/[0.12] hover:shadow-card-hover hover:-translate-y-1 animate-slide-up flex flex-col md:flex-row min-h-[220px]" style={{ animationDelay: '0ms' }}>
                        <div
                            className="h-48 md:h-auto md:w-2/5 w-full bg-cover bg-center relative"
                            style={{ backgroundImage: `url(${IMG.translator})` }}
                        >
                            <div className="absolute inset-0 bg-gradient-to-t md:bg-gradient-to-r from-[#0d0d14]/90 to-transparent"></div>
                            <div className="absolute bottom-4 left-4 md:top-6 md:left-6 md:bottom-auto flex items-center gap-2">
                                <div className="p-2 bg-gradient-to-br from-[#6C5CE7]/20 to-[#00CEC9]/20 text-[#00CEC9] rounded-lg">
                                    <span className="material-symbols-outlined">videocam</span>
                                </div>
                                <span className="text-[#F0F0F8] font-bold text-xl drop-shadow-md">AI Translator</span>
                            </div>
                        </div>
                        <div className="p-6 md:p-8 flex flex-col flex-1 justify-center">
                            <h4 className="text-xl md:text-2xl font-semibold text-[#F0F0F8] mb-2">Real-time Sign Recognition and 3D Avatar Rendering</h4>
                            <p className="text-base text-[#8888A0] mb-6 flex-1">Use your webcam for real-time sign language recognition. Go to the dedicated camera page for full interaction.</p>
                            <div className="flex">
                                <button
                                    onClick={() => navigate('/translation')}
                                    className="w-full md:w-auto py-3 px-6 bg-gradient-to-r from-[#6C5CE7] to-[#00CEC9] hover:opacity-90 text-[#F0F0F8] font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 text-sm shadow-[0_0_15px_rgba(108,92,231,0.3)] group-hover:shadow-[0_0_20px_rgba(108,92,231,0.5)]"
                                >
                                    <span>Go to Camera Page</span>
                                    <span className="material-symbols-outlined text-sm">arrow_forward</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* 3-card Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        {/* Dictionary Card */}
                        <div className="card group relative overflow-hidden rounded-2xl bg-[#0d0d14] border border-white/[0.06] shadow-sm transition-all duration-300 hover:border-white/[0.12] hover:shadow-card-hover hover:-translate-y-1 animate-slide-up flex flex-col h-full" style={{ animationDelay: '100ms' }}>
                            <div className="h-40 w-full bg-[#14141f] relative flex items-center justify-center">
                                <div className="absolute inset-0 bg-gradient-to-t from-[#0d0d14]/80 to-transparent"></div>
                                <div className="absolute bottom-4 left-4 flex items-center gap-2 z-10">
                                    <div className="p-2 bg-gradient-to-br from-[#6C5CE7]/20 to-[#00CEC9]/20 text-[#6C5CE7] rounded-lg">
                                        <span className="material-symbols-outlined">menu_book</span>
                                    </div>
                                    <span className="text-[#F0F0F8] font-bold text-lg drop-shadow-md">Dictionary</span>
                                </div>
                                <div className="absolute top-4 right-4 text-[#6C5CE7] opacity-20">
                                    <span className="material-symbols-outlined text-8xl">translate</span>
                                </div>
                            </div>
                            <div className="p-5 flex flex-col flex-1">
                                <p className="text-sm text-[#8888A0] mb-6 flex-1">Access our comprehensive sign language dictionary with videos and animations.</p>
                                <button
                                    onClick={() => navigate('/dictionary')}
                                    className="w-full py-2.5 px-4 bg-[#14141f] hover:bg-white/[0.04] text-[#F0F0F8] font-semibold rounded-lg transition-all flex items-center justify-center gap-2 text-sm border border-white/[0.06] hover:border-[#6C5CE7]/50 hover:shadow-[0_0_15px_rgba(108,92,231,0.2)]"
                                >
                                    <span>Go to Dictionary</span>
                                    <span className="material-symbols-outlined text-sm">arrow_forward</span>
                                </button>
                            </div>
                        </div>

                        {/* Lesson Card */}
                        <div className="card group relative overflow-hidden rounded-2xl bg-[#0d0d14] border border-white/[0.06] shadow-sm transition-all duration-300 hover:border-white/[0.12] hover:shadow-card-hover hover:-translate-y-1 animate-slide-up flex flex-col h-full" style={{ animationDelay: '200ms' }}>
                            <div
                                className="h-40 w-full bg-cover bg-center relative"
                                style={{ backgroundImage: `url(${IMG.lesson})` }}
                            >
                                <div className="absolute inset-0 bg-gradient-to-t from-[#0d0d14]/90 to-transparent"></div>
                                <div className="absolute bottom-4 left-4 flex items-center gap-2">
                                    <div className="p-2 bg-gradient-to-br from-[#6C5CE7]/20 to-[#00CEC9]/20 text-[#00CEC9] rounded-lg">
                                        <span className="material-symbols-outlined">school</span>
                                    </div>
                                    <span className="text-[#F0F0F8] font-bold text-lg">Current Lesson</span>
                                </div>
                            </div>
                            <div className="p-5 flex flex-col flex-1">
                                <h4 className="text-base font-semibold text-[#F0F0F8] mb-1">Unit 3: Emotions</h4>
                                <p className="text-sm text-[#8888A0] mb-6 flex-1">Continue where you left off. 15 minutes remaining.</p>
                                <button
                                    onClick={() => navigate('/lessons')}
                                    className="w-full py-2.5 px-4 bg-[#14141f] hover:bg-white/[0.04] text-[#F0F0F8] font-semibold rounded-lg transition-all flex items-center justify-center gap-2 text-sm border border-white/[0.06] hover:border-[#00CEC9]/50 hover:shadow-[0_0_15px_rgba(0,206,201,0.2)]"
                                >
                                    <span>Resume Learning</span>
                                    <span className="material-symbols-outlined text-sm">play_arrow</span>
                                </button>
                            </div>
                        </div>

                        {/* Community Card */}
                        <div className="card group relative overflow-hidden rounded-2xl bg-[#0d0d14] border border-white/[0.06] shadow-sm transition-all duration-300 hover:border-white/[0.12] hover:shadow-card-hover hover:-translate-y-1 animate-slide-up flex flex-col h-full" style={{ animationDelay: '300ms' }}>
                            <div
                                className="h-40 w-full bg-cover bg-center relative"
                                style={{ backgroundImage: `url(${IMG.community})` }}
                            >
                                <div className="absolute inset-0 bg-gradient-to-t from-[#0d0d14]/90 to-transparent"></div>
                                <div className="absolute bottom-4 left-4 flex items-center gap-2">
                                    <div className="p-2 bg-gradient-to-br from-[#6C5CE7]/20 to-[#00CEC9]/20 text-[#6C5CE7] rounded-lg">
                                        <span className="material-symbols-outlined">groups</span>
                                    </div>
                                    <span className="text-[#F0F0F8] font-bold text-lg">Community</span>
                                </div>
                            </div>
                            <div className="p-5 flex flex-col flex-1">
                                <div className="flex -space-x-3 mb-4">
                                    {AVATARS.map((url, i) => (
                                        <div key={i} className="size-8 rounded-full border-2 border-[#0d0d14] bg-[#14141f] bg-cover bg-center" style={{ backgroundImage: `url(${url})` }} />
                                    ))}
                                    <div className="size-8 rounded-full border-2 border-[#0d0d14] bg-[#14141f] flex items-center justify-center text-[10px] text-[#F0F0F8] font-bold">+42</div>
                                </div>
                                <p className="text-sm text-[#8888A0] mb-6 flex-1">Join 40+ students online now. Practice with peers.</p>
                                <button
                                    onClick={() => navigate('/community')}
                                    className="w-full py-2.5 px-4 bg-[#14141f] hover:bg-white/[0.04] text-[#F0F0F8] font-semibold rounded-lg transition-all flex items-center justify-center gap-2 text-sm border border-white/[0.06] hover:border-[#6C5CE7]/50 hover:shadow-[0_0_15px_rgba(108,92,231,0.2)]"
                                >
                                    <span>Find a Partner</span>
                                    <span className="material-symbols-outlined text-sm">chat</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
