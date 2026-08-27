import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import PageShell, { PageHeading } from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Card, { CardHeader } from '../components/ui/Card';
import Field from '../components/ui/Field';
import Badge from '../components/ui/Badge';
import { Segmented } from '../components/ui/Pill';
import { IconButton } from '../components/ui/Button';
import { Delete } from '../components/ui/icons';
import UserAvatar from '../components/UserAvatar';
import AIToolsPanel from '../components/AIToolsPanel';
import UserManagementPanel from '../components/UserManagementPanel';
import { fetchAvailableWords } from '../lib/signApi';
import { useMotion, useReveal } from '../lib/motion';
import { useToast } from '../components/ui/ToastStack';
import api from '../api';

/**
 * Admin: an overview, community moderation, and the two operator panels.
 *
 * Four things were wrong here beyond the palette. The page carried its own
 * `w-72` sidebar nav and its own hand-rolled logout, duplicating `SiteHeader`,
 * which already offers both — and its own Chrome-style profile dropdown whose
 * name input was `disabled readOnly` and whose only working control was the
 * avatar upload `SiteHeader` also owns. It printed a fake table footer,
 * "Showing 1 to N of M posts", above a table that has no pagination. Its
 * vocabulary tile was seeded with `totalSigns: 9`, a literal the backend still
 * returns while the animator serves ~2,000 words; the count comes from
 * `fetchAvailableWords` now, and the tile is simply absent until it answers
 * rather than showing a number that is wrong. And the role breakdown was
 * fetched on every load and never drawn — it is on the page now.
 *
 * The tab lives in `?tab=`, so a view of the admin area is a URL you can send
 * to another admin.
 */
type Tab = 'dashboard' | 'ai-tools' | 'user-management';

const TABS: { value: Tab; label: string }[] = [
    { value: 'dashboard', label: 'Overview' },
    { value: 'user-management', label: 'Users' },
    { value: 'ai-tools', label: 'AI & data' },
];

interface Post {
    id: number;
    userId: string;
    userName: string;
    userAvatar: string;
    content: string;
    timestamp: string;
    reactions: Record<string, number>;
    comments: unknown[];
}

const REACTIONS = ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry'] as const;

const sumReactions = (p: Post) =>
    REACTIONS.reduce((n, k) => n + (p.reactions?.[k] || 0), 0);

function Th({ children }: { children: React.ReactNode }) {
    return (
        <th className="p-4 text-micro font-semibold uppercase tracking-wider text-ink-faint">
            {children}
        </th>
    );
}

/**
 * A number, or an em dash while it is unknown.
 *
 * A stat tile that shows `0` before its request lands reads as a real zero, so
 * an admin sees "no users" on every load. `undefined` is drawn as `—`.
 */
