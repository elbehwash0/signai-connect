import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import api from '../api';

interface Unit {
    id: number;
    title: string;
    description: string;
    progress: number;
    totalLessons: number;
    isFinished: boolean;
    isLocked: boolean;
}

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

export default function LessonsPage() {
    const navigate = useNavigate();
    const userName = localStorage.getItem('user_name') || 'User';
    const profilePicture = localStorage.getItem('profile_picture') || '';
    const myId = localStorage.getItem('user_id') || '';

    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [currentName, setCurrentName] = useState(userName);
    const [currentPic, setCurrentPic] = useState(profilePicture);

    const [units, setUnits] = useState<Unit[]>(() => {
        const unitsKey = myId ? `signai_units_user_${myId}` : 'signai_units';
        const stored = localStorage.getItem(unitsKey);
        if (stored) {
            try {
                return JSON.parse(stored);
            } catch (e) {
                return [];
            }
        }
        return [
            { id: 1, title: 'Unit 1: Greetings & Basics', description: 'Master greetings, yes/no responses, and introductions.', progress: 0, totalLessons: 4, isFinished: false, isLocked: false },
            { id: 2, title: 'Unit 2: Common Phrases & Needs', description: 'Learn daily common phrases, asking directions, food/water.', progress: 0, totalLessons: 4, isFinished: false, isLocked: true },
            { id: 3, title: 'Unit 3: Expressing Emotions', description: 'Sign feelings like happy, sad, angry, and surprise.', progress: 0, totalLessons: 4, isFinished: false, isLocked: true }
        ];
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
        if (myId) {
            localStorage.setItem(`signai_units_user_${myId}`, JSON.stringify(units));
        }
    }, [units, myId]);

    const handleStartUnit = (unitId: number) => {
        navigate(`/lesson-play?unit=${unitId}`);
    };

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

    // Calculate total progress
    const completedUnits = units.filter(u => u.isFinished).length;
    const overallProgress = Math.round((units.reduce((acc, curr) => acc + curr.progress, 0) / units.reduce((acc, curr) => acc + curr.totalLessons, 0)) * 100);

    return (
        <div className="bg-[#06060b] text-[#F0F0F8] font-body-base antialiased min-h-screen flex flex-col">
            
            {/* Header */}
            <header className="bg-[#06060b]/80 backdrop-blur-md sticky top-0 z-50 border-b border-white/[0.06]/50 shadow-sm">
                <div className="flex justify-between items-center h-16 px-6 max-w-[1280px] mx-auto w-full">
                    <div className="flex items-center gap-4">
                        <button onClick={() => navigate('/dashboard')} className="flex items-center text-[#8888A0] hover:text-[#2b6cee] transition-colors gap-2 text-sm font-medium">
                            <span className="material-symbols-outlined text-sm">arrow_back</span>
                            <span>Back to Dashboard</span>
                        </button>
                    </div>

                    <h2 className="text-white font-bold text-base">Course Curriculum</h2>

                    <div className="flex items-center gap-4">
                        {/* Profile Dropdown Trigger */}
                        <div className="relative">
                            <UserAvatar
                                url={currentPic}
                                name={currentName}
                                userId={myId}
                                className="size-10 border-2 border-white dark:border-white/[0.06] cursor-pointer"
                                onClick={() => setShowProfileMenu(prev => !prev)}
                                title="Profile Settings"
                            />
                            
                            {/* Profile Dropdown Window (Google Chrome profile menu style) */}
                            {showProfileMenu && (
                                <div className="absolute right-0 mt-3 w-80 rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#0d0d14] shadow-2xl p-6 z-50 text-slate-900 dark:text-slate-100 flex flex-col items-center">
                                    {/* Large Avatar */}
                                    <div className="relative group mb-4">
                                        <UserAvatar
                                            url={currentPic}
                                            name={currentName}
                                            userId={myId}
                                            className="size-20 border-4 border-slate-100 dark:border-white/[0.06] text-3xl font-bold"
                                        />
                                        <label className="absolute bottom-0 right-0 p-1.5 bg-[#6C5CE7] hover:bg-blue-600 text-white rounded-full border border-white dark:border-white/[0.06] cursor-pointer shadow-md transition-colors flex items-center justify-center">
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
                                            className="w-full text-center text-lg font-bold bg-transparent border-b border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-[#6C5CE7] focus:outline-none px-2 py-0.5"
                                            title="Click to edit name"
                                            placeholder="Your Name"
                                        />
                                    </div>

                                    {/* Preset Avatars Selection */}
                                    <div className="w-full border-t border-slate-100 dark:border-white/[0.06] pt-4 mb-4">
                                        <p className="text-xs font-semibold text-slate-500 dark:text-[#8888A0] mb-2 text-left">Choose preset avatar</p>
                                        <div className="flex justify-center gap-2">
                                            {AVATARS.map((url, i) => (
                                                <UserAvatar
                                                    key={i}
                                                    url={url}
                                                    name={currentName}
                                                    userId={i}
                                                    className="size-8 cursor-pointer border border-slate-200 hover:scale-110 active:scale-95 transition-all"
                                                    onClick={() => handleSelectPreset(url)}
                                                />
                                            ))}
                                        </div>
                                    </div>

                                    {/* Action Buttons */}
                                    <div className="w-full flex flex-col gap-2 border-t border-slate-100 dark:border-white/[0.06] pt-4">
                                        <button
                                            onClick={() => setShowProfileMenu(false)}
                                            className="w-full py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 font-semibold rounded-lg text-sm transition-colors"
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
            <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8 space-y-8">
                
                {/* Overall Progress Banner */}
                <div className="bg-gradient-to-r from-[#2b6cee] to-[#1d4ed8] rounded-2xl p-6 text-white shadow-lg flex flex-col md:flex-row items-center justify-between gap-6">
                    <div>
                        <h3 className="text-2xl font-black mb-1">Your Progress, {firstName}!</h3>
                        <p className="text-blue-100 text-sm">You have completed {completedUnits} out of {units.length} units.</p>
                    </div>
                    <div className="flex items-center gap-4">
                        <div className="relative size-16 flex items-center justify-center bg-black/20 rounded-full">
                            <span className="text-lg font-black">{overallProgress}%</span>
                        </div>
                    </div>
                </div>

                {/* Units List */}
                <div className="space-y-6">
                    {units.map(unit => (
                        <div
                            key={unit.id}
                            className={`bg-[#0d0d14] border rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 transition-all ${unit.isLocked ? 'border-white/[0.06]/20 opacity-50' : 'border-white/[0.06]/50 hover:border-[#2b6cee]/50'}`}
                        >
                            <div className="flex-1 space-y-2">
                                <div className="flex items-center gap-2">
                                    <h4 className="text-lg font-bold text-white">{unit.title}</h4>
                                    {unit.isFinished && (
                                        <span className="bg-green-500/20 text-[#26e466] border border-green-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                                            Completed
                                        </span>
                                    )}
                                </div>
                                <p className="text-sm text-[#8888A0]">{unit.description}</p>
                                
                                {/* Progress bar */}
                                {!unit.isLocked && (
                                    <div className="w-full max-w-sm space-y-1 pt-2">
                                        <div className="flex justify-between text-xs text-[#8888A0]">
                                            <span>Progress</span>
                                            <span>{unit.progress} / {unit.totalLessons} Lessons</span>
                                        </div>
                                        <div className="w-full bg-[#06060b] h-1.5 rounded-full overflow-hidden">
                                            <div className="bg-[#6C5CE7] h-full rounded-full" style={{ width: `${(unit.progress / unit.totalLessons) * 100}%` }} />
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div>
                                {unit.isLocked ? (
                                    <button disabled className="px-5 py-2.5 bg-[#0d0d14] border border-white/[0.06]/30 text-[#8888A0] rounded-xl text-xs font-semibold flex items-center gap-2 cursor-not-allowed">
                                        <span className="material-symbols-outlined text-sm">lock</span>
                                        <span>Locked</span>
                                    </button>
                                ) : unit.isFinished ? (
                                    <button onClick={() => handleStartUnit(unit.id)} className="px-5 py-2.5 bg-[#0d0d14] hover:bg-[#6C5CE7]/10 border border-white/[0.06]/50 text-white hover:text-[#b2c5ff] rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors">
                                        <span className="material-symbols-outlined text-sm">replay</span>
                                        <span>Review Unit</span>
                                    </button>
                                ) : (
                                    <button onClick={() => handleStartUnit(unit.id)} className="px-5 py-2.5 bg-[#6C5CE7] hover:bg-[#6C5CE7]/90 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-[0_0_15px_rgba(43,108,238,0.4)] transition-all">
                                        <span className="material-symbols-outlined text-sm">play_arrow</span>
                                        <span>Continue</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </main>
        </div>
    );
}
