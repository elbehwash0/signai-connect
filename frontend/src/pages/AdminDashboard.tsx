import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import AIToolsPanel from '../components/AIToolsPanel';
import UserManagementPanel from '../components/UserManagementPanel';
import api from '../api';

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

interface Post {
    id: number;
    userId: string;
    userName: string;
    userAvatar: string;
    content: string;
    timestamp: string;
    reactions: {
        like: number;
        love: number;
        care: number;
        haha: number;
        wow: number;
        sad: number;
        angry: number;
    };
    comments: any[];
}

export default function AdminDashboard() {
    const navigate = useNavigate();
    const myId = localStorage.getItem('user_id') || '';
    const adminName = localStorage.getItem('user_name') || 'Admin';
    const profilePicture = localStorage.getItem('profile_picture') || '';

    const [currentName, setCurrentName] = useState(adminName);
    const [currentPic, setCurrentPic] = useState(profilePicture);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [searchParams] = useSearchParams();
    const initialTabParam = searchParams.get('tab');
    let initialTab: 'dashboard' | 'ai-tools' | 'user-management' = 'dashboard';
    if (initialTabParam === 'ai-tools') initialTab = 'ai-tools';
    else if (initialTabParam === 'user-management') initialTab = 'user-management';
    const [activeTab, setActiveTab] = useState<'dashboard' | 'ai-tools' | 'user-management'>(initialTab);

    const [stats, setStats] = useState({
        totalUsers: 0,
        activeUsers: 0,
        studentUsers: 0,
        teacherUsers: 0,
        adminUsers: 0,
        totalPosts: 0,
        totalSigns: 9
    });

    const [posts, setPosts] = useState<Post[]>([]);
    const [searchQuery, setSearchQuery] = useState('');

    // Fetch stats, profile and posts list on mount
    useEffect(() => {
        // Fetch stats
        api.get('/admin/stats/')
            .then(res => {
                setStats({
                    totalUsers: res.data.total_users,
                    activeUsers: res.data.active_users,
                    studentUsers: res.data.student_users,
                    teacherUsers: res.data.teacher_users,
                    adminUsers: res.data.admin_users,
                    totalPosts: res.data.total_posts,
                    totalSigns: res.data.total_signs
                });
            })
            .catch(err => {
                console.error('Failed to load admin stats:', err);
            });

        // Fetch profile
        if (myId) {
            api.get(`/users/${myId}/profile/`)
                .then(res => {
                    const fullName = res.data.userName;
                    const avatar = res.data.userAvatar;
                    setCurrentName(fullName);
                    setCurrentPic(avatar);
                    setIsSuperAdmin(res.data.isSuperUser || false);
                    localStorage.setItem('user_name', fullName);
                    localStorage.setItem('profile_picture', avatar);
                })
                .catch(err => {
                    console.error('Failed to load admin profile on mount:', err);
                });
        }

        // Fetch posts for moderation table
        api.get('/posts/')
            .then(res => {
                setPosts(res.data);
            })
            .catch(err => {
                console.error('Failed to load posts for moderation:', err);
            });
    }, [myId]);

    const handleLogout = () => {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user_role');
        localStorage.removeItem('user_name');
        localStorage.removeItem('profile_picture');
        navigate('/login');
    };

    const handleDeletePost = async (postId: number) => {
        if (!confirm('Are you sure you want to delete this community post for moderation?')) return;
        try {
            await api.delete(`/posts/${postId}/`);
            setPosts(prev => prev.filter(p => p.id !== postId));
            // Refresh stats
            const res = await api.get('/admin/stats/');
            setStats(prev => ({ ...prev, totalPosts: res.data.total_posts }));
        } catch (err) {
            alert('Failed to delete post.');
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
            console.error('Failed to update preset avatar:', err);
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
                    console.error('Failed to upload avatar:', err);
                }
            };
            reader.readAsDataURL(file);
        }
    };

    const filteredPosts = posts.filter(post => 
        post.userName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        post.content.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const sumReactions = (p: Post) => {
        return (
            (p.reactions?.like || 0) +
            (p.reactions?.love || 0) +
            (p.reactions?.care || 0) +
            (p.reactions?.haha || 0) +
            (p.reactions?.wow || 0) +
            (p.reactions?.sad || 0) +
            (p.reactions?.angry || 0)
        );
    };

    return (
        <div className="bg-[#06060b] text-[#f8fafc]  antialiased overflow-hidden h-screen w-full flex flex-row relative">
            {/* Sidebar */}
            <aside className="hidden lg:flex flex-col w-72 h-full bg-[#0d0d14] border-r border-white/[0.06] flex-shrink-0 z-40">
                <div className="flex flex-col h-full justify-between p-4">
                    <div className="flex flex-col gap-6">
                        {/* Profile Header */}
                        <div className="flex gap-3 items-center px-2 py-3 border-b border-white/[0.06]">
                            <UserAvatar
                                url={currentPic}
                                name={currentName}
                                userId={myId}
                                className="size-12 shadow-lg border-2 border-slate-700/50 cursor-pointer"
                                onClick={() => setShowProfileMenu(prev => !prev)}
                            />
                            <div className="flex flex-col">
                                <h1 className="text-white text-base font-bold leading-normal truncate max-w-[150px]">{currentName}</h1>
                                <p className="text-[#94a3b8] text-xs font-normal leading-normal">
                                    {isSuperAdmin ? 'Super Admin' : 'Admin'}
                                </p>
                            </div>
                        </div>

                        {/* Navigation */}
                        <nav className="flex flex-col gap-1">
                            {/* Dashboard is active */}
                            <button onClick={() => setActiveTab('dashboard')} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors group text-left ${activeTab === 'dashboard' ? 'bg-[#6C5CE7]/10 text-[#2b6cee] border border-[#2b6cee]/20 shadow-sm' : 'text-[#94a3b8] hover:bg-white/5 hover:text-white'}`}>
                                <span className="material-symbols-outlined text-[24px]">dashboard</span>
                                <span className="text-sm font-medium">Dashboard</span>
                            </button>
                            
                            {/* User Management */}
                            <button onClick={() => setActiveTab('user-management')} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors group text-left ${activeTab === 'user-management' ? 'bg-[#6C5CE7]/10 text-[#2b6cee] border border-[#2b6cee]/20 shadow-sm' : 'text-[#94a3b8] hover:bg-white/5 hover:text-white'}`}>
                                <span className={`material-symbols-outlined text-[24px] ${activeTab === 'user-management' ? 'text-[#2b6cee]' : 'group-hover:text-[#2b6cee]'} transition-colors`}>group</span>
                                <span className="text-sm font-medium">User Management</span>
                            </button>
                            
                            {/* AI Training & Dataset Management */}
                            <button 
                                onClick={() => setActiveTab('ai-tools')} 
                                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors group text-left ${activeTab === 'ai-tools' ? 'bg-[#6C5CE7]/10 text-[#2b6cee] border border-[#2b6cee]/20 shadow-sm' : 'text-[#94a3b8] hover:bg-white/5 hover:text-white'}`}
                            >
                                <span className={`material-symbols-outlined text-[24px] ${activeTab === 'ai-tools' ? 'text-[#2b6cee]' : 'group-hover:text-[#2b6cee]'} transition-colors`}>psychology</span>
                                <span className="text-sm font-medium">AI & Data Suite</span>
                            </button>

                            {/* Divider & User App Link */}
                            <div className="h-px bg-slate-800 my-2 w-full"></div>
                            <button 
                                onClick={() => navigate('/dashboard')} 
                                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[#94a3b8] hover:bg-white/5 hover:text-white transition-colors group text-left"
                            >
                                <span className="material-symbols-outlined text-[24px] group-hover:text-white transition-colors">home</span>
                                <span className="text-sm font-medium">User Dashboard</span>
                            </button>
                        </nav>
                    </div>

                    {/* Footer Actions */}
                    <div className="flex flex-col gap-1 pt-4 border-t border-[#2d3748]">
                        <button onClick={handleLogout} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[#94a3b8] hover:bg-red-500/10 hover:text-red-400 transition-colors group text-left">
                            <span className="material-symbols-outlined text-[24px] group-hover:text-red-400 transition-colors">logout</span>
                            <span className="text-sm font-medium">Log Out</span>
                        </button>
                    </div>
                </div>
            </aside>

            {/* Main Content */}
            <main className="flex-1 flex flex-col h-full overflow-y-auto bg-[#06060b] relative">
                {/* Mobile Header Placeholder */}
                <div className="lg:hidden flex items-center justify-between p-4 bg-[#1a2233] border-b border-[#2d3748]">
                    <span className="text-white font-bold text-lg">Arabic SignAI</span>
                    <button onClick={handleLogout} className="text-white" title="Log Out">
                        <span className="material-symbols-outlined">logout</span>
                    </button>
                </div>

                {activeTab === 'ai-tools' ? (
                    <div className="flex-1 overflow-y-auto">
                        <AIToolsPanel />
                    </div>
                ) : activeTab === 'user-management' ? (
                    <div className="flex-1 overflow-y-auto">
                        <UserManagementPanel />
                    </div>
                ) : (
                    <div className="flex flex-col max-w-[1200px] w-full mx-auto p-4 md:p-8 gap-8">
                        {/* Welcome Section */}
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
                            <div className="flex flex-col gap-2">
                                <h2 className="text-white text-3xl md:text-4xl font-bold tracking-tight">Dashboard Overview</h2>
                                <p className="text-[#94a3b8] text-base">Welcome back, {currentName}. Here's what's happening today.</p>
                            </div>
                        </div>

                    {/* Stats Cards */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 lg:gap-6">
                        <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                            <div className="flex justify-between items-start">
                                <div className="p-2 bg-blue-900/20 rounded-lg text-[#2b6cee]">
                                    <span className="material-symbols-outlined">group</span>
                                </div>
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400">
                                    Real-time
                                </span>
                            </div>
                            <div>
                                <p className="text-[#94a3b8] text-sm font-medium">Total Users</p>
                                <p className="text-white text-3xl font-bold mt-1">{stats.totalUsers}</p>
                            </div>
                        </div>

                        <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                            <div className="flex justify-between items-start">
                                <div className="p-2 bg-green-900/20 rounded-lg text-[#01d85c]">
                                    <span className="material-symbols-outlined">bolt</span>
                                </div>
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-green-500/10 text-[#01d85c]">
                                    Active
                                </span>
                            </div>
                            <div>
                                <p className="text-[#94a3b8] text-sm font-medium">Active Users</p>
                                <p className="text-white text-3xl font-bold mt-1">{stats.activeUsers}</p>
                            </div>
                        </div>

                        <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                            <div className="flex justify-between items-start">
                                <div className="p-2 bg-purple-900/20 rounded-lg text-purple-400">
                                    <span className="material-symbols-outlined">forum</span>
                                </div>
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-500/10 text-purple-400">
                                    Posts
                                </span>
                            </div>
                            <div>
                                <p className="text-[#94a3b8] text-sm font-medium">Community Posts</p>
                                <p className="text-white text-3xl font-bold mt-1">{stats.totalPosts}</p>
                            </div>
                        </div>
                    </div>

                    {/* Content Management Section */}
                    <div className="flex flex-col gap-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-white text-xl font-bold tracking-tight">Community Moderation</h3>
                            <div className="flex gap-2">
                                <div className="relative group">
                                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-[#8888A0]">
                                        <span className="material-symbols-outlined text-[20px]">search</span>
                                    </span>
                                    <input 
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="pl-10 pr-4 py-2 bg-[#1a2233] border border-[#2d3748] rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#6C5CE7]/50 placeholder-slate-600 outline-none" 
                                        placeholder="Search content..." 
                                        type="text" 
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="rounded-xl border border-[#2d3748] bg-[#1a2233] overflow-hidden shadow-sm">
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="bg-white/5 border-b border-[#2d3748]">
                                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-[#94a3b8] w-[25%]">Author</th>
                                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-[#94a3b8] w-[40%]">Post Content</th>
                                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-[#94a3b8] w-[15%]">Reactions</th>
                                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-[#94a3b8] w-[10%]">Comments</th>
                                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-[#94a3b8] text-right w-[10%]">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#2d3748]">
                                        {filteredPosts.length > 0 ? (
                                            filteredPosts.map(post => (
                                                <tr key={post.id} className="group hover:bg-white/5 transition-colors">
                                                    <td className="p-4">
                                                        <div className="flex items-center gap-3">
                                                            <UserAvatar
                                                                url={post.userAvatar}
                                                                name={post.userName}
                                                                userId={post.userId}
                                                                className="size-10 flex-shrink-0"
                                                            />
                                                            <span className="font-medium text-white truncate max-w-[150px]" title={post.userName}>{post.userName}</span>
                                                        </div>
                                                    </td>
                                                    <td className="p-4">
                                                        <p className="text-sm text-slate-300 line-clamp-2 max-w-[400px]" title={post.content}>{post.content}</p>
                                                    </td>
                                                    <td className="p-4">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="material-symbols-outlined text-[18px] text-blue-400">thumb_up</span>
                                                            <span className="text-sm text-slate-300 font-semibold">{sumReactions(post)}</span>
                                                        </div>
                                                    </td>
                                                    <td className="p-4">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="material-symbols-outlined text-[18px] text-purple-400">forum</span>
                                                            <span className="text-sm text-slate-300 font-semibold">{post.comments?.length || 0}</span>
                                                        </div>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <button 
                                                            onClick={() => handleDeletePost(post.id)}
                                                            className="text-[#8888A0] hover:text-red-500 transition-colors p-2 rounded hover:bg-red-500/10"
                                                            title="Delete Post"
                                                        >
                                                            <span className="material-symbols-outlined text-[20px]">delete</span>
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))
                                        ) : (
                                            <tr>
                                                <td colSpan={5} className="p-8 text-center text-slate-500 text-sm">
                                                    No posts found.
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* Pagination/Footer */}
                            <div className="flex items-center justify-between px-4 py-3 border-t border-[#2d3748] bg-white/5">
                                <div className="text-xs text-[#94a3b8]">
                                    Showing <span className="font-medium">1</span> to <span className="font-medium">{filteredPosts.length}</span> of <span className="font-medium">{posts.length}</span> posts
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                )}
            </main>

            {/* Profile Dropdown Window (Google Chrome profile menu style) */}
            {showProfileMenu && (
                <div 
                    className="absolute rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#0d0d14] shadow-2xl p-6 z-50 text-slate-900 dark:text-slate-100 flex flex-col items-center w-80 animate-fade-in"
                    style={{ top: '64px', left: '16px' }}
                >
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

                    {/* Display Info (Disabled to prevent changing the name) */}
                    <div className="w-full text-center mb-4">
                        <input
                            type="text"
                            value={currentName}
                            disabled={true}
                            readOnly={true}
                            className="w-full text-center text-lg font-bold bg-transparent border-b border-transparent focus:outline-none px-2 py-0.5 text-[#8888A0] cursor-not-allowed"
                            title="Name is set by database administrator"
                            placeholder="Admin Name"
                        />
                        <p className="text-xs text-[#94a3b8] mt-1">
                            {isSuperAdmin ? 'Super Admin' : 'Admin'}
                        </p>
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
    );
}