function Stat({ label, value }: { label: string; value?: number }) {
    return (
        <Card>
            <p className="text-micro font-semibold uppercase tracking-wider text-ink-faint">
                {label}
            </p>
            <p className="mt-2 text-hero font-semibold tracking-tight text-ink nums">
                {value === undefined ? '—' : value}
            </p>
        </Card>
    );
}
export default function AdminDashboard() {
    const myId = localStorage.getItem('user_id') || '';
    const [params, setParams] = useSearchParams();
    const { fadeUp, stagger } = useMotion();
    const { toast } = useToast();
    const statsReveal = useReveal<HTMLDivElement>({ amount: 0.1 });
    const moderationReveal = useReveal<HTMLDivElement>({ amount: 0.1 });

    const param = params.get('tab');
    const tab: Tab =
        param === 'ai-tools' || param === 'user-management' ? param : 'dashboard';

    const [adminName, setAdminName] = useState(localStorage.getItem('user_name') || 'Admin');
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [stats, setStats] = useState<{
        totalUsers: number;
        activeUsers: number;
        studentUsers: number;
        teacherUsers: number;
        adminUsers: number;
        totalPosts: number;
    } | null>(null);
    /* null until the animator answers. The backend reports a hard-coded 9, so
       printing its number would be a lie either way. */
    const [signCount, setSignCount] = useState<number | null>(null);
    const [posts, setPosts] = useState<Post[]>([]);
    const [query, setQuery] = useState('');

    useEffect(() => {
        api.get('/admin/stats/')
            .then((res) =>
                setStats({
                    totalUsers: res.data.total_users,
                    activeUsers: res.data.active_users,
                    studentUsers: res.data.student_users,
                    teacherUsers: res.data.teacher_users,
                    adminUsers: res.data.admin_users,
                    totalPosts: res.data.total_posts,
                }),
            )
            .catch(() => setStats(null));

        api.get('/posts/')
            .then((res) => setPosts(res.data))
            .catch(() => setPosts([]));

        if (myId) {
            api.get(`/users/${myId}/profile/`)
                .then((res) => {
                    setAdminName(res.data.userName);
                    setIsSuperAdmin(Boolean(res.data.isSuperUser));
                    localStorage.setItem('user_name', res.data.userName);
                    localStorage.setItem('profile_picture', res.data.userAvatar);
                })
                .catch(() => {
                    /* The header still shows the cached name. */
                });
        }
    }, [myId]);

    useEffect(() => {
        const ac = new AbortController();
        fetchAvailableWords({ signal: ac.signal })
            .then((res) => setSignCount(res.counts?.total ?? res.words?.length ?? null))
            .catch(() => setSignCount(null));
        return () => ac.abort();
    }, []);

    const deletePost = async (id: number) => {
        if (!confirm('Delete this community post? This cannot be undone.')) return;
        try {
            await api.delete(`/posts/${id}/`);
            setPosts((prev) => prev.filter((p) => p.id !== id));
            const res = await api.get('/admin/stats/');
            setStats((prev) => (prev ? { ...prev, totalPosts: res.data.total_posts } : prev));
        } catch {
            toast({
                title: 'Post not deleted',
                message: 'Nothing was changed. Try again when the server is available.',
                tone: 'error',
            });
        }
    };

    const q = query.trim().toLowerCase();
    const shown = q
        ? posts.filter(
              (p) =>
                  p.userName.toLowerCase().includes(q) || p.content.toLowerCase().includes(q),
          )
        : posts;

    return (
        <PageShell contained background={<AuroraBackground />}>
            <motion.div initial="hidden" animate="show" variants={stagger}>
                <motion.div variants={fadeUp}>
                    <PageHeading
                        title="Admin"
                        subtitle={`Signed in as ${adminName}${isSuperAdmin ? ' · super admin' : ''}.`}
                        action={
                            <Segmented
                                options={TABS}
                                value={tab}
                                onChange={(v) => setParams(v === 'dashboard' ? {} : { tab: v })}
                                label="Admin section"
                            />
                        }
                    />
                </motion.div>
                {tab === 'ai-tools' ? (
                    <motion.div variants={fadeUp}>
                        <AIToolsPanel />
                    </motion.div>
                ) : tab === 'user-management' ? (
                    <motion.div variants={fadeUp}>
                        <UserManagementPanel />
                    </motion.div>
                ) : (
                    <>
                        <motion.div
                            {...statsReveal}
                            variants={fadeUp}
                            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
                        >
                            <Stat label="Registered users" value={stats?.totalUsers} />
                            <Stat label="Active users" value={stats?.activeUsers} />
                            <Stat label="Community posts" value={stats?.totalPosts} />
                            {signCount !== null && (
                                <Stat label="Signs the animator can render" value={signCount} />
                            )}
                        </motion.div>

                        <motion.div
                            {...moderationReveal}
                            variants={fadeUp}
                            className="mt-4"
                        >
                            <Card>
                                <CardHeader
                                    title="Accounts by role"
                                    subtitle="From /admin/stats/, counted at page load."
                                />
                                <div className="mt-4 flex flex-wrap gap-2">
                                    <Badge tone="accent">Students {stats?.studentUsers ?? '—'}</Badge>
                                    <Badge tone="neutral">Teachers {stats?.teacherUsers ?? '—'}</Badge>
                                    <Badge tone="warn">Admins {stats?.adminUsers ?? '—'}</Badge>
                                </div>
                            </Card>
                        </motion.div>

                        <motion.div variants={fadeUp} className="mt-4">
                            <Card padding="none">
                                <div className="flex flex-wrap items-end justify-between gap-4 p-5 sm:p-6">
                                    <div className="min-w-0">
                                        <h2 className="text-headline-section font-semibold tracking-tight text-ink">
                                            Community moderation
                                        </h2>
                                        <p className="mt-1 text-body-sm text-ink-3">
                                            {shown.length} of {posts.length} posts shown. Deleting
                                            one removes it for everybody.
                                        </p>
                                    </div>
                                    <Field
                                        label="Search posts"
                                        type="search"
                                        value={query}
                                        onChange={(e) => setQuery(e.target.value)}
                                        placeholder="Author or content"
                                        className="w-full sm:w-64"
                                    />
                                </div>
                                <div className="overflow-x-auto border-t border-line">
                                    <table className="w-full text-left">
                                        <thead>
                                            <tr className="border-b border-line bg-surface-hover">
                                                <Th>Author</Th>
                                                <Th>Post</Th>
                                                <Th>Reactions</Th>
                                                <Th>Comments</Th>
                                                <th className="p-4 text-end text-micro font-semibold uppercase tracking-wider text-ink-faint">
                                                    <span className="sr-only">Actions</span>
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {shown.map((post) => (
                                                <tr
                                                    key={post.id}
                                                    className="border-b border-line last:border-0 transition-colors duration-200 hover:bg-surface-hover"
                                                >
                                                    <td className="p-4">
                                                        <div className="flex items-center gap-3">
                                                            <UserAvatar
                                                                url={post.userAvatar}
                                                                name={post.userName}
                                                                userId={post.userId}
                                                                className="size-9 shrink-0"
                                                            />
                                                            <span className="truncate text-body-sm font-medium text-ink">
                                                                {post.userName}
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="max-w-md p-4">
                                                        <p className="line-clamp-2 text-body-sm text-ink-3">
                                                            {post.content}
                                                        </p>
                                                    </td>
                                                    <td className="p-4 text-body-sm text-ink-3 nums">
                                                        {sumReactions(post)}
                                                    </td>
                                                    <td className="p-4 text-body-sm text-ink-3 nums">
                                                        {post.comments?.length || 0}
                                                    </td>
                                                    <td className="p-4 text-end">
                                                        <IconButton
                                                            label={`Delete post by ${post.userName}`}
                                                            variant="ghost"
                                                            onClick={() => deletePost(post.id)}
                                                        >
                                                            <Delete
                                                                aria-hidden="true"
                                                                className="size-4"
                                                            />
                                                        </IconButton>
                                                    </td>
                                                </tr>
                                            ))}
                                            {shown.length === 0 && (
                                                <tr>
                                                    <td
                                                        colSpan={5}
                                                        className="p-8 text-center text-body-sm text-ink-3"
                                                    >
                                                        {posts.length === 0
                                                            ? 'No community posts yet.'
                                                            : 'No post matches that search.'}
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </Card>
                        </motion.div>
                    </>
                )}
            </motion.div>
        </PageShell>
    );
}
