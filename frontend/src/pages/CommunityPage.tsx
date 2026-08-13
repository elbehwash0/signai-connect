import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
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
    isFollowingAuthor?: boolean;
}

interface SearchUserResult {
    id: number;
    userName: string;
    userAvatar: string;
    email: string;
}

interface AppNotification {
    id: string;
    type: 'like' | 'comment' | 'follow' | 'system';
    text: string;
    isRead: boolean;
    timestamp: string;
    postId?: string;
    senderName?: string;
    senderAvatar?: string;
}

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

export default function CommunityPage() {
    const navigate = useNavigate();
    const myIdStr = localStorage.getItem('user_id') || '';
    const [userName, setUserName] = useState(() => localStorage.getItem('user_name') || 'User');
    const [profilePicture, setProfilePicture] = useState(() => localStorage.getItem('profile_picture') || '');
    const firstName = userName.split(' ')[0];

    const [posts, setPosts] = useState<Post[]>([]);
    const [postText, setPostText] = useState('');
    const [loading, setLoading] = useState(true);

    // Search bar state
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<SearchUserResult[]>([]);
    const [showSearchDropdown, setShowSearchDropdown] = useState(false);

    // Notifications state
    const [notifications, setNotifications] = useState<AppNotification[]>([]);
    const [showNotificationsDropdown, setShowNotificationsDropdown] = useState(false);

    // Active reaction hover state
    const [hoveredPostId, setHoveredPostId] = useState<string | null>(null);
    const [commentTexts, setCommentTexts] = useState<{ [postId: string]: string }>({});

    // Post / Comment edits states
    const [editingPostId, setEditingPostId] = useState<string | null>(null);
    const [editingPostText, setEditingPostText] = useState('');
    const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
    const [editingCommentText, setEditingCommentText] = useState('');
    const [activePostMenuId, setActivePostMenuId] = useState<string | null>(null);

    // Fetch initial feed posts, notifications, and profile details
    const fetchData = async () => {
        try {
            const [postsRes, notifRes, profileRes] = await Promise.all([
                api.get('/posts/'),
                api.get('/notifications/'),
                myIdStr ? api.get(`/users/${myIdStr}/profile/`) : Promise.resolve(null)
            ]);
            setPosts(postsRes.data);
            setNotifications(notifRes.data);
            if (profileRes) {
                const name = profileRes.data.userName;
                const avatar = profileRes.data.userAvatar;
                setUserName(name);
                setProfilePicture(avatar);
                localStorage.setItem('user_name', name);
                localStorage.setItem('profile_picture', avatar);
            }
        } catch (err) {
            console.error('Failed to fetch community data:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    // Perform live user search on query change
    useEffect(() => {
        const delayDebounceFn = setTimeout(async () => {
            if (searchQuery.trim()) {
                try {
                    const res = await api.get(`/users/?search=${searchQuery.trim()}`);
                    setSearchResults(res.data);
                    setShowSearchDropdown(true);
                } catch (err) {
                    console.error('Failed to search users:', err);
                }
            } else {
                setSearchResults([]);
                setShowSearchDropdown(false);
            }
        }, 300);

        return () => clearTimeout(delayDebounceFn);
    }, [searchQuery]);

    // Handle posting
    const handleCreatePost = async () => {
        if (!postText.trim()) return;
        try {
            const res = await api.post('/posts/', { content: postText.trim() });
            setPosts(prev => [res.data, ...prev]);
            setPostText('');
        } catch (err) {
            console.error('Failed to create post:', err);
        }
    };

    // Follow author right from feed
    const handleFollowAuthor = async (userId: number) => {
        try {
            const res = await api.post(`/users/${userId}/follow/`);
            setPosts(prev => prev.map(p => {
                if (p.userId === userId) {
                    return { ...p, isFollowingAuthor: res.data.isFollowing };
                }
                return p;
            }));
            
            // Re-fetch notifications to see if follow notification was generated
            const notifRes = await api.get('/notifications/');
            setNotifications(notifRes.data);
        } catch (err) {
            console.error('Failed to follow author:', err);
        }
    };

    // Toggle post reactions (Facebook style)
    const handleReactPost = async (postId: string, reactionType: string | null) => {
        try {
            const res = await api.post(`/posts/${postId}/react/`, { reaction_type: reactionType });
            setPosts(prev => prev.map(p => p.id === postId ? res.data : p));
        } catch (err) {
            console.error('Failed to react:', err);
        }
    };

    // Comment management
    const handleAddComment = async (postId: string) => {
        const text = commentTexts[postId] || '';
        if (!text.trim()) return;
        try {
            const res = await api.post(`/posts/${postId}/comments/`, { text: text.trim() });
            setPosts(prev => prev.map(p => p.id === postId ? res.data : p));
            setCommentTexts(prev => ({ ...prev, [postId]: '' }));
        } catch (err) {
            console.error('Failed to add comment:', err);
        }
    };

    const handleDeletePost = async (postId: string) => {
        if (!window.confirm('Are you sure you want to delete this post?')) return;
        try {
            await api.delete(`/posts/${postId}/`);
            setPosts(prev => prev.filter(p => p.id !== postId));
        } catch (err) {
            console.error('Failed to delete post:', err);
        }
    };

    const handleSavePostEdit = async (postId: string) => {
        if (!editingPostText.trim()) return;
        try {
            const res = await api.put(`/posts/${postId}/`, { content: editingPostText.trim() });
            setPosts(prev => prev.map(p => p.id === postId ? res.data : p));
            setEditingPostId(null);
        } catch (err) {
            console.error('Failed to save post edit:', err);
        }
    };

    const handleLikeComment = async (commentId: string) => {
        try {
            const res = await api.post(`/comments/${commentId}/like/`);
            setPosts(prev => prev.map(p => {
                const hasComment = p.comments.some(c => c.id === commentId);
                return hasComment ? res.data : p;
            }));
        } catch (err) {
            console.error('Failed to like comment:', err);
        }
    };

    const handleDeleteComment = async (commentId: string) => {
        if (!window.confirm('Delete comment?')) return;
        try {
            const res = await api.delete(`/comments/${commentId}/`);
            setPosts(prev => prev.map(p => {
                const hasComment = p.comments.some(c => c.id === commentId);
                return hasComment ? res.data : p;
            }));
        } catch (err) {
            console.error('Failed to delete comment:', err);
        }
    };

    const handleSaveCommentEdit = async (commentId: string) => {
        if (!editingCommentText.trim()) return;
        try {
            const res = await api.put(`/comments/${commentId}/`, { text: editingCommentText.trim() });
            setPosts(prev => prev.map(p => {
                const hasComment = p.comments.some(c => c.id === commentId);
                return hasComment ? res.data : p;
            }));
            setEditingCommentId(null);
        } catch (err) {
            console.error('Failed to edit comment:', err);
        }
    };

    // Toggle Notifications dropdown
    const handleToggleNotifications = async () => {
        const nextState = !showNotificationsDropdown;
        setShowNotificationsDropdown(nextState);
        
        if (nextState) {
            // Mark all read on open
            try {
                await api.post('/notifications/mark-read/');
                setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
            } catch (err) {
                console.error('Failed to mark read:', err);
            }
        }
    };

    const handleLogout = () => {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user_role');
        localStorage.removeItem('user_name');
        localStorage.removeItem('profile_picture');
        localStorage.removeItem('user_id');
        navigate('/login');
    };

    const unreadCount = notifications.filter(n => !n.isRead).length;

    return (
        <div className="bg-[#06060b] text-[#F0F0F8] font-body-base antialiased min-h-screen flex flex-col">
            <style>{`
                .glass-popover {
                    background: rgba(25, 27, 35, 0.95);
                    backdrop-filter: blur(20px);
                    -webkit-backdrop-filter: blur(20px);
                    border: 1px solid rgba(66, 70, 84, 0.6);
                    box-shadow: 0 10px 40px 0 rgba(0, 0, 0, 0.6);
                }
                .reaction-popover {
                    background: rgba(28, 31, 43, 0.95);
                    backdrop-filter: blur(15px);
                    border: 1px solid rgba(66, 70, 84, 0.5);
                    box-shadow: 0 8px 30px 0 rgba(0, 0, 0, 0.5);
                }
                .dropdown-item:hover {
                    background: rgba(43, 108, 238, 0.15);
                }
            `}</style>

            {/* Header */}
            <header className="bg-[#06060b]/80 backdrop-blur-md sticky top-0 z-50 border-b border-white/[0.06]/50 shadow-sm">
                <div className="flex justify-between items-center h-16 px-6 max-w-[1280px] mx-auto w-full">
                    
                    {/* Back Button */}
                    <div className="flex items-center gap-4">
                        <button onClick={() => navigate('/dashboard')} className="flex items-center text-[#8888A0] hover:text-[#2b6cee] transition-colors gap-2 text-sm font-medium">
                            <span className="material-symbols-outlined text-sm">arrow_back</span>
                            <span>Back to Dashboard</span>
                        </button>
                    </div>

                    {/* Live Search Bar */}
                    <div className="flex-grow max-w-md mx-6 relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8888A0] material-symbols-outlined text-lg">search</span>
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onFocus={() => setShowSearchDropdown(true)}
                            className="w-full bg-[#0d0d14] border border-white/[0.06]/50 rounded-full py-1.5 pl-10 pr-4 text-xs text-white placeholder-[#8c90a0] focus:ring-1 focus:ring-[#6C5CE7] focus:border-transparent outline-none"
                            placeholder="Search community users..."
                        />

                        {/* Search dropdown results */}
                        {showSearchDropdown && searchResults.length > 0 && (
                            <>
                                <div className="fixed inset-0" onClick={() => setShowSearchDropdown(false)} />
                                <div className="absolute top-full left-0 right-0 mt-2 rounded-xl glass-popover z-50 max-h-60 overflow-y-auto p-1.5 space-y-1">
                                    {searchResults.map(user => (
                                        <div
                                            key={user.id}
                                            onClick={() => {
                                                navigate(`/profile/${user.id}`);
                                                setShowSearchDropdown(false);
                                                setSearchQuery('');
                                            }}
                                            className="flex items-center gap-3 p-2 rounded-lg cursor-pointer dropdown-item transition-all"
                                        >
                                            <UserAvatar
                                                url={user.userAvatar}
                                                name={user.userName}
                                                userId={user.id}
                                                className="size-8"
                                            />
                                            <div className="flex-1 text-xs">
                                                <p className="font-bold text-white">{user.userName}</p>
                                                <p className="text-[10px] text-[#8888A0]">{user.email}</p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>

                    {/* Notifications and Profile */}
                    <div className="flex items-center gap-4">
                        {/* Notifications Bell */}
                        <div className="relative">
                            <button
                                onClick={handleToggleNotifications}
                                className={`hover:text-[#F0F0F8] transition-colors p-1.5 rounded-full relative ${showNotificationsDropdown ? 'text-[#2b6cee]' : 'text-[#8888A0]'}`}
                            >
                                <span className="material-symbols-outlined text-xl">notifications</span>
                                {unreadCount > 0 && (
                                    <span className="absolute top-1.5 right-1.5 size-2 bg-red-500 rounded-full animate-pulse" />
                                )}
                            </button>

                            {/* Notifications Dropdown Window */}
                            {showNotificationsDropdown && (
                                <>
                                    <div className="fixed inset-0" onClick={() => setShowNotificationsDropdown(false)} />
                                    <div className="absolute right-0 mt-3 w-80 rounded-2xl glass-popover p-4 z-50 text-xs text-slate-300 space-y-3">
                                        <div className="flex justify-between items-center border-b border-white/[0.06]/30 pb-2">
                                            <span className="font-bold text-white text-sm">Notifications</span>
                                            {unreadCount > 0 && (
                                                <span className="bg-red-500/10 text-red-400 px-2 py-0.5 rounded-full text-[10px]">{unreadCount} New</span>
                                            )}
                                        </div>
                                        
                                        <div className="max-h-60 overflow-y-auto space-y-2">
                                            {notifications.length === 0 ? (
                                                <p className="text-center text-slate-500 py-6">No notifications yet.</p>
                                            ) : (
                                                notifications.map(notif => (
                                                    <div
                                                        key={notif.id}
                                                        onClick={() => {
                                                            if (notif.postId) navigate(`/profile/${myIdStr}`);
                                                            setShowNotificationsDropdown(false);
                                                        }}
                                                        className={`flex gap-3 p-2 rounded-lg transition-colors cursor-pointer hover:bg-[#424654]/15 ${!notif.isRead ? 'bg-[#6C5CE7]/5 border-l-2 border-[#2b6cee]' : ''}`}
                                                    >
                                                        <UserAvatar
                                                            url={notif.senderAvatar}
                                                            name={notif.senderName || 'System'}
                                                            userId={notif.id}
                                                            className="size-7"
                                                        />
                                                        <div className="flex-1 space-y-0.5">
                                                            <p className="text-[#e2e8f0] leading-normal">{notif.text}</p>
                                                            <p className="text-[9px] text-[#6e7282]">{new Date(notif.timestamp).toLocaleDateString()}</p>
                                                        </div>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* Top-Right Avatar */}
                        <UserAvatar
                            url={profilePicture}
                            name={userName}
                            userId={myIdStr}
                            className="size-9 border-2 border-white dark:border-white/[0.06]"
                            onClick={() => navigate(`/profile/${myIdStr}`)}
                            title="View Profile"
                        />
                    </div>
                </div>
            </header>

            {/* Main Section */}
            <main className="flex-1 max-w-2xl mx-auto px-4 py-8 w-full space-y-6">
                
                {/* Create Post */}
                <div className="bg-[#0d0d14] rounded-2xl border border-white/[0.06]/50 p-4 shadow-sm">
                    <div className="flex items-start gap-4">
                        <UserAvatar
                            url={profilePicture}
                            name={userName}
                            userId={myIdStr}
                            className="size-10"
                        />
                        <div className="flex-1">
                            <textarea
                                value={postText}
                                onChange={(e) => setPostText(e.target.value)}
                                className="w-full bg-[#06060b] border border-white/[0.06]/50 rounded-lg p-3 text-white placeholder-[#8c90a0] focus:border-[#6C5CE7] focus:ring-1 focus:ring-[#6C5CE7] transition-all resize-none font-body-base text-sm h-20 outline-none"
                                placeholder="Share your progress or ask a question..."
                            />
                            <div className="flex justify-end items-center mt-3">
                                <button onClick={handleCreatePost} className="bg-[#6C5CE7] hover:bg-[#6C5CE7]/90 text-white font-label-bold text-xs px-5 py-2 rounded-full transition-all shadow-[0_0_15px_rgba(43,108,238,0.4)]">
                                    Post
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Posts Feed */}
                {loading ? (
                    <div className="flex flex-col items-center gap-4 py-12 text-[#8888A0]">
                        <svg className="animate-spin h-8 w-8 text-[#2b6cee]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                        </svg>
                        <span>Loading feed...</span>
                    </div>
                ) : (
                    <div className="space-y-4">
                        {posts.length === 0 ? (
                            <div className="bg-[#0d0d14] border border-white/[0.06]/50 rounded-2xl p-12 text-center text-[#8888A0]">
                                <span className="material-symbols-outlined text-5xl text-[#2b6cee] mb-3">forum</span>
                                <p className="text-lg font-bold text-white mb-1">Welcome to the Community!</p>
                                <p className="text-sm max-w-sm mx-auto">There are no posts here yet. Be the first to share your thoughts, or search for other users to build your network!</p>
                            </div>
                        ) : (
                            posts.map(post => {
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
                                    <article key={post.id} className="bg-[#0d0d14] rounded-2xl border border-white/[0.06]/50 p-5 shadow-sm flex flex-col gap-4 relative">
                                        
                                        {/* Post Header */}
                                        <div className="flex justify-between items-start">
                                            <div className="flex gap-3 items-center">
                                                <UserAvatar
                                                    url={post.userAvatar}
                                                    name={post.userName}
                                                    userId={post.userId}
                                                    className="size-10 cursor-pointer"
                                                    onClick={() => navigate(`/profile/${post.userId}`)}
                                                />
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <h4
                                                            onClick={() => navigate(`/profile/${post.userId}`)}
                                                            className="font-bold text-white text-sm cursor-pointer hover:underline"
                                                        >
                                                            {post.userName}
                                                        </h4>
                                                        {post.userId !== Number(myIdStr) && !post.isFollowingAuthor && (
                                                            <button
                                                                onClick={() => handleFollowAuthor(post.userId)}
                                                                className="text-xs text-[#2b6cee] hover:text-blue-400 font-bold transition-colors flex items-center"
                                                            >
                                                                <span className="mx-1">•</span>
                                                                <span>Follow</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                    <p className="text-[10px] text-[#8888A0]">{new Date(post.timestamp).toLocaleDateString()}</p>
                                                </div>
                                            </div>

                                            {/* Post Option dropdown (Edit/Delete) */}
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

                                        {/* Post Content */}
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

                                        {/* Reactions Bar counts */}
                                        {totalReactions > 0 && (
                                            <div className="flex items-center gap-1.5 text-xs text-[#8888A0] pb-2 border-b border-white/[0.06]/20">
                                                <span className="flex items-center tracking-tighter text-sm">
                                                    {topReactions.join('')}
                                                </span>
                                                <span>{totalReactions} reactions</span>
                                            </div>
                                        )}

                                        {/* Post Actions Bar */}
                                        <div className="flex items-center gap-6 border-t border-white/[0.06]/30 pt-3 text-xs text-[#8888A0]">
                                            
                                            {/* Hover Trigger for Facebook Emojis */}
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

                                                {/* Facebook Hover reactions */}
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

                                        {/* Comments list */}
                                        {post.comments.length > 0 && (
                                            <div className="bg-[#06060b] rounded-xl p-3 space-y-3 mt-2">
                                                {post.comments.map(comment => (
                                                    <div key={comment.id} className="flex gap-3 text-xs text-[#8888A0] border-b border-white/[0.06]/10 pb-2 last:border-0 last:pb-0">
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

                                                            {editingCommentId !== comment.id && (
                                                                <div className="flex items-center gap-3 pt-1 text-[10px] text-[#8888A0]">
                                                                    <button
                                                                        onClick={() => handleLikeComment(comment.id)}
                                                                        className={`hover:underline ${comment.hasLiked ? 'text-[#2b6cee] font-semibold' : ''}`}
                                                                    >
                                                                        {comment.hasLiked ? 'Unlike' : 'Like'}
                                                                    </button>
                                                                    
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
                )}
            </main>
        </div>
    );
}
