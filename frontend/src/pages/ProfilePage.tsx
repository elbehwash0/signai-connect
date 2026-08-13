import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api';
import UserAvatar from '../components/UserAvatar';

interface Comment {
    id: string;
    userId: number;
    userName: string;
    userAvatar: string;
    text: string;
    timestamp: string;
    likes: number;
    hasLiked: boolean;
}

interface Post {
    id: string;
    userId: number;
    userName: string;
    userAvatar: string;
    content: string;
    reactions: { [type: string]: number };
    userReaction?: string | null;
    comments: Comment[];
    timestamp: string;
}

interface UserProfile {
    id: number;
    userName: string;
    firstName: string;
    lastName: string;
    userAvatar: string;
    email: string;
    role: string;
    followersCount: number;
    followingCount: number;
    postsCount: number;
    isFollowing: boolean;
    posts: Post[];
}

const PRESET_AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

const REACTION_EMOJIS: { [key: string]: string } = {
    like: '👍',
    love: '❤️',
    care: '🥰',
    haha: '😆',
    wow: '😮',
    sad: '😢',
    angry: '😡'
};

const REACTION_COLORS: { [key: string]: string } = {
    like: 'text-blue-400 font-bold',
    love: 'text-red-400 font-bold',
    care: 'text-yellow-400 font-bold',
    haha: 'text-yellow-400 font-bold',
    wow: 'text-yellow-400 font-bold',
    sad: 'text-yellow-400 font-bold',
    angry: 'text-orange-500 font-bold'
};

