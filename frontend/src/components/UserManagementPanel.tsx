import { useCallback, useEffect, useState } from 'react';
import Card, { CardHeader } from './ui/Card';
import Button, { IconButton } from './ui/Button';
import Field, { Select } from './ui/Field';
import Badge from './ui/Badge';
import Drawer from './ui/Drawer';
import { Delete, ManageAccounts, Add } from './ui/icons';
import UserAvatar from './UserAvatar';
import { useToast } from './ui/ToastStack';
import api from '../api';

/**
 * The admin's user list: create, activate, promote, delete.
 *
 * The panel carried a `handleLogout`, an avatar-upload `handleFileChange`, a
 * `handleSelectPreset` and an `AVATARS` array of three stock Google URLs — none
 * of which were reachable, because the profile menu they belonged to is rendered
 * by `SiteHeader` and was never part of this component's markup. They are gone.
 *
 * Two other things were not true. The table footer read "Showing 1 to N of M
 * users" above a table with no pagination, so it always claimed page one of one.
 * And the row actions lived in an `opacity-0 group-hover:opacity-100` wrapper:
 * with no pointer — a keyboard, a screen reader, a touch screen — the promote and
 * delete buttons were invisible while still being focusable. They are always
 * visible now.
 *
 * `role` and `is_superuser` are two backend fields but one decision, so the form
 * offers one three-way choice and maps it, the way the API expects.
 */
interface User {
    id: string;
    first_name: string;
    last_name: string;
    email: string;
    role: string;
    is_active: boolean;
    is_superuser: boolean;
    date_joined: string;
    profile_picture?: string;
}

type RoleChoice = 'STUDENT' | 'ADMIN' | 'SUPER_ADMIN';

const roleOf = (u: User): RoleChoice =>
    u.is_superuser ? 'SUPER_ADMIN' : u.role === 'ADMIN' ? 'ADMIN' : 'STUDENT';

const ROLE_LABEL: Record<RoleChoice, string> = {
    STUDENT: 'Learner',
    ADMIN: 'Admin',
    SUPER_ADMIN: 'Super admin',
};

const ROLE_TONE: Record<RoleChoice, 'neutral' | 'accent' | 'warn'> = {
    STUDENT: 'neutral',
    ADMIN: 'accent',
    SUPER_ADMIN: 'warn',
};

