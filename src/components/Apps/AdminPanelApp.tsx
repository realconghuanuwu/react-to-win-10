import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from '@fluentui/react-components';
import {
  createAdminRole,
  createAdminUser,
  deleteAdminRole,
  deleteAdminUser,
  fetchAdminApps,
  fetchAdminRoles,
  fetchAdminUsers,
  revokeAdminUserSessions,
  updateAdminRole,
  updateAdminUser,
  type AdminRole,
  type AdminUser,
} from '../../api/adminApi';
import { extractAxiosErrorMessage } from '../../api/http';
import { queryKeys } from '../../api/queryClient';
import { useAuthStore } from '../../store/useAuthStore';
import { AdminActivityTab } from './AdminActivityTab';

type Tab = 'users' | 'roles' | 'activity';

export function AdminPanelApp() {
  const currentUser = useAuthStore((s) => s.user);
  const refreshSession = useAuthStore((s) => s.refreshSession);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<Tab>('users');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AdminUser | null>(null);

  // Create User form
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newUserRoleIds, setNewUserRoleIds] = useState<number[]>([]);

  // Create Role form
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');

  // Selected Role for editing permissions
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  const [editingAppIds, setEditingAppIds] = useState<string[]>([]);
  const [editingRoleDesc, setEditingRoleDesc] = useState('');

  const isSadmin = currentUser?.userType === 'sadmin';

  const appsQuery = useQuery({
    queryKey: queryKeys.adminApps,
    queryFn: fetchAdminApps,
    enabled: isSadmin,
  });

  const rolesQuery = useQuery({
    queryKey: queryKeys.adminRoles,
    queryFn: fetchAdminRoles,
    enabled: isSadmin,
  });

  const usersQuery = useQuery({
    queryKey: queryKeys.adminUsers,
    queryFn: fetchAdminUsers,
    enabled: isSadmin,
  });

  const apps = appsQuery.data ?? [];
  const roles = rolesQuery.data ?? [];
  const users = usersQuery.data ?? [];
  const loading = appsQuery.isLoading || rolesQuery.isLoading || usersQuery.isLoading;

  useEffect(() => {
    if (roles.length > 0 && selectedRoleId === null) {
      setSelectedRoleId(roles[0].id);
      setEditingAppIds(roles[0].appIds);
      setEditingRoleDesc(roles[0].description);
    }
  }, [roles, selectedRoleId]);

  const selectedRole = roles.find((r) => r.id === selectedRoleId) ?? null;

  const selectRole = (role: AdminRole) => {
    setSelectedRoleId(role.id);
    setEditingAppIds(role.appIds);
    setEditingRoleDesc(role.description);
    setNotice(null);
    setError(null);
  };

  const createUserMutation = useMutation({
    mutationFn: createAdminUser,
    onSuccess: async () => {
      setNewUsername('');
      setNewPassword('');
      setNewUserRoleIds([]);
      setError(null);
      setNotice('User created.');
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers });
    },
    onError: async (err) => {
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Failed to create user'));
    },
  });

  const updateUserMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Parameters<typeof updateAdminUser>[1] }) =>
      updateAdminUser(id, payload),
    onSuccess: async () => {
      setError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers }),
        queryClient.invalidateQueries({ queryKey: queryKeys.adminActivity }),
      ]);
    },
    onError: async (err) => {
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Failed to update user'));
    },
  });

  const revokeSessionsMutation = useMutation({
    mutationFn: (user: AdminUser) => revokeAdminUserSessions(user.id),
    onSuccess: async (_data, user) => {
      setRevokeTarget(null);
      setError(null);
      setNotice(`Signed out ${user.username} on all devices.`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminActivity });
    },
    onError: async (err) => {
      setRevokeTarget(null);
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Could not revoke sessions'));
    },
  });

  const deleteUserMutation = useMutation({
    mutationFn: (user: AdminUser) => deleteAdminUser(user.id),
    onSuccess: async (_data, user) => {
      setError(null);
      setNotice(`Deleted user ${user.username}.`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers });
    },
    onError: async (err) => {
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Failed to delete user'));
    },
  });

  const createRoleMutation = useMutation({
    mutationFn: createAdminRole,
    onSuccess: async (created) => {
      setNewRoleName('');
      setNewRoleDesc('');
      setError(null);
      setNotice(`Created role "${created.name}".`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminRoles });
      selectRole(created);
    },
    onError: async (err) => {
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Failed to create role'));
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Parameters<typeof updateAdminRole>[1] }) =>
      updateAdminRole(id, payload),
    onSuccess: async (updated) => {
      setError(null);
      setNotice(`Saved permissions for role "${updated.name}".`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminRoles });
      await refreshSession();
    },
    onError: async (err) => {
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Failed to save role permissions'));
    },
  });

  const deleteRoleMutation = useMutation({
    mutationFn: (role: AdminRole) => deleteAdminRole(role.id),
    onSuccess: async (_data, role) => {
      if (selectedRoleId === role.id) {
        setSelectedRoleId(null);
      }
      setError(null);
      setNotice(`Deleted role "${role.name}".`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminRoles });
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminUsers });
    },
    onError: async (err) => {
      setNotice(null);
      setError(await extractAxiosErrorMessage(err, 'Failed to delete role'));
    },
  });

  if (!isSadmin) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#1b1b1b] text-white/80 text-sm p-6">
        Super admin (sadmin) privileges are required to access Security &amp; RBAC.
      </div>
    );
  }

  const handleRefresh = () => {
    setError(null);
    setNotice(null);
    if (tab === 'activity') {
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActivity });
      return;
    }
    void Promise.all([appsQuery.refetch(), rolesQuery.refetch(), usersQuery.refetch()]);
  };

  const handleCreateUser = (e: FormEvent) => {
    e.preventDefault();
    createUserMutation.mutate({
      username: newUsername,
      password: newPassword,
      roleIds: newUserRoleIds,
    });
  };

  const handleToggleUserActive = (user: AdminUser) => {
    updateUserMutation.mutate({
      id: user.id,
      payload: { isActive: !user.isActive },
    });
  };

  const handleToggleUserRole = (user: AdminUser, roleId: number) => {
    const has = user.roles.some((r) => r.id === roleId);
    const nextRoleIds = has
      ? user.roles.filter((r) => r.id !== roleId).map((r) => r.id)
      : [...user.roles.map((r) => r.id), roleId];
    updateUserMutation.mutate({
      id: user.id,
      payload: { roleIds: nextRoleIds },
    });
  };

  const handleCreateRole = (e: FormEvent) => {
    e.preventDefault();
    createRoleMutation.mutate({
      name: newRoleName,
      description: newRoleDesc,
      appIds: [],
    });
  };

  const handleSaveRolePermissions = () => {
    if (!selectedRole) return;
    updateRoleMutation.mutate({
      id: selectedRole.id,
      payload: {
        description: editingRoleDesc,
        appIds: editingAppIds,
      },
    });
  };

  const isMutating =
    createUserMutation.isPending ||
    updateUserMutation.isPending ||
    deleteUserMutation.isPending ||
    createRoleMutation.isPending ||
    updateRoleMutation.isPending ||
    deleteRoleMutation.isPending;

  return (
    <div className="flex-1 flex flex-col bg-[#1b1b1b] text-white overflow-hidden select-none">
      {/* Top Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#252525] border-b border-[#383838]">
        <div>
          <div className="text-[14px] font-semibold">Security &amp; RBAC Administration</div>
          <div className="text-[11px] text-white/60">
            Signed in as <span className="text-[#4cc2ff]">{currentUser.username}</span> (sadmin)
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3 py-1.5 text-[12px] border ${
              tab === 'users'
                ? 'bg-[#0078d7] border-[#0078d7] text-white'
                : 'bg-[#2d2d2d] border-[#454545] text-white/80 hover:bg-[#383838]'
            }`}
          >
            Users ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('roles')}
            className={`px-3 py-1.5 text-[12px] border ${
              tab === 'roles'
                ? 'bg-[#0078d7] border-[#0078d7] text-white'
                : 'bg-[#2d2d2d] border-[#454545] text-white/80 hover:bg-[#383838]'
            }`}
          >
            Roles &amp; App Access ({roles.length})
          </button>
          <button
            type="button"
            aria-pressed={tab === 'activity'}
            onClick={() => setTab('activity')}
            className={`px-3 py-1.5 text-[12px] border focus-visible:outline-2 focus-visible:outline-[#69bfff] ${
              tab === 'activity' ? 'bg-[#0069bd] border-[#0078d7] text-white' : 'bg-[#2d2d2d] border-[#454545] text-white/80 hover:bg-[#383838]'
            }`}
          >
            Activity Logs
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            className="px-2.5 py-1.5 text-[12px] bg-[#2d2d2d] border border-[#454545] hover:bg-[#383838]"
          >
            Refresh
          </button>
        </div>
      </div>

      <Dialog modalType="alert" open={revokeTarget !== null} onOpenChange={(_event, data) => {
        if (!data.open && !revokeSessionsMutation.isPending) setRevokeTarget(null);
      }}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Revoke sessions for {revokeTarget?.username}?</DialogTitle>
            <DialogContent>
              This signs the user out on every device. They can sign in again with their current password.
            </DialogContent>
            <DialogActions>
              <Button autoFocus disabled={revokeSessionsMutation.isPending} onClick={() => setRevokeTarget(null)}>Cancel</Button>
              <Button appearance="primary" disabled={revokeSessionsMutation.isPending}
                onClick={() => { if (revokeTarget) revokeSessionsMutation.mutate(revokeTarget); }}>
                {revokeSessionsMutation.isPending ? 'Revoking…' : 'Revoke sessions'}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {(error || notice) && (
        <div
          className={`px-4 py-1.5 text-[12px] border-b ${
            error
              ? 'bg-[#5c1b1b] border-[#8a2b2b] text-[#ffd6d6]'
              : 'bg-[#173e24] border-[#25663b] text-[#c7f5d6]'
          }`}
        >
          {error ?? notice}
        </div>
      )}

      {tab === 'activity' ? <AdminActivityTab /> : loading ? (
        <div className="flex-1 flex items-center justify-center text-white/65 text-sm">
          Loading security configuration...
        </div>
      ) : tab === 'users' ? (
        <div className="flex-1 overflow-auto p-4 space-y-4">
          {/* Create User */}
          <form
            onSubmit={handleCreateUser}
            className="p-3 bg-[#242424] border border-[#3a3a3a] space-y-3"
          >
            <div className="text-[12.5px] font-semibold">Create RBAC User</div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Username"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                required
                className="h-8 px-2.5 bg-[#181818] border border-[#454545] text-[12px] outline-none focus:border-[#0078d7]"
              />
              <input
                type="password"
                placeholder="Password (min 4 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={4}
                className="h-8 px-2.5 bg-[#181818] border border-[#454545] text-[12px] outline-none focus:border-[#0078d7]"
              />
              <button
                type="submit"
                disabled={isMutating}
                className="h-8 px-3 bg-[#0078d7] hover:bg-[#198ae0] disabled:opacity-60 text-[12px] font-medium"
              >
                Create User
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-white/80">
              <span className="text-white/55">Assign roles:</span>
              {roles.map((role) => (
                <label key={role.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newUserRoleIds.includes(role.id)}
                    onChange={(e) => {
                      setNewUserRoleIds((prev) =>
                        e.target.checked ? [...prev, role.id] : prev.filter((id) => id !== role.id),
                      );
                    }}
                  />
                  <span>{role.name}</span>
                </label>
              ))}
            </div>
          </form>

          {/* Users Table */}
          <div className="space-y-2">
            {users.map((user) => (
              <div
                key={user.id}
                className="p-3 bg-[#242424] border border-[#3a3a3a] flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold">{user.username}</span>
                    <span className="px-1.5 py-0.5 text-[10.5px] bg-[#333] border border-[#4a4a4a] uppercase">
                      {user.userType}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[10.5px] ${
                        user.isActive ? 'bg-[#1b4d2b] text-[#b8f7cb]' : 'bg-[#5c1b1b] text-[#ffd6d6]'
                      }`}
                    >
                      {user.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </div>
                  {user.userType !== 'sadmin' && (
                    <div className="flex flex-wrap items-center gap-2">
                      {user.isActive && (
                        <button type="button" disabled={isMutating || revokeSessionsMutation.isPending}
                          aria-label={`Revoke sessions for ${user.username}`}
                          onClick={() => setRevokeTarget(user)}
                          className="px-2.5 py-1 text-[11.5px] bg-[#303030] hover:bg-[#3d3d3d] disabled:opacity-60 border border-[#4a4a4a] focus-visible:outline-2 focus-visible:outline-[#69bfff]">
                          Revoke sessions
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => handleToggleUserActive(user)}
                        className="px-2.5 py-1 text-[11.5px] bg-[#303030] hover:bg-[#3d3d3d] disabled:opacity-60 border border-[#4a4a4a]"
                      >
                        {user.isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => deleteUserMutation.mutate(user)}
                        className="px-2.5 py-1 text-[11.5px] bg-[#6e1f1f] hover:bg-[#8a2828] disabled:opacity-60 border border-[#9b3434]"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>

                {user.userType !== 'sadmin' && (
                  <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-white/80 pt-1 border-t border-[#333]">
                    <span className="text-white/55">Roles:</span>
                    {roles.map((role) => {
                      const assigned = user.roles.some((r) => r.id === role.id);
                      return (
                        <label
                          key={role.id}
                          className="inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            disabled={isMutating}
                            checked={assigned}
                            onChange={() => handleToggleUserRole(user, role.id)}
                          />
                          <span>{role.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex overflow-hidden">
          {/* Left: Roles list + Create Role */}
          <div className="w-[260px] border-r border-[#383838] flex flex-col bg-[#202020]">
            <form onSubmit={handleCreateRole} className="p-3 border-b border-[#383838] space-y-2">
              <div className="text-[12px] font-semibold">New Role</div>
              <input
                type="text"
                placeholder="Role name (e.g. viewer)"
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                required
                className="w-full h-7 px-2 bg-[#161616] border border-[#454545] text-[12px] outline-none focus:border-[#0078d7]"
              />
              <input
                type="text"
                placeholder="Description"
                value={newRoleDesc}
                onChange={(e) => setNewRoleDesc(e.target.value)}
                className="w-full h-7 px-2 bg-[#161616] border border-[#454545] text-[12px] outline-none focus:border-[#0078d7]"
              />
              <button
                type="submit"
                disabled={isMutating}
                className="w-full h-7 bg-[#0078d7] hover:bg-[#198ae0] disabled:opacity-60 text-[12px] font-medium"
              >
                Add Role
              </button>
            </form>

            <div className="flex-1 overflow-auto p-2 space-y-1">
              {roles.map((role) => (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => selectRole(role)}
                  className={`w-full text-left px-2.5 py-2 border text-[12px] ${
                    selectedRoleId === role.id
                      ? 'bg-[#0078d7]/30 border-[#0078d7]'
                      : 'bg-[#272727] border-transparent hover:bg-[#303030]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{role.name}</span>
                    <span className="text-[10.5px] text-white/60">{role.appIds.length} apps</span>
                  </div>
                  {role.isSystem && (
                    <span className="text-[10px] text-[#4cc2ff]">System Role</span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Right: App permissions editor */}
          <div className="flex-1 overflow-auto p-4">
            {selectedRole ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[15px] font-semibold">
                      Role: {selectedRole.name}
                    </h3>
                    <input
                      type="text"
                      value={editingRoleDesc}
                      onChange={(e) => setEditingRoleDesc(e.target.value)}
                      placeholder="Role description"
                      className="mt-1 w-80 h-7 px-2 bg-[#161616] border border-[#454545] text-[12px] outline-none focus:border-[#0078d7]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    {!selectedRole.isSystem && (
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => deleteRoleMutation.mutate(selectedRole)}
                        className="px-3 py-1.5 text-[12px] bg-[#6e1f1f] hover:bg-[#8a2828] disabled:opacity-60 border border-[#9b3434]"
                      >
                        Delete Role
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={handleSaveRolePermissions}
                      className="px-3 py-1.5 text-[12px] bg-[#0078d7] hover:bg-[#198ae0] disabled:opacity-60 font-medium"
                    >
                      Save Permissions
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setEditingAppIds(apps.map((a) => a.id))}
                    className="px-2 py-1 bg-[#2d2d2d] hover:bg-[#3a3a3a] border border-[#454545]"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingAppIds([])}
                    className="px-2 py-1 bg-[#2d2d2d] hover:bg-[#3a3a3a] border border-[#454545]"
                  >
                    Clear All
                  </button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                  {apps.map((app) => {
                    const checked = editingAppIds.includes(app.id);
                    return (
                      <label
                        key={app.id}
                        className={`flex items-center gap-2 p-2 border cursor-pointer text-[12px] ${
                          checked
                            ? 'bg-[#0078d7]/20 border-[#0078d7]'
                            : 'bg-[#242424] border-[#383838] hover:bg-[#2d2d2d]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setEditingAppIds((prev) =>
                              e.target.checked
                                ? [...prev, app.id]
                                : prev.filter((id) => id !== app.id),
                            );
                          }}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{app.name}</div>
                          <div className="text-[10.5px] text-white/50">{app.category}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="text-sm text-white/60">Select a role on the left to configure apps.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
