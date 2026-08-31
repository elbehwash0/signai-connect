import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import PageShell, { PageHeading } from '../components/ui/PageShell';
import Card from '../components/ui/Card';
import GlowCard from '../components/ui/GlowCard';
import Button, { IconButton, MultiStateButton, type MultiState } from '../components/ui/Button';
import Field, { TextArea } from '../components/ui/Field';
import Badge from '../components/ui/Badge';
import Drawer from '../components/ui/Drawer';
import { Notifications, Forum } from '../components/ui/icons';
import UserAvatar from '../components/UserAvatar';
import { PostMenu, REACTIONS, ReactionControl, when } from '../components/PostActions';
import { useDismiss } from '../lib/overlay';
import api from '../api';

/**
 * The community feed: posts, reactions, comments, follows, notifications.
 *
 * Three things here were not reachable without a mouse. The reaction picker
 * opened on `onMouseEnter` alone, so on a phone or a keyboard the only reaction
 * you could leave was `like`; it is a toggle button with a real popover now, and
 * it closes on Escape. The post menu (edit/delete) and the search results had the
 * same shape — a bare `<div onClick>` with no role, no key handler and no focus —
 * so a screen reader was told nothing was there. Both are buttons and links now.
 *
 * The page also carried its own sticky header with a back link, a search box and
 * an avatar that opened the profile — a second copy of `SiteHeader`, which is
 * already above it on every route. Only the search box was unique to the page, so
 * only the search box stayed. `handleLogout` went with the header; it was defined
 * and never called.
 *
 * The injected `<style>` block for `.glass-popover` is gone with the surfaces it
 * styled; `Card` and `Drawer` carry the same treatment from tokens.
 */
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
    reactions: Record<string, number>;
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

