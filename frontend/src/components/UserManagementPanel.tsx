import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import api from '../api';

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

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

export default function UserManagementPanel() {
    const navigate = useNavigate();
    const myId = localStorage.getItem('user_id') || '';
    const adminName = localStorage.getItem('user_name') || 'Admin';
    const profilePicture = localStorage.getItem('profile_picture') || '';

    const [currentName, setCurrentName] = useState(adminName);
    const [currentPic, setCurrentPic] = useState(profilePicture);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [showProfileMenu, setShowProfileMenu] = useState(false);

    const [users, setUsers] = useState<User[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    
    // Add User Modal state
    const [showAddModal, setShowAddModal] = useState(false);
    const [newFirstName, setNewFirstName] = useState('');
    const [newLastName, setNewLastName] = useState('');
    const [newEmail, setNewEmail] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [newRoleSelector, setNewRoleSelector] = useState('STUDENT'); // 'STUDENT' | 'ADMIN' | 'SUPER_ADMIN'

    // Change Role Modal state
    const [showRoleModal, setShowRoleModal] = useState(false);
    const [selectedUserForRole, setSelectedUserForRole] = useState<User | null>(null);
    const [modalRole, setModalRole] = useState('STUDENT'); // 'STUDENT' | 'ADMIN' | 'SUPER_ADMIN'

    const loadUsers = () => {
        api.get('/admin/users/')
            .then(res => {
                setUsers(res.data);
            })
            .catch(err => {
                console.error('Failed to load users:', err);
            });
    };

    // Load users and current admin profile info
    useEffect(() => {
        loadUsers();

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
                    console.error('Failed to load admin profile:', err);
                });
        }
    }, [myId]);

    const handleAddUser = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newFirstName || !newLastName || !newEmail || !newPassword) return;

        // Map selector role to database role & superuser fields
        let role = 'STUDENT';
        let isSuperUser = false;
        if (newRoleSelector === 'ADMIN') {
            role = 'ADMIN';
        } else if (newRoleSelector === 'SUPER_ADMIN') {
            role = 'ADMIN';
            isSuperUser = true;
        }

        try {
            await api.post('/admin/users/create/', {
                first_name: newFirstName,
                last_name: newLastName,
                email: newEmail,
                password: newPassword,
                role: role,
                is_superuser: isSuperUser
            });
            
            // Reset form
            setNewFirstName('');
            setNewLastName('');
            setNewEmail('');
            setNewPassword('');
            setNewRoleSelector('STUDENT');
            setShowAddModal(false);
            
            // Reload list
            loadUsers();
        } catch (err: any) {
            const errorMsg = err.response?.data?.error || 'Failed to add user. Please check password strength requirements.';
            alert(errorMsg);
        }
    };

    const handleToggleActive = async (id: string) => {
        if (id === myId) {
            alert("You cannot deactivate your own account.");
            return;
        }
        try {
            await api.post(`/admin/users/${id}/toggle-active/`);
            loadUsers();
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to toggle active state.');
        }
    };

    const handleDeleteUser = async (id: string) => {
        if (id === myId) {
            alert("You cannot delete your own account.");
            return;
        }
        if (!confirm("Are you sure you want to delete this user?")) return;
        try {
            await api.delete(`/admin/users/${id}/delete/`);
            loadUsers();
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to delete user.');
        }
    };

    const handleOpenRoleModal = (user: User) => {
        setSelectedUserForRole(user);
        let userRole = 'STUDENT';
        if (user.is_superuser) {
            userRole = 'SUPER_ADMIN';
        } else if (user.role === 'ADMIN') {
            userRole = 'ADMIN';
        }
        setModalRole(userRole);
        setShowRoleModal(true);
    };

    const handleSaveUserRole = async () => {
        if (!selectedUserForRole) return;
        try {
            await api.post(`/admin/users/${selectedUserForRole.id}/change-role/`, {
                role: modalRole
            });
            setShowRoleModal(false);
            loadUsers();
            alert("User role updated successfully!");
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to update user role.');
        }
    };

    const handleLogout = () => {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user_role');
        localStorage.removeItem('user_name');
        localStorage.removeItem('profile_picture');
        navigate('/login');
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

    const filteredUsers = users.filter(u => 
        u.first_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        u.last_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        u.email.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const totalUsers = users.length;
    const activeUsers = users.filter(u => u.is_active).length;
    const regularUsers = users.filter(u => !u.is_superuser && u.role !== 'ADMIN').length;

    return (
        <div className="flex flex-col gap-6 w-full max-w-[1200px] mx-auto p-4 md:p-8">
                    <div className="max-w-[1280px] mx-auto w-full flex flex-col gap-10">
                        {/* Page Header & Actions */}
                        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                            <div>
                                <h2 className="text-white text-3xl font-black tracking-tight">User Management</h2>
                                <p className="text-[#8888A0] text-sm mt-1">Manage platform access, roles, and administrative hierarchies.</p>
                            </div>
                            <div className="flex items-center gap-4">
                                <div className="relative group">
                                    <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[#8888A0] group-focus-within:text-[#2b6cee] transition-colors">search</span>
                                    <input 
                                        className="bg-[#0d0d14] border border-white/[0.06] text-white rounded-lg pl-10 pr-4 py-2 w-48 focus:w-64 focus:border-[#6C5CE7] focus:ring-1 focus:ring-[#6C5CE7] transition-all text-sm placeholder:text-slate-500 outline-none" 
                                        placeholder="Search users..." 
                                        type="text"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                    />
                                </div>
                                <button onClick={() => setShowAddModal(true)} className="bg-[#6C5CE7] hover:bg-[#0055d3] text-white font-semibold px-5 py-2.5 rounded-lg flex items-center gap-2 transition-all shadow-sm">
                                    <span className="material-symbols-outlined text-sm">add</span>
                                    Add New User
                                </button>
                            </div>
                        </div>

                        {/* Stats Bento Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            {/* Stat Card 1 */}
                            <div className="bg-[#0d0d14] border border-white/[0.06] rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden group hover:border-[#2b6cee]/50 transition-colors">
                                <div className="absolute -right-4 -top-4 w-24 h-24 bg-[#6C5CE7]/5 rounded-full blur-2xl group-hover:bg-[#6C5CE7]/10 transition-colors"></div>
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-[#8888A0] uppercase tracking-wider">Total Users</span>
                                    <span className="material-symbols-outlined text-[#2b6cee]">group</span>
                                </div>
                                <div className="text-4xl font-black text-white">
                                    {totalUsers}
                                </div>
                                <div className="flex items-center gap-1 text-[#01d85c] font-semibold text-sm mt-auto">
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-[#01d85c]/10 text-[#01d85c]">
                                        Synced
                                    </span>
                                </div>
                            </div>
                            {/* Stat Card 2 */}
                            <div className="bg-[#0d0d14] border border-white/[0.06] rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden group hover:border-[#2b6cee]/50 transition-colors">
                                <div className="absolute -right-4 -top-4 w-24 h-24 bg-[#01d85c]/5 rounded-full blur-2xl group-hover:bg-[#01d85c]/10 transition-colors"></div>
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-[#8888A0] uppercase tracking-wider">Active Users</span>
                                    <span className="material-symbols-outlined text-[#01d85c]">bolt</span>
                                </div>
                                <div className="text-4xl font-black text-white">
                                    {activeUsers}
                                </div>
                                <div className="flex items-center gap-1 text-[#8888A0] font-semibold text-sm mt-auto">
                                    <span>{totalUsers > 0 ? Math.round((activeUsers / totalUsers) * 100) : 0}% active rate</span>
                                </div>
                            </div>
                            {/* Stat Card 3 */}
                            <div className="bg-[#0d0d14] border border-white/[0.06] rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden group hover:border-[#2b6cee]/50 transition-colors">
                                <div className="absolute -right-4 -top-4 w-24 h-24 bg-[#d0bcff]/5 rounded-full blur-2xl group-hover:bg-[#d0bcff]/10 transition-colors"></div>
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-[#8888A0] uppercase tracking-wider">Regular Users</span>
                                    <span className="material-symbols-outlined text-[#d0bcff]">person</span>
                                </div>
                                <div className="text-4xl font-black text-white">
                                    {regularUsers}
                                </div>
                                <div className="flex items-center gap-1 text-[#01d85c] font-semibold text-sm mt-auto">
                                    <span>{totalUsers > 0 ? Math.round((regularUsers / totalUsers) * 100) : 0}% user base</span>
                                </div>
                            </div>
                        </div>

                        {/* User Table Section */}
                        <div className="bg-[#0d0d14] border border-white/[0.06] rounded-xl overflow-hidden flex flex-col">
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-white/[0.06] bg-[#0d0d14]/50">
                                            <th className="px-6 py-4 text-xs font-semibold uppercase tracking-wider text-[#8888A0]">User</th>
                                            <th className="px-6 py-4 text-xs font-semibold uppercase tracking-wider text-[#8888A0]">Role</th>
                                            <th className="px-6 py-4 text-xs font-semibold uppercase tracking-wider text-[#8888A0]">Status</th>
                                            <th className="px-6 py-4 text-xs font-semibold uppercase tracking-wider text-[#8888A0]">Joined Date</th>
                                            <th className="px-6 py-4 text-xs font-semibold uppercase tracking-wider text-[#8888A0] text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#424654]">
                                        {filteredUsers.map(user => (
                                            <tr key={user.id} className="hover:bg-[#0d0d14]/30 transition-colors group">
                                                <td className="px-6 py-4 whitespace-nowrap">
                                                    <div className="flex items-center gap-3">
                                                        <UserAvatar
                                                            url={user.profile_picture}
                                                            name={`${user.first_name} ${user.last_name}`}
                                                            userId={user.id}
                                                            className={`size-10 ${!user.is_active ? 'grayscale opacity-60' : ''}`}
                                                        />
                                                        <div>
                                                            <div className={`font-semibold text-white ${!user.is_active ? 'opacity-60' : ''}`}>{user.first_name} {user.last_name}</div>
                                                            <div className="text-xs text-[#8888A0] mt-0.5">{user.email}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap">
                                                    <div className={`text-sm ${user.is_superuser ? 'text-amber-400 font-bold' : user.role === 'ADMIN' ? 'text-[#d0bcff]' : 'text-slate-300'} ${!user.is_active ? 'opacity-60' : ''}`}>
                                                        {user.is_superuser ? 'Super Admin' : user.role === 'ADMIN' ? 'Admin' : 'User'}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap">
                                                    <button 
                                                        onClick={() => handleToggleActive(user.id)}
                                                        disabled={user.id === myId}
                                                        className={`inline-flex items-center px-2.5 py-1 rounded-full border text-[11px] uppercase tracking-wide font-bold transition-all ${user.is_active ? 'bg-[#01d85c]/10 border-[#01d85c]/20 text-[#01d85c]' : 'bg-[#32343d] border-white/[0.06] text-[#8888A0]'} ${user.id === myId ? 'cursor-not-allowed opacity-60' : 'hover:scale-105'}`}
                                                    >
                                                        {user.is_active ? 'Active' : 'Inactive'}
                                                    </button>
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-[#8888A0]">
                                                    {user.date_joined}
                                                </td>
                                                <td className="px-6 py-4 whitespace-nowrap text-right">
                                                    <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                                        {/* Edit/Change Role Button (Super Admin Only) */}
                                                        {isSuperAdmin && user.id !== myId && (
                                                            <button 
                                                                onClick={() => handleOpenRoleModal(user)}
                                                                className="p-2 text-[#8888A0] hover:text-amber-400 transition-colors rounded-lg hover:bg-amber-400/10"
                                                                title="Change User Role / Promotes"
                                                            >
                                                                <span className="material-symbols-outlined text-[20px]">manage_accounts</span>
                                                            </button>
                                                        )}
                                                        {/* Delete Button (Super Admins can delete anyone, regular Admins cannot delete other Admins/Super Admins) */}
                                                        {user.id !== myId && (isSuperAdmin || (!user.is_superuser && user.role !== 'ADMIN')) && (
                                                            <button 
                                                                onClick={() => handleDeleteUser(user.id)}
                                                                className="p-2 text-[#8888A0] hover:text-red-400 transition-colors rounded-lg hover:bg-red-500/20"
                                                                title="Delete User"
                                                            >
                                                                <span className="material-symbols-outlined text-[20px]">delete</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            {/* Table Pagination/Footer */}
                            <div className="bg-[#0d0d14] border-t border-white/[0.06] px-6 py-4 flex items-center justify-between">
                                <span className="text-xs text-[#8888A0]">Showing 1 to {filteredUsers.length} of {totalUsers} users</span>
                            </div>
                        </div>
                    </div>
            
            {/* Add User Modal */}
            {showAddModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
                    <div className="bg-[#0d0d14] border border-white/[0.06] rounded-2xl p-6 w-full max-w-md shadow-2xl">
                        <div className="flex justify-between items-center mb-4 border-b border-white/[0.06] pb-3">
                            <h3 className="text-lg font-bold text-white">Add New User</h3>
                            <button onClick={() => setShowAddModal(false)} className="text-[#8888A0] hover:text-white transition-colors">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>
                        <form onSubmit={handleAddUser} className="space-y-4 text-xs">
                            <div className="flex gap-4">
                                <label className="flex-1 flex flex-col gap-1">
                                    <span className="text-white font-medium">First Name</span>
                                    <input type="text" value={newFirstName} onChange={(e) => setNewFirstName(e.target.value)} required className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg px-3 py-2 text-white outline-none focus:border-[#6C5CE7]" placeholder="Jane" />
                                </label>
                                <label className="flex-1 flex flex-col gap-1">
                                    <span className="text-white font-medium">Last Name</span>
                                    <input type="text" value={newLastName} onChange={(e) => setNewLastName(e.target.value)} required className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg px-3 py-2 text-white outline-none focus:border-[#6C5CE7]" placeholder="Doe" />
                                </label>
                            </div>
                            <label className="flex flex-col gap-1">
                                <span className="text-white font-medium">Email Address</span>
                                <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg px-3 py-2 text-white outline-none focus:border-[#6C5CE7]" placeholder="name@example.com" />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="text-white font-medium">Password</span>
                                <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg px-3 py-2 text-white outline-none focus:border-[#6C5CE7]" placeholder="Password123!" />
                                <p className="text-[10px] text-slate-500 mt-0.5">Must be at least 8 chars, containing uppercase, lowercase, digit, and special char.</p>
                            </label>
                            
                            <label className="flex flex-col gap-1">
                                <span className="text-white font-medium">Role</span>
                                <select 
                                    value={newRoleSelector} 
                                    onChange={(e) => setNewRoleSelector(e.target.value)} 
                                    className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg px-3 py-2 text-white outline-none focus:border-[#6C5CE7]"
                                >
                                    <option value="STUDENT">User</option>
                                    <option value="ADMIN">Admin</option>
                                    {isSuperAdmin && <option value="SUPER_ADMIN">Super Admin</option>}
                                </select>
                            </label>

                            <button type="submit" className="w-full bg-[#6C5CE7] hover:bg-[#0055d3] text-white font-bold py-2.5 rounded-lg transition-colors mt-2">
                                Add User
                            </button>
                        </form>
                    </div>
                </div>
            )}

            {/* Change Role Modal */}
            {showRoleModal && selectedUserForRole && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
                    <div className="bg-[#0d0d14] border border-white/[0.06] rounded-2xl p-6 w-full max-w-sm shadow-2xl">
                        <div className="flex justify-between items-center mb-4 border-b border-white/[0.06] pb-3">
                            <h3 className="text-lg font-bold text-white">Change User Role</h3>
                            <button onClick={() => setShowRoleModal(false)} className="text-[#8888A0] hover:text-white transition-colors">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>
                        <div className="text-sm text-slate-300 mb-4">
                            Change role for <span className="font-bold text-white">{selectedUserForRole.first_name} {selectedUserForRole.last_name}</span> ({selectedUserForRole.email})
                        </div>
                        <div className="space-y-4 text-xs">
                            <label className="flex flex-col gap-1">
                                <span className="text-white font-medium">New Role</span>
                                <select 
                                    value={modalRole} 
                                    onChange={(e) => setModalRole(e.target.value)} 
                                    className="w-full bg-[#06060b] border border-white/[0.06] rounded-lg px-3 py-2 text-white outline-none focus:border-[#6C5CE7]"
                                >
                                    <option value="STUDENT">User</option>
                                    <option value="ADMIN">Admin</option>
                                    <option value="SUPER_ADMIN">Super Admin</option>
                                </select>
                            </label>
                            <button 
                                onClick={handleSaveUserRole} 
                                className="w-full bg-[#6C5CE7] hover:bg-[#0055d3] text-white font-bold py-2.5 rounded-lg transition-colors mt-2"
                            >
                                Save Role
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