export default function ProfilePage() {
    const { userId } = useParams<{ userId: string }>();
    const navigate = useNavigate();
    const myIdStr = localStorage.getItem('user_id');
    const isMe = myIdStr === userId;

    const [profile, setProfile] = useState<UserProfile | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    
    // Edit profile state
    const [isEditing, setIsEditing] = useState(false);
    const [editFirstName, setEditFirstName] = useState('');
    const [editLastName, setEditLastName] = useState('');
    const [editAvatar, setEditAvatar] = useState('');
    const [uploadingPic, setUploadingPic] = useState(false);

    // Reactions popover and comments inputs
    const [hoveredPostId, setHoveredPostId] = useState<string | null>(null);
    const [commentTexts, setCommentTexts] = useState<{ [postId: string]: string }>({});
    
    // Post and Comment editing states
    const [editingPostId, setEditingPostId] = useState<string | null>(null);
    const [editingPostText, setEditingPostText] = useState('');
    const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
    const [editingCommentText, setEditingCommentText] = useState('');
    
    // Post active three-dots dropdown
    const [activePostMenuId, setActivePostMenuId] = useState<string | null>(null);

    const fetchProfile = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/users/${userId}/profile/`);
            setProfile(res.data);
            setEditFirstName(res.data.firstName);
            setEditLastName(res.data.lastName);
            setEditAvatar(res.data.userAvatar);
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to load profile.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchProfile();
    }, [userId]);

    const handleFollowToggle = async () => {
        if (!profile) return;
        try {
            const res = await api.post(`/users/${userId}/follow/`);
            setProfile(prev => prev ? {
                ...prev,
                isFollowing: res.data.isFollowing,
                followersCount: res.data.followersCount
            } : null);
        } catch (err) {
            console.error('Failed to follow/unfollow:', err);
        }
    };

    const handleProfileUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        setUploadingPic(true);
        try {
            const res = await api.put('/users/update-profile/', {
                first_name: editFirstName,
                last_name: editLastName,
                profile_picture: editAvatar
            });
            // Update local storage credentials
            localStorage.setItem('user_name', res.data.full_name);
            localStorage.setItem('profile_picture', res.data.profile_picture);
            
            setProfile(prev => prev ? {
                ...prev,
                userName: res.data.full_name,
                firstName: res.data.first_name,
                lastName: res.data.last_name,
                userAvatar: res.data.profile_picture
            } : null);
            setIsEditing(false);
        } catch (err) {
            console.error('Failed to update profile:', err);
        } finally {
            setUploadingPic(false);
        }
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onloadend = () => {
                setEditAvatar(reader.result as string);
            };
            reader.readAsDataURL(file);
        }
    };

    // --- Post Actions ---
    const handleReactPost = async (postId: string, reactionType: string | null) => {
        try {
            const res = await api.post(`/posts/${postId}/react/`, { reaction_type: reactionType });
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.map(p => p.id === postId ? res.data : p)
                };
            });
        } catch (err) {
            console.error('Failed to react:', err);
        }
    };

    const handleAddComment = async (postId: string) => {
        const text = commentTexts[postId] || '';
        if (!text.trim()) return;

        try {
            const res = await api.post(`/posts/${postId}/comments/`, { text: text.trim() });
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.map(p => p.id === postId ? res.data : p)
                };
            });
            setCommentTexts(prev => ({ ...prev, [postId]: '' }));
        } catch (err) {
            console.error('Failed to add comment:', err);
        }
    };

    const handleDeletePost = async (postId: string) => {
        if (!window.confirm('Are you sure you want to delete this post?')) return;
        try {
            await api.delete(`/posts/${postId}/`);
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.filter(p => p.id !== postId),
                    postsCount: Math.max(0, prev.postsCount - 1)
                };
            });
        } catch (err) {
            console.error('Failed to delete post:', err);
        }
    };

    const handleSavePostEdit = async (postId: string) => {
        if (!editingPostText.trim()) return;
        try {
            const res = await api.put(`/posts/${postId}/`, { content: editingPostText.trim() });
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.map(p => p.id === postId ? res.data : p)
                };
            });
            setEditingPostId(null);
        } catch (err) {
            console.error('Failed to edit post:', err);
        }
    };

    // --- Comment Actions ---
    const handleLikeComment = async (commentId: string) => {
        try {
            const res = await api.post(`/comments/${commentId}/like/`);
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.map(p => {
                        const hasComment = p.comments.some(c => c.id === commentId);
                        return hasComment ? res.data : p;
                    })
                };
            });
        } catch (err) {
            console.error('Failed to like comment:', err);
        }
    };

    const handleDeleteComment = async (commentId: string) => {
        if (!window.confirm('Delete comment?')) return;
        try {
            const res = await api.delete(`/comments/${commentId}/`);
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.map(p => {
                        const hasComment = p.comments.some(c => c.id === commentId);
                        return hasComment ? res.data : p;
                    })
                };
            });
        } catch (err) {
            console.error('Failed to delete comment:', err);
        }
    };

    const handleSaveCommentEdit = async (commentId: string) => {
        if (!editingCommentText.trim()) return;
        try {
            const res = await api.put(`/comments/${commentId}/`, { text: editingCommentText.trim() });
            setProfile(prev => {
                if (!prev) return null;
                return {
                    ...prev,
                    posts: prev.posts.map(p => {
                        const hasComment = p.comments.some(c => c.id === commentId);
                        return hasComment ? res.data : p;
                    })
                };
            });
            setEditingCommentId(null);
        } catch (err) {
            console.error('Failed to edit comment:', err);
        }
    };

    if (loading) {
        return (
            <div className="bg-[#06060b] text-[#8888A0] min-h-screen flex items-center justify-center font-body-base">
                <div className="flex flex-col items-center gap-4">
                    <svg className="animate-spin h-10 w-10 text-[#2b6cee]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                    </svg>
                    <span>Loading profile...</span>
                </div>
            </div>
        );
    }

    if (error || !profile) {
        return (
            <div className="bg-[#06060b] text-white min-h-screen flex flex-col items-center justify-center font-body-base p-6">
                <span className="material-symbols-outlined text-5xl text-red-500 mb-4">error</span>
                <p className="text-lg font-bold mb-4">{error || 'Profile not found'}</p>
                <button onClick={() => navigate('/community')} className="bg-[#6C5CE7] hover:bg-[#6C5CE7]/90 px-6 py-2 rounded-full text-sm font-semibold transition-colors">
                    Back to Community
                </button>
            </div>
        );
    }

    return (
        <div className="bg-[#06060b] text-[#F0F0F8] font-body-base antialiased min-h-screen flex flex-col">
            <style>{`
                .glass-card {
                    background: rgba(25, 27, 35, 0.6);
                    backdrop-filter: blur(12px);
                    -webkit-backdrop-filter: blur(12px);
                    border: 1px solid rgba(66, 70, 84, 0.4);
                }
                .reaction-popover {
                    background: rgba(28, 31, 43, 0.95);
                    backdrop-filter: blur(20px);
                    border: 1px solid rgba(66, 70, 84, 0.6);
                    box-shadow: 0 8px 32px 0 rgba(0, 0, 0, 0.5);
                }
            `}</style>

            {/* Header */}
            <header className="bg-[#06060b]/80 backdrop-blur-md sticky top-0 z-50 border-b border-white/[0.06]/50 shadow-sm">
                <div className="flex justify-between items-center h-16 px-6 max-w-[1280px] mx-auto w-full">
                    <button onClick={() => navigate('/community')} className="flex items-center text-[#8888A0] hover:text-[#2b6cee] transition-colors gap-2 text-sm font-medium">
                        <span className="material-symbols-outlined text-sm">arrow_back</span>
                        <span>Back to Community</span>
                    </button>
                    <h2 className="text-white text-md font-bold">User Profile</h2>
                    <div className="w-20"></div> {/* Spacer to keep title centered */}
                </div>
            </header>

            <main className="flex-1 max-w-2xl mx-auto px-4 py-8 w-full space-y-6">
                
                {/* Profile Card */}
                <div className="glass-card rounded-2xl p-6 flex flex-col md:flex-row items-center gap-6 shadow-xl relative overflow-hidden">
                    <div className="absolute top-[-20%] right-[-10%] w-60 h-60 bg-[#6C5CE7]/10 rounded-full blur-[60px] pointer-events-none" />
                    
                    {/* Profile Avatar */}
                    <UserAvatar
                        url={profile.userAvatar}
                        name={profile.userName}
                        userId={profile.id}
                        className="size-24 border-4 border-[#2b6cee]/40 text-3xl font-bold shadow-lg"
                    />

                    {/* User Info */}
                    <div className="flex-1 text-center md:text-left space-y-2">
                        <h1 className="text-2xl font-black text-white">{profile.userName}</h1>
                        <p className="text-xs text-[#6e7282]">{profile.email}</p>

                        {/* Social stats counts */}
                        <div className="flex justify-center md:justify-start gap-6 text-sm text-[#8888A0] pt-2">
                            <div><span className="text-white font-bold">{profile.postsCount}</span> Posts</div>
                            <div><span className="text-white font-bold">{profile.followersCount}</span> Followers</div>
                            <div><span className="text-white font-bold">{profile.followingCount}</span> Following</div>
                        </div>
                    </div>

                    {/* Actions: Edit or Follow */}
                    <div className="flex-shrink-0">
                        {isMe ? (
                            <button
                                onClick={() => setIsEditing(true)}
                                className="flex items-center gap-2 px-5 py-2.5 bg-[#0d0d14] hover:bg-[#14141f] border border-white/[0.06] text-white font-semibold rounded-xl transition-all text-sm shadow-md"
                            >
                                <span className="material-symbols-outlined text-[16px]">edit</span>
                                <span>Edit Profile</span>
                            </button>
                        ) : (
                            <button
                                onClick={handleFollowToggle}
                                className={`px-6 py-2.5 font-bold rounded-xl text-sm transition-all shadow-md ${
                                    profile.isFollowing
                                        ? 'bg-[#0d0d14] hover:bg-[#14141f] border border-white/[0.06] text-slate-300'
                                        : 'bg-[#6C5CE7] hover:bg-[#6C5CE7]/90 text-white shadow-[0_0_15px_rgba(43,108,238,0.4)]'
                                }`}
                            >
                                {profile.isFollowing ? 'Unfollow' : 'Follow'}
                            </button>
                        )}
                    </div>
                </div>

                {/* Edit Profile Modal */}
                {isEditing && (
                    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-[fadeIn_0.2s_ease-out]">
                        <div className="glass-card max-w-md w-full rounded-2xl p-6 shadow-2xl relative space-y-6">
                            <div className="flex justify-between items-center">
                                <h3 className="text-lg font-bold text-white">Edit Profile Settings</h3>
                                <button onClick={() => setIsEditing(false)} className="text-[#8888A0] hover:text-white transition-colors">
                                    <span className="material-symbols-outlined">close</span>
                                </button>
                            </div>

                            <form onSubmit={handleProfileUpdate} className="space-y-4">
                                <div className="flex justify-center relative mb-4">
                                    <UserAvatar
                                        url={editAvatar}
                                        name={profile.userName}
                                        userId={profile.id}
                                        className="size-20 border-2 border-[#2b6cee] text-2xl font-bold"
                                    />
                                    <label className="absolute bottom-0 translate-x-8 p-1.5 bg-[#6C5CE7] hover:bg-blue-600 text-white rounded-full border border-[#11131b] cursor-pointer shadow-md transition-colors flex items-center justify-center">
                                        <span className="material-symbols-outlined text-[16px]">edit</span>
                                        <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                                    </label>
                                </div>

                                <div className="space-y-2">
                                    <p className="text-xs font-semibold text-[#8888A0]">Choose preset avatar</p>
                                    <div className="flex justify-center gap-3">
                                        {PRESET_AVATARS.map((url, i) => (
                                            <button
                                                key={i}
                                                type="button"
                                                onClick={() => setEditAvatar(url)}
                                                className={`size-11 rounded-full bg-center bg-cover border-2 transition-transform active:scale-95 ${editAvatar === url ? 'border-[#2b6cee] scale-105' : 'border-transparent'}`}
                                                style={{ backgroundImage: `url(${url})` }}
                                            />
                                        ))}
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs text-[#8888A0]">First Name</label>
                                        <input
                                            type="text"
                                            value={editFirstName}
                                            onChange={(e) => setEditFirstName(e.target.value)}
                                            required
                                            className="bg-[#06060b] border border-white/[0.06]/50 rounded-lg px-3 py-2 text-sm text-white focus:border-[#6C5CE7] outline-none"
                                        />
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs text-[#8888A0]">Last Name</label>
                                        <input
                                            type="text"
                                            value={editLastName}
                                            onChange={(e) => setEditLastName(e.target.value)}
                                            required
                                            className="bg-[#06060b] border border-white/[0.06]/50 rounded-lg px-3 py-2 text-sm text-white focus:border-[#6C5CE7] outline-none"
                                        />
                                    </div>
                                </div>

                                <div className="flex justify-end gap-3 pt-4 border-t border-white/[0.06]/30">
                                    <button
                                        type="button"
                                        onClick={() => setIsEditing(false)}
                                        className="px-4 py-2 border border-white/[0.06] hover:bg-[#0d0d14] text-white text-xs font-semibold rounded-lg transition-colors"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={uploadingPic}
                                        className="px-5 py-2 bg-[#6C5CE7] hover:bg-[#6C5CE7]/90 text-white text-xs font-semibold rounded-lg transition-all shadow-md"
                                    >
                                        {uploadingPic ? 'Saving...' : 'Save Changes'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )}

                {/* User Feed Section */}
                <div className="space-y-4">
                    <h3 className="text-md font-bold text-white flex items-center gap-2 pb-2 border-b border-white/[0.06]/20">
                        <span className="material-symbols-outlined text-sm text-[#2b6cee]">rss_feed</span>
                        <span>{isMe ? 'My Posts' : `${profile.userName}'s Posts`}</span>
                    </h3>

                    {profile.posts.length === 0 ? (
                        <div className="glass-card rounded-2xl p-8 text-center text-[#8888A0]">
                            <span className="material-symbols-outlined text-4xl mb-2">post_add</span>
                            <p className="text-sm">No posts published yet.</p>
                        </div>
                    ) : (
                        profile.posts.map(post => {
                            const activeReactionType = post.userReaction;
                            const activeEmoji = activeReactionType ? REACTION_EMOJIS[activeReactionType] : null;
                            const activeColor = activeReactionType ? REACTION_COLORS[activeReactionType] : 'hover:text-white';
                            
                            const totalReactions = Object.values(post.reactions).reduce((a, b) => a + b, 0);
                            const topReactions = Object.entries(post.reactions)
                                .filter(([_, count]) => count > 0)
                                .sort((a, b) => b[1] - a[1])
                                .slice(0, 3)
                                .map(([type]) => REACTION_EMOJIS[type]);

                            return (
                                <article key={post.id} className="glass-card rounded-2xl p-5 shadow-sm flex flex-col gap-4 relative">
                                    
                                    {/* Author Header */}
                                    <div className="flex justify-between items-start">
                                        <div className="flex gap-3 items-center">
                                            <UserAvatar
                                                url={post.userAvatar}
                                                name={post.userName}
                                                userId={post.userId}
                                                className="size-10"
                                            />
                                            <div>
                                                <h4 className="font-bold text-white text-sm flex items-center gap-1">
                                                    {post.userName}
                                                </h4>
                                                <p className="text-[10px] text-[#8888A0]">{new Date(post.timestamp).toLocaleDateString()}</p>
                                            </div>
                                        </div>

                                        {/* Three-dots menu (Only for post owner) */}
                                        {post.userId === Number(myIdStr) && (
                                            <div className="relative">
                                                <button
                                                    onClick={() => setActivePostMenuId(prev => prev === post.id ? null : post.id)}
                                                    className="text-[#8888A0] hover:text-white transition-colors p-1 rounded-full"
                                                >
                                                    <span className="material-symbols-outlined text-lg">more_vert</span>
                                                </button>
                                                
                                                {activePostMenuId === post.id && (
                                                    <>
                                                        <div className="fixed inset-0 z-10" onClick={() => setActivePostMenuId(null)} />
                                                        <div className="absolute right-0 mt-1 w-32 bg-[#1c1f27] border border-white/[0.06] rounded-lg shadow-xl py-1 z-20 text-xs">
                                                            <button
                                                                onClick={() => {
                                                                    setEditingPostId(post.id);
                                                                    setEditingPostText(post.content);
                                                                    setActivePostMenuId(null);
                                                                }}
                                                                className="w-full text-left px-3 py-2 text-slate-200 hover:bg-[#6C5CE7]/20 hover:text-white transition-colors flex items-center gap-1.5"
                                                            >
                                                                <span className="material-symbols-outlined text-sm">edit</span>
                                                                <span>Edit Post</span>
                                                            </button>
                                                            <button
                                                                onClick={() => {
                                                                    handleDeletePost(post.id);
                                                                    setActivePostMenuId(null);
                                                                }}
                                                                className="w-full text-left px-3 py-2 text-red-400 hover:bg-red-500/10 hover:text-red-300 transition-colors flex items-center gap-1.5"
                                                            >
                                                                <span className="material-symbols-outlined text-sm">delete</span>
                                                                <span>Delete Post</span>
                                                            </button>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Content */}
                                    {editingPostId === post.id ? (
                                        <div className="space-y-2">
                                            <textarea
                                                value={editingPostText}
                                                onChange={(e) => setEditingPostText(e.target.value)}
                                                className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg p-2 text-sm text-white focus:border-[#6C5CE7] outline-none"
                                                rows={3}
                                            />
                                            <div className="flex justify-end gap-2 text-xs">
                                                <button onClick={() => setEditingPostId(null)} className="px-3 py-1.5 border border-white/[0.06] text-white rounded-lg hover:bg-[#0d0d14]">
                                                    Cancel
                                                </button>
                                                <button onClick={() => handleSavePostEdit(post.id)} className="px-4 py-1.5 bg-[#6C5CE7] text-white rounded-lg hover:bg-[#6C5CE7]/90">
                                                    Save
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="text-white text-sm whitespace-pre-wrap">{post.content}</p>
                                    )}

                                    {/* Likes/Reactions summary */}
                                    {totalReactions > 0 && (
                                        <div className="flex items-center gap-1.5 text-xs text-[#8888A0] pb-2 border-b border-white/[0.06]/20">
                                            <span className="flex items-center tracking-tighter text-sm">
                                                {topReactions.join('')}
                                            </span>
                                            <span>{totalReactions} reactions</span>
                                        </div>
                                    )}

                                    {/* Actions bar (React & Comment Trigger) */}
                                    <div className="flex items-center gap-6 text-xs text-[#8888A0] pt-1">
                                        
                                        {/* React Button with Hover Popup */}
                                        <div
                                            className="relative"
                                            onMouseEnter={() => setHoveredPostId(post.id)}
                                            onMouseLeave={() => setHoveredPostId(null)}
                                        >
                                            <button
                                                onClick={() => handleReactPost(post.id, activeReactionType ? null : 'like')}
                                                className={`flex items-center gap-1.5 transition-colors py-1 ${activeColor}`}
                                            >
                                                <span className="material-symbols-outlined text-lg">
                                                    {activeReactionType ? 'thumb_up' : 'favorite'}
                                                </span>
                                                <span>{activeEmoji ? activeReactionType : 'Like'}</span>
                                            </button>

                                            {/* Hover reactions popover (Facebook style) */}
                                            {hoveredPostId === post.id && (
                                                <div className="absolute left-0 bottom-full mb-1 flex gap-2 p-1.5 rounded-full reaction-popover z-30 animate-[slideUp_0.15s_ease-out]">
                                                    {Object.entries(REACTION_EMOJIS).map(([type, emoji]) => (
                                                        <button
                                                            key={type}
                                                            onClick={() => {
                                                                handleReactPost(post.id, type);
                                                                setHoveredPostId(null);
                                                            }}
                                                            className="text-lg hover:scale-125 transition-transform duration-100 px-1 py-0.5 active:scale-95"
                                                            title={type}
                                                        >
                                                            {emoji}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>

                                        <span className="flex items-center gap-1.5 py-1">
                                            <span className="material-symbols-outlined text-lg">chat_bubble</span>
                                            <span>{post.comments.length} Comments</span>
                                        </span>
                                    </div>

                                    {/* Comments Section */}
                                    {post.comments.length > 0 && (
                                        <div className="bg-[#06060b] rounded-xl p-3 space-y-3 mt-2">
                                            {post.comments.map(comment => (
                                                <div key={comment.id} className="flex gap-3 text-xs text-[#8888A0] border-b border-white/[0.06]/10 pb-2 last:border-0 last:pb-0">
                                                    
                                                    {/* Comment Author Avatar */}
                                                    <UserAvatar
                                                        url={comment.userAvatar}
                                                        name={comment.userName}
                                                        userId={comment.userId}
                                                        className="size-7 cursor-pointer"
                                                        onClick={() => navigate(`/profile/${comment.userId}`)}
                                                    />
                                                    
                                                    <div className="flex-1 space-y-1">
                                                        <div className="flex justify-between items-start">
                                                            <span
                                                                onClick={() => navigate(`/profile/${comment.userId}`)}
                                                                className="font-bold text-white hover:underline cursor-pointer"
                                                            >
                                                                {comment.userName}
                                                            </span>
                                                            <span className="text-[9px] text-[#6e7282]">{new Date(comment.timestamp).toLocaleDateString()}</span>
                                                        </div>

                                                        {/* Comment Content */}
                                                        {editingCommentId === comment.id ? (
                                                            <div className="space-y-1 mt-1">
                                                                <input
                                                                    type="text"
                                                                    value={editingCommentText}
                                                                    onChange={(e) => setEditingCommentText(e.target.value)}
                                                                    className="w-full bg-[#1c1f27] border border-white/[0.06] rounded px-2 py-1 text-xs text-white outline-none"
                                                                />
                                                                <div className="flex gap-1.5 justify-end text-[10px]">
                                                                    <button onClick={() => setEditingCommentId(null)} className="text-[#8888A0] hover:text-white">Cancel</button>
                                                                    <button onClick={() => handleSaveCommentEdit(comment.id)} className="text-[#2b6cee] font-semibold">Save</button>
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <p className="text-slate-300 leading-normal">{comment.text}</p>
                                                        )}

                                                        {/* Actions: Likes and Edits */}
                                                        {editingCommentId !== comment.id && (
                                                            <div className="flex items-center gap-3 pt-1 text-[10px] text-[#8888A0]">
                                                                <button
                                                                    onClick={() => handleLikeComment(comment.id)}
                                                                    className={`hover:underline ${comment.hasLiked ? 'text-[#2b6cee] font-semibold' : ''}`}
                                                                >
                                                                    {comment.hasLiked ? 'Unlike' : 'Like'}
                                                                </button>
                                                                
                                                                {/* Likes indicator counts */}
                                                                {comment.likes > 0 && (
                                                                    <span className="flex items-center gap-0.5 text-blue-400">
                                                                        <span>👍</span>
                                                                        <span>{comment.likes}</span>
                                                                    </span>
                                                                )}
                                                                
                                                                {comment.userId === Number(myIdStr) && (
                                                                    <>
                                                                        <span>•</span>
                                                                        <button
                                                                            onClick={() => {
                                                                                setEditingCommentId(comment.id);
                                                                                setEditingCommentText(comment.text);
                                                                            }}
                                                                            className="hover:text-white"
                                                                        >
                                                                            Edit
                                                                        </button>
                                                                        <span>•</span>
                                                                        <button
                                                                            onClick={() => handleDeleteComment(comment.id)}
                                                                            className="hover:text-red-400"
                                                                        >
                                                                            Delete
                                                                        </button>
                                                                    </>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {/* Add Comment Input */}
                                    <div className="flex items-center gap-2 mt-2">
                                        <input
                                            type="text"
                                            value={commentTexts[post.id] || ''}
                                            onChange={(e) => setCommentTexts({ ...commentTexts, [post.id]: e.target.value })}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handleAddComment(post.id);
                                            }}
                                            className="flex-1 bg-[#06060b] border border-white/[0.06]/50 rounded-lg py-1.5 px-3 text-xs text-white placeholder-[#8c90a0] focus:border-[#6C5CE7] focus:ring-0 outline-none"
                                            placeholder="Write a comment..."
                                        />
                                        <button
                                            onClick={() => handleAddComment(post.id)}
                                            className="p-1.5 bg-[#6C5CE7]/20 text-[#b2c5ff] hover:bg-[#6C5CE7]/40 rounded-lg transition-colors text-xs font-semibold"
                                        >
                                            Send
                                        </button>
                                    </div>
                                </article>
                            );
                        })
                    )}
                </div>
            </main>
        </div>
    );
}
