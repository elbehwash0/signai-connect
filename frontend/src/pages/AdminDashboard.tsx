import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import PageShell, { PageHeading } from '../components/ui/PageShell';
import Card, { CardHeader } from '../components/ui/Card';
import Field from '../components/ui/Field';
import Badge from '../components/ui/Badge';
import FluidTabs, { tabIds } from '../components/ui/FluidTabs';
import { IconButton } from '../components/ui/Button';
import { Delete } from '../components/ui/icons';
import UserAvatar from '../components/UserAvatar';
import AIToolsPanel from '../components/AIToolsPanel';
import UserManagementPanel from '../components/UserManagementPanel';
import { fetchAvailableWords } from '../lib/signApi';
import { writeSession } from '../lib/session';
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

/**
 * Prefix for the tab/panel id pairs, so both halves derive the same two ids.
 *
 * These three are a genuine `tablist`: selecting one *replaces* the region below
 * with a different one. That is why this page uses `FluidTabs` where the
 * dictionary's availability filter — which narrows a list in place — keeps
 * `Segmented`'s `aria-pressed`. Announcing a filter as a tab promises a panel
 * relationship that is not there.
 */
const ID_BASE = 'admin';

/**
 * The panel half of the tablist.
 *
 * One wrapper whose ids follow the selection, rather than three wrappers with two
 * of them empty: only the selected branch is rendered, so only one panel exists
 * at a time and the APG asks nothing more than that.
 *
 * `tabIndex={-1}` makes it focusable without adding a tab stop, which is what
 * lets a reader who follows `aria-controls` from the tab actually land in the
 * region — the first thing inside is often a heading or a statistic, not a
 * control. `outline-none` for the same reason `<main>` has it: a `tabindex="-1"`
 * container also takes focus when a pointer presses inert text inside it, and a
 * ring around the whole page on an ordinary click is not information.
 */
function Panel({ value, children }: { value: Tab; children: React.ReactNode }) {
    const { tabId, panelId } = tabIds(ID_BASE, value);
    return (
        <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabId}
            tabIndex={-1}
            className="outline-none"
        >
            {children}
        </div>
    );
}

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
    const { toast } = useToast();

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
                    /* writeSession rather than two setItem calls: it dispatches
                       the session-change event, so the header picks up a rename
                       without a reload, and it coerces a missing avatar to '' —
                       `setItem(k, undefined)` stored the string "undefined",
                       which then rendered as a broken image. */
                    writeSession({
                        user_name: res.data.userName,
                        profile_picture: res.data.userAvatar,
                    });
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
        <PageShell contained>
            {/* No wrapper stagger and no scroll wrappers. `lib/routeReveal` walks
                this page like every other one: the heading and the statistics
                arrive with the route, the table below the fold arrives when it is
                scrolled to. The mount stagger that used to be here wrote inline
                `opacity` onto each block, which is precisely what makes the walk
                skip an element — so the admin page animated twice and blurred
                never. */}
            <PageHeading
                title="Admin"
                subtitle={`Signed in as ${adminName}${isSuperAdmin ? ' · super admin' : ''}.`}
                action={
                    <FluidTabs
                        tabs={TABS}
                        value={tab}
                        onChange={(v) => setParams(v === 'dashboard' ? {} : { tab: v })}
                        label="Admin section"
                        idBase={ID_BASE}
                    />
                }
            />
            <Panel value={tab}>
                {tab === 'ai-tools' ? (
                    <AIToolsPanel />
                ) : tab === 'user-management' ? (
                    <UserManagementPanel />
                ) : (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <Stat label="Registered users" value={stats?.totalUsers} />
                            <Stat label="Active users" value={stats?.activeUsers} />
                            <Stat label="Community posts" value={stats?.totalPosts} />
                            {signCount !== null && (
                                <Stat label="Signs the animator can render" value={signCount} />
                            )}
                        </div>

                        <div className="mt-4">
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
                        </div>

                        <div className="mt-4">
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
                                        {/* `data-reveal-watch`: the posts are fetched, so at the
                                            instant the route reveal walks this page the only row
                                            here is the empty state — and `<table>` is a walk stop
                                            anyway, so the rows arrived flat while every other
                                            block on the page resolved out of a blur. Watched, they
                                            arrive row by row, and the same applies to filtering by
                                            the search field above. */}
                                        <tbody data-reveal-watch>
                                            {shown.map((post) => (
                                                <tr
                                                    key={post.id}
                                                    /* Fade and lift, no blur. A `filter` on a table
                                                       row makes it a stacking context and re-
                                                       rasterises a box whose borders are collapsed
                                                       with its neighbours', which is a lot of risk
                                                       for a radius nobody reads on a 56px row. */
                                                    data-reveal="plain"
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
                        </div>
                    </>
                )}
            </Panel>
        </PageShell>
    );
}
