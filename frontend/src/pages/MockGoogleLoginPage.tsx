import { useState } from 'react';

const PRESETS = [
    {
        name: 'Alex Jones',
        email: 'alex.jones@gmail.com',
        avatar: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDIAxSJX74fjJ4odcKTU3tO-suUeB4BMo4pC8THdigMTIDW20ZbTIseVgDouUVPE7VIFShADlOlSA9le6rmPwbZZO2iPJ-0ajPyBBSV2T0yVUJlFSqbASwsm1UMfWzO5n2f8CxX4PIizYxPx57PEhf6GmewfG2ci48xZwr0GOgOrWnyR-_ecGai6vwqKrHiC6MchD6oQrLNkBgRoQLT82Jf-W-AS6QXakp_YQ-vo7JEbZxVzVE4uSfNv7Wn1ZEpy5RaT2m9TRrXCTU',
    },
    {
        name: 'Sarah Miller',
        email: 'sarah.miller@gmail.com',
        avatar: 'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    },
];

export default function MockGoogleLoginPage() {
    const [loading, setLoading] = useState(false);
    const [customMode, setCustomMode] = useState(false);
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');

    const handleSelect = (user: { name: string; email: string; avatar: string }) => {
        setLoading(true);
        setTimeout(() => {
            if (window.opener) {
                window.opener.postMessage(
                    {
                        type: 'GOOGLE_LOGIN_SUCCESS',
                        user: {
                            name: user.name,
                            email: user.email,
                            profile_picture: user.avatar,
                        },
                    },
                    '*'
                );
            }
            window.close();
        }, 1000);
    };

    const handleCustomSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!name || !email) return;
        handleSelect({
            name,
            email,
            avatar: '', // Default placeholder avatar will be assigned by parent
        });
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-[#f0f4f9] font-sans px-4 py-8">
            <div className="bg-white rounded-lg border border-slate-200 shadow-md max-w-[450px] w-full p-10 flex flex-col items-center">
                {/* Google Logo */}
                <div className="mb-6">
                    <svg height="36" viewBox="0 0 24 24" width="36" xmlns="http://www.w3.org/2000/svg">
                        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"></path>
                        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"></path>
                        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"></path>
                        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.66l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"></path>
                    </svg>
                </div>

                {loading ? (
                    <div className="flex flex-col items-center py-8">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1a73e8] mb-4"></div>
                        <p className="text-sm text-slate-600">Signing you in...</p>
                    </div>
                ) : (
                    <>
                        <h2 className="text-2xl font-normal text-[#202124] mb-2 text-center">
                            {customMode ? 'Sign in with Google' : 'Choose an account'}
                        </h2>
                        <p className="text-sm text-[#5f6368] mb-8 text-center">
                            to continue to <span className="font-semibold text-slate-800">Arabic SignAI</span>
                        </p>

                        {!customMode ? (
                            <div className="w-full flex flex-col border border-slate-200 rounded-lg overflow-hidden mb-6">
                                {PRESETS.map((user) => (
                                    <button
                                        key={user.email}
                                        onClick={() => handleSelect(user)}
                                        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 border-b border-slate-100 last:border-0 transition-colors"
                                    >
                                        <div
                                            className="size-8 rounded-full bg-cover bg-center border border-slate-200"
                                            style={{ backgroundImage: `url(${user.avatar})` }}
                                        />
                                        <div className="flex-grow">
                                            <p className="text-sm font-semibold text-[#3c4043]">{user.name}</p>
                                            <p className="text-xs text-[#5f6368]">{user.email}</p>
                                        </div>
                                    </button>
                                ))}
                                <button
                                    onClick={() => setCustomMode(true)}
                                    className="w-full flex items-center gap-3 px-4 py-4 text-left hover:bg-slate-50 transition-colors text-sm text-slate-600 font-medium"
                                >
                                    <span className="material-symbols-outlined text-[#8888A0]">person_add</span>
                                    Use another account
                                </button>
                            </div>
                        ) : (
                            <form onSubmit={handleCustomSubmit} className="w-full space-y-4 mb-6">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="Alex Jones"
                                        value={name}
                                        onChange={(e) => setName(e.target.value)}
                                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-[#1a73e8] focus:border-[#1a73e8]"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-1">Email Address</label>
                                    <input
                                        type="email"
                                        required
                                        placeholder="alex@gmail.com"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-[#1a73e8] focus:border-[#1a73e8]"
                                    />
                                </div>
                                <div className="flex gap-3 pt-2">
                                    <button
                                        type="button"
                                        onClick={() => setCustomMode(false)}
                                        className="flex-1 py-2 text-sm font-medium border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
                                    >
                                        Back
                                    </button>
                                    <button
                                        type="submit"
                                        className="flex-1 py-2 text-sm font-medium bg-[#1a73e8] text-white rounded-md hover:bg-[#1557b0] transition-colors"
                                    >
                                        Sign In
                                    </button>
                                </div>
                            </form>
                        )}

                        <div className="text-xs text-[#5f6368] text-center leading-relaxed">
                            To continue, Google will share your name, email address, language preference, and profile picture with Arabic SignAI.
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
