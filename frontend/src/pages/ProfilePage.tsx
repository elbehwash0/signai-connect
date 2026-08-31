import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import PageShell from '../components/ui/PageShell';
import Card from '../components/ui/Card';
import GlowCard from '../components/ui/GlowCard';
import Button, { ButtonLink } from '../components/ui/Button';
import Field, { TextArea } from '../components/ui/Field';
import Badge from '../components/ui/Badge';
import Drawer from '../components/ui/Drawer';
import { ArrowBack, Forum, PostAdd } from '../components/ui/icons';
import UserAvatar from '../components/UserAvatar';
import { PostMenu, REACTIONS, ReactionControl, when } from '../components/PostActions';
import api from '../api';
import { writeSession } from '../lib/session';

/**
 * One person: their details, and the posts they wrote.
 *
 * The reaction picker here had the same mouse-only defect as the community feed
 * — `onMouseEnter` was the only way to see the six reactions that are not `like`
 * — and the same fix: a toggle button with a popover that opens on click and
 * closes on Escape. The post menu was a `<div onClick>` behind a `fixed inset-0`
 * click-catcher; it is a menu of buttons now.
 *
 * Two things the old page showed have gone because they were not true. The three
 * preset avatars were `lh3.googleusercontent.com` URLs — someone else's images,
 * hotlinked, which would have been written into this user's profile as their
 * picture. Uploading a file still works and is the only way offered. And the
 * page carried its own sticky header with a back button and the title "User
 * Profile" above `SiteHeader`, which is already on every route.
 *
 * `handleFollowToggle` reads `isFollowing` and `followersCount` back out of the
 * server's reply rather than guessing, so the count on screen is the count the
 * server holds.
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

const ROLE_LABEL: Record<string, string> = {
    STUDENT: 'Learner',
    TEACHER: 'Teacher',
    ADMIN: 'Admin',
};

/** The API's own message when it has one; a plain sentence when it does not. */
function reason(err: unknown, fallback: string) {
    const data = (err as { response?: { data?: { error?: string; detail?: string } } }).response
        ?.data;
    return data?.error || data?.detail || fallback;
}
export default function ProfilePage() {
    const { userId } = useParams<{ userId: string }>();
    const myIdStr = localStorage.getItem('user_id') || '';
    const myId = Number(myIdStr);
    const isMe = myIdStr === userId;

    const [profile, setProfile] = useState<UserProfile | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const [editing, setEditing] = useState(false);
    const [form, setForm] = useState({ firstName: '', lastName: '', avatar: '' });
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');

    const [commentDraft, setCommentDraft] = useState<Record<string, string>>({});
    const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
    const [editingPost, setEditingPost] = useState<{ id: string; text: string } | null>(null);
    const [editingComment, setEditingComment] = useState<{ id: string; text: string } | null>(null);

    const load = useCallback(() => {
        setLoading(true);
        api.get(`/users/${userId}/profile/`)
            .then((res) => {
                setProfile(res.data);
                setForm({
                    firstName: res.data.firstName,
                    lastName: res.data.lastName,
                    avatar: res.data.userAvatar,
                });
                setError('');
            })
            .catch((err) => setError(reason(err, 'This profile could not be loaded.')))
            .finally(() => setLoading(false));
    }, [userId]);

    useEffect(load, [load]);

    const toggleFollow = async () => {
        try {
            const res = await api.post(`/users/${userId}/follow/`);
            setProfile((prev) =>
                prev
                    ? {
                          ...prev,
                          isFollowing: res.data.isFollowing,
                          followersCount: res.data.followersCount,
                      }
                    : prev,
            );
        } catch {
            /* The button stays as it was; nothing on the server changed. */
        }
    };

    const saveProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setSaveError('');
        try {
            const body: Record<string, string> = {
                first_name: form.firstName,
                last_name: form.lastName,
            };
            /* Only when a new file was actually picked.

               `form.avatar` is seeded with the absolute URL of the photo already
               on the server, and this used to post that back on every save. The
               server saw a string starting `http` and fetched its own file over
               the network to store a *second* copy of it — which is why
               `backend/media/profile_pics/` accumulated fourteen
               `user_2_avatar*.jpg` for a single upload. A `data:` URL is the only
               thing in this field that is ever new. */
            if (form.avatar.startsWith('data:image')) body.profile_picture = form.avatar;

            const res = await api.put('/users/update-profile/', body);
            /* Not `localStorage.setItem`: that updates storage without telling
               this tab, so the header and the admin table kept rendering the old
               name until a reload. */
            writeSession({
                user_name: res.data.full_name,
                profile_picture: res.data.profile_picture,
            });
            setProfile((prev) =>
                prev
                    ? {
                          ...prev,
                          userName: res.data.full_name,
                          firstName: res.data.first_name,
                          lastName: res.data.last_name,
                          userAvatar: res.data.profile_picture,
                      }
                    : prev,
            );
            setForm((f) => ({ ...f, avatar: res.data.profile_picture || '' }));
            setEditing(false);
        } catch (err) {
            setSaveError(reason(err, 'The profile could not be saved. Nothing was changed.'));
        } finally {
            setSaving(false);
        }
    };

    /* The upload is read in the browser and sent as a data URL, which is what
       `/users/update-profile/` accepts for `profile_picture`. */
    const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onloadend = () => setForm((f) => ({ ...f, avatar: String(reader.result) }));
        reader.readAsDataURL(file);
    };

    const patchPost = (data: Post) =>
        setProfile((prev) =>
            prev ? { ...prev, posts: prev.posts.map((p) => (p.id === data.id ? data : p)) } : prev,
        );

    /* Comment mutations answer with the whole post but not with its id, so the
       post is found by the comment it contains. */
    const patchPostHolding = (commentId: string, data: Post) =>
        setProfile((prev) =>
            prev
                ? {
                      ...prev,
                      posts: prev.posts.map((p) =>
                          p.comments.some((c) => c.id === commentId) ? data : p,
                      ),
                  }
                : prev,
        );

    const react = async (postId: string, type: string | null) => {
        try {
            const res = await api.post(`/posts/${postId}/react/`, { reaction_type: type });
            patchPost(res.data);
        } catch {
            /* The counts on screen are still the server's last word. */
        }
    };

    const addComment = async (postId: string) => {
        const text = (commentDraft[postId] || '').trim();
        if (!text) return;
        try {
            const res = await api.post(`/posts/${postId}/comments/`, { text });
            patchPost(res.data);
            setCommentDraft((prev) => ({ ...prev, [postId]: '' }));
        } catch {
            /* The text stays in the box so it is not lost. */
        }
    };

    const savePost = async () => {
        if (!editingPost) return;
        const content = editingPost.text.trim();
        if (!content) return;
        try {
            const res = await api.put(`/posts/${editingPost.id}/`, { content });
            patchPost(res.data);
            setEditingPost(null);
        } catch {
            /* The drawer stays open with the text still in it. */
        }
    };

    const removePost = async (postId: string) => {
        if (!window.confirm('Delete this post? This cannot be undone.')) return;
        try {
            await api.delete(`/posts/${postId}/`);
            setProfile((prev) =>
                prev
                    ? {
                          ...prev,
                          posts: prev.posts.filter((p) => p.id !== postId),
                          postsCount: Math.max(0, prev.postsCount - 1),
                      }
                    : prev,
            );
        } catch {
            /* Nothing removed, so the post stays on the page. */
        }
    };

    const likeComment = async (commentId: string) => {
        try {
            const res = await api.post(`/comments/${commentId}/like/`);
            patchPostHolding(commentId, res.data);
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
            patchPostHolding(editingComment.id, res.data);
            setEditingComment(null);
        } catch {
            /* Keep the editor open. */
        }
    };

    const removeComment = async (commentId: string, postId: string) => {
        if (!window.confirm('Delete this comment?')) return;
        try {
            await api.delete(`/comments/${commentId}/`);
            setProfile((prev) =>
                prev
                    ? {
                          ...prev,
                          posts: prev.posts.map((p) =>
                              p.id === postId
                                  ? { ...p, comments: p.comments.filter((c) => c.id !== commentId) }
                                  : p,
                          ),
                      }
                    : prev,
            );
        } catch {
            /* Nothing removed. */
        }
    };
    /*
     * The three branches below all put a single `<div data-reveal-watch>` as
     * `PageShell`'s first child, and that is deliberate rather than tidy.
     *
     * React reconciles by position, so a `div` in the same slot across all three
     * renders is the *same DOM node* — the loading card is replaced by the profile
     * inside a box that never unmounts. That box is what the route reveal can arm
     * a `MutationObserver` on at attach time. Before this, the page returned a
     * lone `<Card>` while it fetched, so by the time anything worth animating
     * existed the reveal had finished and moved on: the whole profile popped in
     * flat, which is the one page on the site where that was still visible.
     */
    if (loading) {
        return (
            <PageShell contained>
                <div data-reveal-watch>
                    <Card>
                        <p role="status" className="text-body-sm text-ink-3">
                            Loading the profile…
                        </p>
                    </Card>
                </div>
            </PageShell>
        );
    }

    if (error || !profile) {
        return (
            <PageShell contained>
                <div data-reveal-watch>
                    <Card className="text-center">
                        <p className="text-headline-section font-semibold tracking-tight text-ink">
                            {error || 'Profile not found'}
                        </p>
                        <div className="mt-4 flex flex-wrap justify-center gap-3">
                            <Button variant="outline" onClick={load}>
                                Try again
                            </Button>
                            <ButtonLink to="/community" variant="ghost">
                                <ArrowBack aria-hidden="true" className="size-4" />
                                Back to the community
                            </ButtonLink>
                        </div>
                    </Card>
                </div>
            </PageShell>
        );
    }

    return (
        <PageShell contained>
            {/* Plain boxes — `lib/routeReveal` is the only reveal driver on this
                page, as on every other. The mount stagger this used to run wrote
                inline `opacity`, which is what made the walk skip these blocks. */}
            <div data-reveal-watch>
                {/* The identity card is the only glowing card here. It is the
                    page's subject; the posts under it are a feed, and a feed of
                    glowing cards would read as a theme rather than as emphasis. */}
                <div>
                    <GlowCard
                        radius={16}
                        inner="flex flex-col items-center gap-5 p-5 sm:flex-row sm:items-start sm:p-6"
                    >
                        <UserAvatar
                            url={profile.userAvatar}
                            name={profile.userName}
                            userId={profile.id}
                            className="size-20 shrink-0 text-hero"
                        />
                        <div className="min-w-0 flex-1 text-center sm:text-start">
                            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                                <h1 className="text-hero-lg font-semibold tracking-tight text-ink">
                                    {profile.userName}
                                </h1>
                                <Badge tone="neutral">
                                    {ROLE_LABEL[profile.role] || profile.role}
                                </Badge>
                            </div>
                            {isMe && (
                                <p className="mt-1 text-body-sm text-ink-3">{profile.email}</p>
                            )}
                            <dl className="mt-3 flex flex-wrap justify-center gap-6 sm:justify-start">
                                {[
                                    { label: 'Posts', value: profile.postsCount },
                                    { label: 'Followers', value: profile.followersCount },
                                    { label: 'Following', value: profile.followingCount },
                                ].map((s) => (
                                    <div key={s.label}>
                                        <dt className="text-micro font-semibold uppercase tracking-wider text-ink-faint">
                                            {s.label}
                                        </dt>
                                        <dd className="text-hero font-semibold tracking-tight text-ink nums">
                                            {s.value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                        <div className="shrink-0">
                            {isMe ? (
                                <Button variant="outline" onClick={() => setEditing(true)}>
                                    Edit profile
                                </Button>
                            ) : (
                                <Button
                                    variant={profile.isFollowing ? 'subtle' : 'primary'}
                                    onClick={toggleFollow}
                                >
                                    {profile.isFollowing ? 'Following' : 'Follow'}
                                </Button>
                            )}
                        </div>
                    </GlowCard>
                </div>

                <h2 className="mt-6 text-headline-section font-semibold tracking-tight text-ink">
                    {isMe ? 'Your posts' : `Posts by ${profile.userName}`}
                </h2>

                <div className="mt-4 flex flex-col gap-4">
                    {profile.posts.length === 0 && (
                        <Card className="text-center">
                            <PostAdd aria-hidden="true" className="mx-auto size-6 text-ink-faint" />
                            <p className="mt-3 text-body-base text-ink-3">
                                {isMe
                                    ? 'You have not posted yet. The community page is where posts are written.'
                                    : 'Nothing posted yet.'}
                            </p>
                            {isMe && (
                                <div className="mt-4">
                                    <ButtonLink to="/community" variant="outline">
                                        Go to the community
                                    </ButtonLink>
                                </div>
                            )}
                        </Card>
                    )}

                    {profile.posts.map((post) => {
                        const mine = post.userId === myId;
                        const total = Object.values(post.reactions || {}).reduce(
                            (n, v) => n + (v || 0),
                            0,
                        );
                        const shown = REACTIONS.filter((r) => (post.reactions?.[r.type] || 0) > 0);
                        const commentsOpen = Boolean(openComments[post.id]);

                        return (
                            <Card key={post.id} className="flex flex-col gap-4">
                                <div className="flex items-start gap-3">
                                    <UserAvatar
                                        url={post.userAvatar}
                                        name={post.userName}
                                        userId={post.userId}
                                        className="size-10 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <Link
                                            to={`/profile/${post.userId}`}
                                            className="block truncate text-label-bold text-ink hover:underline"
                                        >
                                            {post.userName}
                                        </Link>
                                        <p className="text-micro text-ink-faint">
                                            {when(post.timestamp)}
                                        </p>
                                    </div>
                                    {mine && (
                                        <PostMenu
                                            onEdit={() =>
                                                setEditingPost({ id: post.id, text: post.content })
                                            }
                                            onDelete={() => removePost(post.id)}
                                        />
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
                                        {post.comments.map((c) => (
                                            <div key={c.id} className="flex items-start gap-3">
                                                <UserAvatar
                                                    url={c.userAvatar}
                                                    name={c.userName}
                                                    userId={c.userId}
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
                                                        {c.userId === myId && (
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
                                                                        removeComment(c.id, post.id)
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
                                        ))}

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
                open={editing}
                onClose={() => setEditing(false)}
                title="Edit profile"
                footer={
                    <Button
                        type="submit"
                        form="edit-profile"
                        variant="primary"
                        className="w-full"
                        disabled={saving}
                    >
                        {saving ? 'Saving…' : 'Save changes'}
                    </Button>
                }
            >
                <form id="edit-profile" onSubmit={saveProfile} className="flex flex-col gap-4">
                    <div className="flex items-center gap-4">
                        <UserAvatar
                            url={form.avatar}
                            name={profile.userName}
                            userId={profile.id}
                            className="size-16 shrink-0"
                        />
                        <label className="cursor-pointer text-body-sm font-medium text-accent hover:underline">
                            Choose a picture
                            <input
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                onChange={pickFile}
                            />
                        </label>
                    </div>
                    <Field
                        label="First name"
                        required
                        value={form.firstName}
                        onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
                    />
                    <Field
                        label="Last name"
                        required
                        value={form.lastName}
                        onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
                        error={saveError || undefined}
                    />
                </form>
            </Drawer>

            <Drawer
                open={editingPost !== null}
                onClose={() => setEditingPost(null)}
                title="Edit post"
                footer={
                    <Button
                        variant="primary"
                        className="w-full"
                        disabled={!editingPost?.text.trim()}
                        onClick={savePost}
                    >
                        Save changes
                    </Button>
                }
            >
                <TextArea
                    label="Post"
                    rows={6}
                    value={editingPost?.text || ''}
                    onChange={(e) =>
                        setEditingPost((prev) => (prev ? { ...prev, text: e.target.value } : prev))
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