export default function CommunityPage() {
    const myIdStr = localStorage.getItem('user_id') || '';
    const myId = Number(myIdStr);

    const [posts, setPosts] = useState<Post[]>([]);
    const [notifs, setNotifs] = useState<AppNotification[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [me, setMe] = useState<{ userName: string; userAvatar: string }>({
        userName: localStorage.getItem('user_name') || 'You',
        userAvatar: localStorage.getItem('profile_picture') || '',
    });

    const [draft, setDraft] = useState('');
    const [postState, setPostState] = useState<MultiState>('idle');
    const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
    const [commentDraft, setCommentDraft] = useState<Record<string, string>>({});
    const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
    const [editingComment, setEditingComment] = useState<{ id: string; text: string } | null>(null);

    const [query, setQuery] = useState('');
    const [results, setResults] = useState<SearchUserResult[]>([]);
    const searchWrap = useRef<HTMLDivElement>(null);
    useDismiss(searchWrap, results.length > 0, () => setResults([]));

    const [bellOpen, setBellOpen] = useState(false);
    const unread = notifs.filter((n) => !n.isRead).length;

    useEffect(() => {
        let alive = true;
        Promise.all([
            api.get('/posts/'),
            api.get('/notifications/'),
            myIdStr ? api.get(`/users/${myIdStr}/profile/`) : Promise.resolve(null),
        ])
            .then(([p, n, prof]) => {
                if (!alive) return;
                setPosts(p.data);
                setNotifs(n.data);
                if (prof) setMe({ userName: prof.data.userName, userAvatar: prof.data.userAvatar });
            })
            .catch(() => {
                if (alive) setLoadError(true);
            })
            .finally(() => {
                if (alive) setLoading(false);
            });
        return () => {
            alive = false;
        };
    }, [myIdStr]);

    /* 300ms is long enough that typing a name is one request, not eight. */
    useEffect(() => {
        const q = query.trim();
        if (q.length < 2) {
            setResults([]);
            return;
        }
        const t = setTimeout(() => {
            api.get(`/users/?search=${encodeURIComponent(q)}`)
                .then((res) => setResults(res.data))
                .catch(() => setResults([]));
        }, 300);
        return () => clearTimeout(t);
    }, [query]);

    const openBell = useCallback(() => {
        setBellOpen(true);
        if (unread === 0) return;
        api.post('/notifications/mark-read/')
            .then(() => setNotifs((prev) => prev.map((n) => ({ ...n, isRead: true }))))
            .catch(() => {
                /* They stay unread and can be marked again next time. */
            });
    }, [unread]);

    const submitPost = async (e: React.FormEvent) => {
        e.preventDefault();
        const content = draft.trim();
        if (!content) return;
        setPostState('loading');
        try {
            const res = await api.post('/posts/', { content });
            setPosts((prev) => [res.data, ...prev]);
            setDraft('');
            setPostState('success');
        } catch {
            setLoadError(true);
            setPostState('error');
        }
    };

    const saveEdit = async () => {
        if (!editing) return;
        const text = editing.text.trim();
        if (!text) return;
        try {
            const res = await api.put(`/posts/${editing.id}/`, { content: text });
            setPosts((prev) => prev.map((p) => (p.id === editing.id ? res.data : p)));
            setEditing(null);
        } catch {
            /* The drawer stays open with the text still in it. */
        }
    };

    const removePost = async (id: string) => {
        if (!window.confirm('Delete this post? This cannot be undone.')) return;
        try {
            await api.delete(`/posts/${id}/`);
            setPosts((prev) => prev.filter((p) => p.id !== id));
        } catch {
            /* Nothing removed, so the post stays on the page. */
        }
    };

    const react = async (postId: string, type: string | null) => {
        try {
            const res = await api.post(`/posts/${postId}/react/`, { reaction_type: type });
            setPosts((prev) => prev.map((p) => (p.id === postId ? res.data : p)));
        } catch {
            /* The counts on screen are still the server's last word. */
        }
    };

    const addComment = async (postId: string) => {
        const text = (commentDraft[postId] || '').trim();
        if (!text) return;
        try {
            const res = await api.post(`/posts/${postId}/comments/`, { text });
            setPosts((prev) => prev.map((p) => (p.id === postId ? res.data : p)));
            setCommentDraft((prev) => ({ ...prev, [postId]: '' }));
        } catch {
            /* The text stays in the box so it is not lost. */
        }
    };

    /* Comment mutations answer with the whole post, but not with its id, so the
       post is found by the comment it contains. */
    const replacePostHolding = (commentId: string, data: Post) =>
        setPosts((prev) =>
            prev.map((p) => (p.comments.some((c) => c.id === commentId) ? data : p)),
        );

    const likeComment = async (commentId: string) => {
        try {
            const res = await api.post(`/comments/${commentId}/like/`);
            replacePostHolding(commentId, res.data);
        } catch {
            /* Nothing changed. */
        }
    };

    const saveComment = async () => {
        if (!editingComment) return;
        const text = editingComment.text.trim();
        if (!text) return;
        try {
            const res = await api.put(`/comments/${editingComment.id}/`, { text });
            replacePostHolding(editingComment.id, res.data);
            setEditingComment(null);
        } catch {
            /* Keep the editor open. */
        }
    };

    const removeComment = async (commentId: string, postId: string) => {
        if (!window.confirm('Delete this comment?')) return;
        try {
            await api.delete(`/comments/${commentId}/`);
            setPosts((prev) =>
                prev.map((p) =>
                    p.id === postId
                        ? { ...p, comments: p.comments.filter((c) => c.id !== commentId) }
                        : p,
                ),
            );
        } catch {
            /* Nothing removed. */
        }
    };

    const follow = async (userId: number) => {
        try {
            await api.post(`/users/${userId}/follow/`);
            const [p, n] = await Promise.all([api.get('/posts/'), api.get('/notifications/')]);
            setPosts(p.data);
            setNotifs(n.data);
        } catch {
            /* The button stays as it was. */
        }
    };
    return (
        <PageShell contained>
            {/* Plain boxes. The mount stagger that used to drive these three
                blocks wrote an inline `opacity` onto each one, and the reveal
                engine skips any element another animation already owns — so this
                page ran its own fade and never got the route blur.
                `lib/routeReveal` owns both halves now: the composer arrives with
                the route, the feed as it is scrolled through. */}
            <div>
                <div>
                    <PageHeading
                        title="Community"
                        subtitle="Ask about a sign, share what you are learning, follow the people who help."
                        action={
                            <div className="flex w-full items-end gap-2 sm:w-auto">
                                <div ref={searchWrap} className="relative flex-1 sm:w-64">
                                    <Field
                                        label="Find people"
                                        type="search"
                                        value={query}
                                        onChange={(e) => setQuery(e.target.value)}
                                        placeholder="Name or email"
                                    />
                                    {results.length > 0 && (
                                        <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-lg">
                                            {results.map((u) => (
                                                <li key={u.id}>
                                                    <Link
                                                        to={`/profile/${u.id}`}
                                                        onClick={() => {
                                                            setResults([]);
                                                            setQuery('');
                                                        }}
                                                        className="flex items-center gap-3 px-3 py-2 transition-colors duration-200 hover:bg-surface-hover"
                                                    >
                                                        <UserAvatar
                                                            url={u.userAvatar}
                                                            name={u.userName}
                                                            className="size-8 shrink-0"
                                                        />
                                                        <span className="min-w-0">
                                                            <span className="block truncate text-body-sm font-medium text-ink">
                                                                {u.userName}
                                                            </span>
                                                            <span className="block truncate text-micro text-ink-faint">
                                                                {u.email}
                                                            </span>
                                                        </span>
                                                    </Link>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                                <div className="relative">
                                    <IconButton
                                        label={
                                            unread > 0
                                                ? `Notifications, ${unread} unread`
                                                : 'Notifications'
                                        }
                                        /* `subtle`, not the accent hairline it used
                                           to have: that hairline is now the resting
                                           state of the swept pill, and a 44px square
                                           has no words to sweep. The unread badge is
                                           where the accent belongs on this control
                                           anyway — it is the part with news in it. */
                                        variant="subtle"
                                        onClick={openBell}
                                    >
                                        <Notifications aria-hidden="true" className="size-4" />
                                    </IconButton>
                                    {unread > 0 && (
                                        <span className="pointer-events-none absolute -end-1 -top-1 grid min-w-5 place-items-center rounded-full bg-accent px-1 text-micro font-semibold text-white nums">
                                            {unread}
                                        </span>
                                    )}
                                </div>
                            </div>
                        }
                    />
                </div>

                {/* The composer glows; the feed below it does not. That contrast is
                    the point — the one thing this page wants you to do is write,
                    and a feed of glowing posts would bury it. */}
                <div>
                    <GlowCard radius={16} inner="p-5 sm:p-6">
                        <form onSubmit={submitPost} className="flex flex-col gap-3">
                            <div className="flex items-start gap-3">
                                <UserAvatar
                                    url={me.userAvatar}
                                    name={me.userName}
                                    userId={myIdStr}
                                    className="size-10 shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                    <TextArea
                                        label="Write a post"
                                        rows={3}
                                        value={draft}
                                        onChange={(e) => setDraft(e.target.value)}
                                        placeholder="Which sign are you working on?"
                                    />
                                </div>
                            </div>
                            <div className="flex justify-end">
                                <MultiStateButton
                                    type="submit"
                                    state={postState}
                                    disabled={!draft.trim() && postState !== 'error'}
                                    loadingLabel="Posting…"
                                    successLabel="Posted"
                                    errorLabel="Retry post"
                                >
                                    Post
                                </MultiStateButton>
                            </div>
                        </form>
                    </GlowCard>
                </div>
                {/* `data-reveal-watch`: the feed is fetched, so on the frame the route
                    reveal walks the page the only child here is the "Loading the feed…"
                    card — which is why the blur landed on the composer and nothing else.
                    Marked this way, `lib/routeReveal` keeps a MutationObserver on this
                    wrapper and reveals each post as it arrives, above the fold in a
                    staggered burst and below it on scroll. */}
                <div data-reveal-watch className="mt-4 flex flex-col gap-4">
                    {loading && (
                        <Card>
                            <p className="text-body-sm text-ink-3" role="status">
                                Loading the feed…
                            </p>
                        </Card>
                    )}
                    {!loading && loadError && posts.length === 0 && (
                        <Card>
                            <p className="text-body-sm text-ink-3">
                                The feed could not be loaded. Nothing has been posted or lost — try
                                again in a moment.
                            </p>
                        </Card>
                    )}
                    {!loading && !loadError && posts.length === 0 && (
                        <Card className="text-center">
                            <Forum aria-hidden="true" className="mx-auto size-6 text-ink-faint" />
                            <p className="mt-3 text-body-base text-ink-3">
                                Nothing here yet. Yours would be the first post.
                            </p>
                        </Card>
                    )}

                    {posts.map((post) => {
                        const mine = post.userId === myId;
                        const total = Object.values(post.reactions || {}).reduce(
                            (n, v) => n + (v || 0),
                            0,
                        );
                        const shown = REACTIONS.filter((r) => (post.reactions?.[r.type] || 0) > 0);
                        const commentsOpen = Boolean(openComments[post.id]);

                        return (
                            /* `cv-auto` skips rendering a post while it is far
                               below the reader. The feed is the one unbounded list
                               in the app and the most expensive thing in it per
                               item — an avatar, a badge row, a reaction bar and a
                               comment tree each — so the twentieth post costs
                               nothing until it is approached. Safe on `<Card>`
                               specifically: the paint containment it implies clips
                               descendants, and nothing in a post is positioned
                               outside the card. See `.cv-auto` in index.css for why
                               it must never go on a `GlowCard`. */
                            <Card
                                key={post.id}
                                className="cv-auto [--cv-h:300px] flex flex-col gap-4"
                            >
                                <div className="flex items-start gap-3">
                                    <UserAvatar
                                        url={post.userAvatar}
                                        name={post.userName}
                                        userId={String(post.userId)}
                                        className="size-10 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Link
                                                to={`/profile/${post.userId}`}
                                                className="truncate text-label-bold text-ink hover:underline"
                                            >
                                                {post.userName}
                                            </Link>
                                            {post.isFollowingAuthor && (
                                                <Badge tone="neutral">Following</Badge>
                                            )}
                                        </div>
                                        <p className="text-micro text-ink-faint">
                                            {when(post.timestamp)}
                                        </p>
                                    </div>
                                    {mine ? (
                                        <PostMenu
                                            onEdit={() =>
                                                setEditing({ id: post.id, text: post.content })
                                            }
                                            onDelete={() => removePost(post.id)}
                                        />
                                    ) : (
                                        !post.isFollowingAuthor && (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => follow(post.userId)}
                                            >
                                                Follow
                                            </Button>
                                        )
                                    )}
                                </div>

                                <p className="whitespace-pre-wrap text-body-base text-ink-2">
                                    {post.content}
                                </p>

                                {shown.length > 0 && (
                                    <ul className="flex flex-wrap gap-2">
                                        {shown.map((r) => (
                                            <li
                                                key={r.type}
                                                className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-micro text-ink-3"
                                            >
                                                <span aria-hidden="true">{r.emoji}</span>
                                                <span className="sr-only">{r.label}</span>
                                                <span className="nums">
                                                    {post.reactions[r.type]}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                )}

                                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                                    <ReactionControl
                                        current={post.userReaction}
                                        total={total}
                                        onReact={(type) => react(post.id, type)}
                                    />
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-expanded={commentsOpen}
                                        onClick={() =>
                                            setOpenComments((prev) => ({
                                                ...prev,
                                                [post.id]: !prev[post.id],
                                            }))
                                        }
                                    >
                                        <Forum aria-hidden="true" className="size-4" />
                                        {post.comments.length === 0
                                            ? 'Comment'
                                            : `${post.comments.length} comment${post.comments.length === 1 ? '' : 's'}`}
                                    </Button>
                                </div>

                                {commentsOpen && (
                                    <div className="flex flex-col gap-3 border-t border-line pt-3">
                                        {post.comments.map((c) => {
                                            const isMine = c.userId === myId;
                                            return (
                                                <div key={c.id} className="flex items-start gap-3">
                                                    <UserAvatar
                                                        url={c.userAvatar}
                                                        name={c.userName}
                                                        userId={String(c.userId)}
                                                        className="size-8 shrink-0"
                                                    />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="rounded-xl bg-surface-hover px-3 py-2">
                                                            <Link
                                                                to={`/profile/${c.userId}`}
                                                                className="text-body-sm font-medium text-ink hover:underline"
                                                            >
                                                                {c.userName}
                                                            </Link>
                                                            <p className="whitespace-pre-wrap text-body-sm text-ink-3">
                                                                {c.text}
                                                            </p>
                                                        </div>
                                                        <div className="mt-1 flex flex-wrap items-center gap-1">
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                onClick={() => likeComment(c.id)}
                                                            >
                                                                <span aria-hidden="true">👍</span>
                                                                {c.hasLiked ? 'Liked' : 'Like'}
                                                                {c.likes > 0 && (
                                                                    <span className="nums text-ink-faint">
                                                                        {c.likes}
                                                                    </span>
                                                                )}
                                                            </Button>
                                                            {isMine && (
                                                                <>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() =>
                                                                            setEditingComment({
                                                                                id: c.id,
                                                                                text: c.text,
                                                                            })
                                                                        }
                                                                    >
                                                                        Edit
                                                                    </Button>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() =>
                                                                            removeComment(
                                                                                c.id,
                                                                                post.id,
                                                                            )
                                                                        }
                                                                    >
                                                                        Delete
                                                                    </Button>
                                                                </>
                                                            )}
                                                            <span className="text-micro text-ink-faint">
                                                                {when(c.timestamp)}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}

                                        <form
                                            onSubmit={(e) => {
                                                e.preventDefault();
                                                addComment(post.id);
                                            }}
                                            className="flex items-end gap-2"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <Field
                                                    label="Add a comment"
                                                    value={commentDraft[post.id] || ''}
                                                    onChange={(e) =>
                                                        setCommentDraft((prev) => ({
                                                            ...prev,
                                                            [post.id]: e.target.value,
                                                        }))
                                                    }
                                                    placeholder="Write a reply"
                                                />
                                            </div>
                                            <Button
                                                type="submit"
                                                variant="outline"
                                                disabled={!(commentDraft[post.id] || '').trim()}
                                            >
                                                Reply
                                            </Button>
                                        </form>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            </div>
            <Drawer
                open={bellOpen}
                onClose={() => setBellOpen(false)}
                title={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'}
            >
                {notifs.length === 0 ? (
                    <p className="text-body-sm text-ink-3">Nothing yet.</p>
                ) : (
                    <ul className="flex flex-col gap-3">
                        {notifs.map((n) => (
                            <li key={n.id} className="flex items-start gap-3">
                                {n.senderName ? (
                                    <UserAvatar
                                        url={n.senderAvatar || ''}
                                        name={n.senderName}
                                        className="size-8 shrink-0"
                                    />
                                ) : (
                                    <Notifications
                                        aria-hidden="true"
                                        className="mt-1 size-4 shrink-0 text-ink-faint"
                                    />
                                )}
                                <div className="min-w-0">
                                    <p className="text-body-sm text-ink-3">{n.text}</p>
                                    <p className="text-micro text-ink-faint">{when(n.timestamp)}</p>
                                </div>
                                {!n.isRead && <Badge tone="accent">New</Badge>}
                            </li>
                        ))}
                    </ul>
                )}
            </Drawer>

            <Drawer
                open={editing !== null}
                onClose={() => setEditing(null)}
                title="Edit post"
                footer={
                    <Button
                        variant="primary"
                        className="w-full"
                        disabled={!editing?.text.trim()}
                        onClick={saveEdit}
                    >
                        Save changes
                    </Button>
                }
            >
                <TextArea
                    label="Post"
                    rows={6}
                    value={editing?.text || ''}
                    onChange={(e) =>
                        setEditing((prev) => (prev ? { ...prev, text: e.target.value } : prev))
                    }
                />
            </Drawer>

            <Drawer
                open={editingComment !== null}
                onClose={() => setEditingComment(null)}
                title="Edit comment"
                footer={
                    <Button
                        variant="primary"
                        className="w-full"
                        disabled={!editingComment?.text.trim()}
                        onClick={saveComment}
                    >
                        Save changes
                    </Button>
                }
            >
                <TextArea
                    label="Comment"
                    rows={4}
                    value={editingComment?.text || ''}
                    onChange={(e) =>
                        setEditingComment((prev) =>
                            prev ? { ...prev, text: e.target.value } : prev,
                        )
                    }
                />
            </Drawer>
        </PageShell>
    );
}