/** The API's own message when it has one; a plain sentence when it does not. */
function reason(err: unknown, fallback: string) {
    const data = (err as { response?: { data?: { error?: string; detail?: string } } }).response
        ?.data;
    return data?.error || data?.detail || fallback;
}
export default function UserManagementPanel() {
    const myId = localStorage.getItem('user_id') || '';
    const { toast } = useToast();

    const [users, setUsers] = useState<User[]>([]);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [query, setQuery] = useState('');

    /* Create */
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState({
        first_name: '',
        last_name: '',
        email: '',
        password: '',
        role: 'STUDENT' as RoleChoice,
    });
    const [addError, setAddError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    /* Promote */
    const [editing, setEditing] = useState<User | null>(null);
    const [nextRole, setNextRole] = useState<RoleChoice>('STUDENT');
    const [roleError, setRoleError] = useState<string | null>(null);

    const load = useCallback(() => {
        api.get('/admin/users/')
            .then((res) => {
                setUsers(res.data);
                setLoadError(null);
            })
            .catch((err) => setLoadError(reason(err, 'The user list could not be loaded.')));
    }, []);

    useEffect(() => {
        load();
        if (!myId) return;
        api.get(`/users/${myId}/profile/`)
            .then((res) => setIsSuperAdmin(Boolean(res.data.isSuperUser)))
            .catch(() => setIsSuperAdmin(false));
    }, [load, myId]);

    const addUser = async (e: React.FormEvent) => {
        e.preventDefault();
        setAddError(null);
        setSaving(true);
        try {
            await api.post('/admin/users/create/', {
                first_name: form.first_name,
                last_name: form.last_name,
                email: form.email,
                password: form.password,
                role: form.role === 'STUDENT' ? 'STUDENT' : 'ADMIN',
                is_superuser: form.role === 'SUPER_ADMIN',
            });
            setForm({ first_name: '', last_name: '', email: '', password: '', role: 'STUDENT' });
            setAdding(false);
            load();
        } catch (err) {
            setAddError(
                reason(err, 'The account was not created. Check the password meets the rule below.'),
            );
        } finally {
            setSaving(false);
        }
    };

    const toggleActive = async (u: User) => {
        try {
            await api.post(`/admin/users/${u.id}/toggle-active/`);
            load();
        } catch (err) {
            toast({ title: 'Account state unchanged', message: reason(err, 'The account state was not changed.'), tone: 'error' });
        }
    };

    const removeUser = async (u: User) => {
        const name = `${u.first_name} ${u.last_name}`.trim() || u.email;
        if (!confirm(`Delete ${name}? Their posts and progress go with the account.`)) return;
        try {
            await api.delete(`/admin/users/${u.id}/delete/`);
            load();
        } catch (err) {
            toast({ title: 'Account not deleted', message: reason(err, 'The account was not deleted.'), tone: 'error' });
        }
    };

    const saveRole = async () => {
        if (!editing) return;
        setRoleError(null);
        try {
            await api.post(`/admin/users/${editing.id}/change-role/`, { role: nextRole });
            setEditing(null);
            load();
        } catch (err) {
            setRoleError(reason(err, 'The role was not changed.'));
        }
    };

    const q = query.trim().toLowerCase();
    const shown = q
        ? users.filter((u) =>
              `${u.first_name} ${u.last_name} ${u.email}`.toLowerCase().includes(q),
          )
        : users;

    const active = users.filter((u) => u.is_active).length;
    const learners = users.filter((u) => roleOf(u) === 'STUDENT').length;

    return (
        /* Plain boxes. The mount stagger that used to drive these two blocks ran
           again on every tab switch and wrote an inline `opacity` onto each one,
           which makes `lib/routeReveal` skip them — so this panel faded itself in
           and never took the route blur. The engine owns both halves now. The
           `Drawer` below is `fixed`; it must never sit under a filtered ancestor,
           and as a sibling of the two content blocks it does not. */
        <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
                <Card>
                    <p className="text-micro font-semibold uppercase tracking-wider text-ink-faint">
                        Accounts
                    </p>
                    <p className="mt-2 text-hero font-semibold tracking-tight text-ink nums">
                        {users.length}
                    </p>
                </Card>
                <Card>
                    <p className="text-micro font-semibold uppercase tracking-wider text-ink-faint">
                        Active
                    </p>
                    <p className="mt-2 text-hero font-semibold tracking-tight text-ink nums">
                        {active}
                    </p>
                </Card>
                <Card>
                    <p className="text-micro font-semibold uppercase tracking-wider text-ink-faint">
                        Learners
                    </p>
                    <p className="mt-2 text-hero font-semibold tracking-tight text-ink nums">
                        {learners}
                    </p>
                </Card>
            </div>

            <div>
                <Card padding="none">
                    <div className="flex flex-wrap items-end justify-between gap-4 p-5 sm:p-6">
                        <div className="min-w-0">
                            <h2 className="text-headline-section font-semibold tracking-tight text-ink">
                                Users
                            </h2>
                            <p className="mt-1 text-body-sm text-ink-3">
                                {loadError
                                    ? loadError
                                    : `${shown.length} of ${users.length} accounts shown.`}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-end gap-3">
                            <Field
                                label="Search users"
                                type="search"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Name or email"
                                className="w-full sm:w-56"
                            />
                            <Button variant="primary" onClick={() => setAdding(true)}>
                                <Add aria-hidden="true" className="size-4" />
                                Add user
                            </Button>
                        </div>
                    </div>

                    <div className="overflow-x-auto border-t border-line">
                        <table className="w-full text-left">
                            <thead>
                                <tr className="border-b border-line bg-surface-hover text-micro font-semibold uppercase tracking-wider text-ink-faint">
                                    <th className="p-4">User</th>
                                    <th className="p-4">Role</th>
                                    <th className="p-4">Status</th>
                                    <th className="p-4">Joined</th>
                                    <th className="p-4 text-end">
                                        <span className="sr-only">Actions</span>
                                    </th>
                                </tr>
                            </thead>
                            {/* Watched for the same reason as the posts table on the
                                dashboard: the rows are fetched, so the entrance walk
                                only ever sees the empty state. `plain` on the row
                                keeps the reveal to a fade and a lift — a `filter` on
                                a table row re-rasterises a box whose borders are
                                collapsed with its neighbours'. */}
                            <tbody data-reveal-watch>
                                {shown.map((u) => {
                                    const role = roleOf(u);
                                    const self = u.id === myId;
                                    const canDelete =
                                        !self && (isSuperAdmin || role === 'STUDENT');
                                    return (
                                        <tr
                                            key={u.id}
                                            data-reveal="plain"
                                            className="border-b border-line last:border-0 transition-colors duration-200 hover:bg-surface-hover"
                                        >
                                            <td className="p-4">
                                                <div className="flex items-center gap-3">
                                                    <UserAvatar
                                                        url={u.profile_picture}
                                                        name={`${u.first_name} ${u.last_name}`}
                                                        userId={u.id}
                                                        className={`size-9 shrink-0 ${u.is_active ? '' : 'opacity-50'}`}
                                                    />
                                                    <div className="min-w-0">
                                                        <p className="truncate text-body-sm font-medium text-ink">
                                                            {u.first_name} {u.last_name}
                                                            {self && (
                                                                <span className="ms-2 text-micro font-normal text-ink-faint">
                                                                    you
                                                                </span>
                                                            )}
                                                        </p>
                                                        <p className="truncate text-micro text-ink-3">
                                                            {u.email}
                                                        </p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="p-4">
                                                <Badge tone={ROLE_TONE[role]}>
                                                    {ROLE_LABEL[role]}
                                                </Badge>
                                            </td>
                                            <td className="p-4">
                                                <Button
                                                    size="sm"
                                                    variant={u.is_active ? 'subtle' : 'outline'}
                                                    disabled={self}
                                                    title={
                                                        self
                                                            ? 'You cannot deactivate your own account.'
                                                            : undefined
                                                    }
                                                    onClick={() => toggleActive(u)}
                                                >
                                                    {u.is_active ? 'Active' : 'Inactive'}
                                                </Button>
                                            </td>
                                            <td className="p-4 text-body-sm text-ink-3">
                                                {u.date_joined}
                                            </td>
                                            <td className="p-4">
                                                <div className="flex items-center justify-end gap-1">
                                                    {isSuperAdmin && !self && (
                                                        <IconButton
                                                            label={`Change role for ${u.email}`}
                                                            onClick={() => {
                                                                setEditing(u);
                                                                setNextRole(role);
                                                                setRoleError(null);
                                                            }}
                                                        >
                                                            <ManageAccounts
                                                                aria-hidden="true"
                                                                className="size-4"
                                                            />
                                                        </IconButton>
                                                    )}
                                                    {canDelete && (
                                                        <IconButton
                                                            label={`Delete ${u.email}`}
                                                            onClick={() => removeUser(u)}
                                                        >
                                                            <Delete
                                                                aria-hidden="true"
                                                                className="size-4"
                                                            />
                                                        </IconButton>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                                {shown.length === 0 && (
                                    <tr>
                                        <td
                                            colSpan={5}
                                            className="p-8 text-center text-body-sm text-ink-3"
                                        >
                                            {loadError
                                                ? loadError
                                                : users.length === 0
                                                  ? 'No accounts yet.'
                                                  : 'No account matches that search.'}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </Card>
            </div>
            <Drawer
                open={adding}
                onClose={() => setAdding(false)}
                title="Add a user"
                footer={
                    <Button
                        type="submit"
                        form="add-user"
                        variant="primary"
                        disabled={saving}
                        className="w-full"
                    >
                        {saving ? 'Creating…' : 'Create account'}
                    </Button>
                }
            >
                <form id="add-user" onSubmit={addUser} className="flex flex-col gap-4">
                    <Field
                        label="First name"
                        required
                        value={form.first_name}
                        onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    />
                    <Field
                        label="Last name"
                        required
                        value={form.last_name}
                        onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    />
                    <Field
                        label="Email"
                        type="email"
                        required
                        autoComplete="off"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                    />
                    <Field
                        label="Password"
                        type="password"
                        required
                        autoComplete="new-password"
                        hint="At least 8 characters, with an upper case letter, a lower case letter, a digit and a symbol."
                        error={addError || undefined}
                        value={form.password}
                        onChange={(e) => setForm({ ...form, password: e.target.value })}
                    />
                    <Select
                        label="Role"
                        value={form.role}
                        onChange={(e) => setForm({ ...form, role: e.target.value as RoleChoice })}
                    >
                        <option value="STUDENT">Learner</option>
                        <option value="ADMIN">Admin</option>
                        {/* Only a super admin can mint another one, and the API
                            enforces it — the option is hidden so the form does not
                            offer a choice that will be refused. */}
                        {isSuperAdmin && <option value="SUPER_ADMIN">Super admin</option>}
                    </Select>
                </form>
            </Drawer>

            <Drawer
                open={Boolean(editing)}
                onClose={() => setEditing(null)}
                title="Change role"
                footer={
                    <Button variant="primary" onClick={saveRole} className="w-full">
                        Save role
                    </Button>
                }
            >
                {editing && (
                    <div className="flex flex-col gap-4">
                        <CardHeader
                            title={`${editing.first_name} ${editing.last_name}`}
                            subtitle={editing.email}
                        />
                        <Select
                            label="New role"
                            error={roleError || undefined}
                            value={nextRole}
                            onChange={(e) => setNextRole(e.target.value as RoleChoice)}
                        >
                            <option value="STUDENT">Learner</option>
                            <option value="ADMIN">Admin</option>
                            <option value="SUPER_ADMIN">Super admin</option>
                        </Select>
                    </div>
                )}
            </Drawer>
        </div>
    );
}
