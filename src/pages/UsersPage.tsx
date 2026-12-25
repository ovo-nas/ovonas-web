import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  addGroupMember,
  createGroup,
  createUser,
  deleteUser,
  getNextUserHostIds,
  isEndpointMissing,
  listGroups,
  listUsers,
  removeGroupMember,
  updateUser,
} from "../api/client";
import {
  ENDPOINTS,
  type NasUser,
  type Role,
  type UpdateUserRequest,
} from "../api/endpoints";
import { ConfirmDialog, Modal } from "../components/Modal";
import { Select } from "../components/Select";
import { Icon } from "../components/Icon";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { StatusBadge } from "../components/StatusBadge";
import { formatRole } from "../lib/format";

const ROLE_OPTIONS: Array<{ value: Role; label: string; description: string }> = [
  { value: "administrator", label: "管理员", description: "完整管理权限：用户、存储、共享与系统设置" },
  { value: "operator", label: "运维", description: "日常运维：存储与共享管理，用户管理只读" },
  { value: "user", label: "普通用户（默认）", description: "适合大多数用户：日常文件访问与共享" },
  { value: "readonly", label: "只读", description: "只能查看系统信息与文件，不能执行写操作" },
];

interface UserFormState {
  username: string;
  displayName: string;
  password: string;
  role: Role;
  hostUid: string;
  hostGid: string;
  disabled: boolean;
}

interface GroupFormState {
  name: string;
  gid: string;
}

interface FormError {
  code: string;
  message: string;
  detail?: string;
}

function emptyUserForm(): UserFormState {
  return {
    username: "",
    displayName: "",
    password: "",
    role: "user",
    hostUid: "",
    hostGid: "",
    disabled: false,
  };
}

function emptyGroupForm(): GroupFormState {
  return { name: "", gid: "" };
}

function userStatusTone(status: string | null | undefined): "ok" | "warn" | "neutral" {
  if (!status) return "neutral";
  return status === "active" ? "ok" : "warn";
}

export function UsersPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { requestReauth } = useReauth();
  const [notice, setNotice] = useState<ActionNotice | null>(null);

  const [userOpen, setUserOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<NasUser | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>(emptyUserForm);
  const [userError, setUserError] = useState<FormError | null>(null);
  const [savingUser, setSavingUser] = useState(false);

  const [groupOpen, setGroupOpen] = useState(false);
  const [groupForm, setGroupForm] = useState<GroupFormState>(emptyGroupForm);
  const [groupError, setGroupError] = useState<FormError | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [memberGroupId, setMemberGroupId] = useState<number | null>(null);
  const [memberBusyId, setMemberBusyId] = useState<number | null>(null);
  const [memberError, setMemberError] = useState<FormError | null>(null);

  const [deleteUserTarget, setDeleteUserTarget] = useState<NasUser | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadAutoHostIds = async () => {
    try {
      const ids = await getNextUserHostIds();
      setUserForm((form) => ({
        ...form,
        hostUid: String(ids.host_uid),
        hostGid: String(ids.host_gid),
      }));
    } catch {
      // 提交时会再次请求并展示错误。
    }
  };

  const openCreateUserModal = () => {
    setEditingUser(null);
    setUserForm(emptyUserForm());
    setUserError(null);
    setUserOpen(true);
    void loadAutoHostIds();
  };

  const openEditUserModal = (user: NasUser) => {
    setEditingUser(user);
    setUserForm({
      username: user.username,
      displayName: user.display_name ?? "",
      password: "",
      role: user.role as Role,
      hostUid: user.host_uid == null ? "" : String(user.host_uid),
      hostGid: user.host_gid == null ? "" : String(user.host_gid),
      disabled: Boolean(user.disabled),
    });
    setUserError(null);
    setUserOpen(true);
  };

  const openGroupModal = () => {
    setGroupForm(emptyGroupForm());
    setGroupError(null);
    setGroupOpen(true);
  };

  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: ({ signal }) => listUsers(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const groupsQuery = useQuery({
    queryKey: ["groups"],
    queryFn: ({ signal }) => listGroups(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const handleSaveUser = async () => {
    if (savingUser) return;
    const username = userForm.username.trim();
    if (!username) {
      setUserError({ code: "request.validation_failed", message: "请输入用户名" });
      return;
    }
    const isEdit = editingUser !== null;
    if (!isEdit && !userForm.password) {
      setUserError({ code: "request.validation_failed", message: "请输入初始密码" });
      return;
    }
    if (userForm.password && userForm.password.length < 8) {
      setUserError({ code: "request.validation_failed", message: "密码至少需要 8 个字符" });
      return;
    }
    let hostUid = userForm.hostUid.trim();
    let hostGid = userForm.hostGid.trim();
    if (!isEdit && (!hostUid || !hostGid)) {
      setSavingUser(true);
      try {
        const ids = await getNextUserHostIds();
        hostUid = String(ids.host_uid);
        hostGid = String(ids.host_gid);
        setUserForm((form) => ({ ...form, hostUid, hostGid }));
      } catch (error) {
        setSavingUser(false);
        if (error instanceof ApiError) {
          setUserError({ code: error.code, message: error.message, detail: error.detail });
        } else {
          setUserError({ code: "internal.error", message: "自动分配宿主机 UID/GID 失败" });
        }
        return;
      }
      setSavingUser(false);
    }
    if (!hostUid || !hostGid) {
      setUserError({
        code: "request.validation_failed",
        message: "宿主机 UID/GID 自动分配失败，请重试",
      });
      return;
    }
    if (!/^\d+$/.test(hostUid) || !/^\d+$/.test(hostGid)) {
      setUserError({ code: "request.validation_failed", message: "宿主机 UID/GID 必须是非负整数" });
      return;
    }
    const hostUidNumber = Number(hostUid);
    const hostGidNumber = Number(hostGid);
    const displayName = userForm.displayName.trim();
    const roleLabel = ROLE_OPTIONS.find((option) => option.value === userForm.role)?.label;

    setSavingUser(true);
    setUserError(null);
    try {
      if (!isEdit) {
        const authorized = await requestReauth({
          op: "user.create",
          target: username,
          actionLabel: `创建用户「${username}」`,
          summary: (
            <>
              角色 {roleLabel}
              {` · 宿主 UID ${hostUidNumber} · GID ${hostGidNumber}`}
            </>
          ),
          digest: { username, uid: hostUidNumber, gid: hostGidNumber },
        });
        if (!authorized) return;

        await createUser({
          username,
          display_name: displayName || undefined,
          password: userForm.password,
          role: userForm.role,
          host_uid: hostUidNumber,
          host_gid: hostGidNumber,
          disabled: userForm.disabled,
        });
        setUserOpen(false);
        setUserForm(emptyUserForm());
        setNotice({ tone: "ok", title: "用户已创建", message: username });
        void usersQuery.refetch();
        return;
      }

      const target = editingUser;
      const payload: UpdateUserRequest = {};
      if (username !== target.username) payload.username = username;
      if (displayName !== (target.display_name ?? "")) payload.display_name = displayName;
      if (userForm.role !== target.role) payload.role = userForm.role;
      if (target.host_uid == null || hostUidNumber !== target.host_uid) {
        payload.host_uid = hostUidNumber;
      }
      if (target.host_gid == null || hostGidNumber !== target.host_gid) {
        payload.host_gid = hostGidNumber;
      }
      if (userForm.disabled !== Boolean(target.disabled)) payload.disabled = userForm.disabled;
      if (userForm.password) payload.password = userForm.password;

      if (Object.keys(payload).length === 0) {
        setUserOpen(false);
        return;
      }

      const identityChanged =
        payload.username !== undefined ||
        payload.host_uid !== undefined ||
        payload.host_gid !== undefined;
      if (identityChanged) {
        const authorized = await requestReauth({
          op: "user.update",
          target: username,
          actionLabel: `修改用户「${target.username}」`,
          summary: (
            <>
              用户名 {username} · 宿主 UID {hostUidNumber} · GID {hostGidNumber}
            </>
          ),
          digest: { username, uid: hostUidNumber, gid: hostGidNumber },
        });
        if (!authorized) return;
      }

      await updateUser(target.id, payload);
      setUserOpen(false);
      setEditingUser(null);
      setUserForm(emptyUserForm());
      setNotice({ tone: "ok", title: "用户已更新", message: username });
      void usersQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setUserOpen(false);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: isEdit ? "重新认证已通过，但用户更新接口尚未提供。" : "重新认证已通过，但用户创建接口尚未提供。",
          method: isEdit ? "PATCH" : "POST",
          path: isEdit && editingUser ? ENDPOINTS.user(editingUser.id) : ENDPOINTS.users,
        });
      } else if (error instanceof ApiError) {
        setUserError({ code: error.code, message: error.message, detail: error.detail });
      } else {
        setUserError({
          code: "internal.error",
          message: isEdit ? "更新用户失败" : "创建用户失败",
        });
      }
    } finally {
      setSavingUser(false);
    }
  };

  const handleCreateGroup = async () => {
    if (creatingGroup) return;
    const name = groupForm.name.trim();
    if (!name) {
      setGroupError({ code: "request.validation_failed", message: "请输入用户组名称" });
      return;
    }
    const gid = groupForm.gid.trim();
    if (gid && !/^\d+$/.test(gid)) {
      setGroupError({ code: "request.validation_failed", message: "GID 必须是非负整数" });
      return;
    }

    setCreatingGroup(true);
    setGroupError(null);
    try {
      await createGroup({
        name,
        gid: gid ? Number(gid) : undefined,
      });
      setGroupOpen(false);
      setGroupForm(emptyGroupForm());
      setNotice({ tone: "ok", title: "用户组已创建", message: name });
      void groupsQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setGroupOpen(false);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但用户组创建接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.groups,
        });
      } else if (error instanceof ApiError) {
        setGroupError({ code: error.code, message: error.message, detail: error.detail });
      } else {
        setGroupError({ code: "internal.error", message: "创建用户组失败" });
      }
    } finally {
      setCreatingGroup(false);
    }
  };

  const toggleGroupMember = async (groupId: number, userId: number, inGroup: boolean) => {
    if (memberBusyId !== null) return;
    setMemberBusyId(userId);
    setMemberError(null);
    try {
      if (inGroup) {
        await removeGroupMember(groupId, userId);
      } else {
        await addGroupMember(groupId, userId);
      }
      await groupsQuery.refetch();
    } catch (error) {
      if (error instanceof ApiError) {
        setMemberError({ code: error.code, message: error.message, detail: error.detail });
      } else {
        setMemberError({ code: "internal.error", message: "更新组成员失败" });
      }
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteUserTarget || deleteBusy) return;
    const target = deleteUserTarget;
    setDeleteBusy(true);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "user.delete",
        target: `user:${target.id}`,
        actionLabel: `删除用户「${target.username}」`,
        summary: (
          <>
            角色 {formatRole(target.role)} · ovoNAS 用户 #{target.id}
            <br />
            将同时删除该用户的 Linux 账号与用户态 Podman 容器/镜像；存储池文件保留。
          </>
        ),
        digest: { user_id: target.id, username: target.username },
      });
      if (!authorized) return;

      await deleteUser(target.id, target.username);
      setDeleteUserTarget(null);
      setNotice({ tone: "ok", title: "用户已删除", message: target.username });
      void usersQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setDeleteUserTarget(null);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但删除用户接口尚未提供。",
          method: "DELETE",
          path: ENDPOINTS.user(target.id),
        });
      } else if (error instanceof ApiError) {
        setDeleteUserTarget(null);
        setNotice({
          tone: "error",
          title: "删除用户失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
            </>
          ),
        });
      } else {
        setDeleteUserTarget(null);
        setNotice({ tone: "error", title: "删除用户失败", message: "发生未知错误" });
      }
    } finally {
      setDeleteBusy(false);
    }
  };


  const createActions = (
    <>
      <button
        type="button"
        className="button button--outline"
        onClick={openCreateUserModal}
      >
        <Icon name="plus" size={16} /> 新建用户
      </button>
      <button type="button" className="button button--outline" onClick={openGroupModal}>
        <Icon name="plus" size={16} /> 新建用户组
      </button>
    </>
  );

  return (
    <div className="stack">
      {embedded ? (
        <div className="file-toolbar">
          <span className="file-toolbar__count">
            {usersQuery.data?.length ?? 0} 位用户 · {groupsQuery.data?.length ?? 0} 个用户组
          </span>
          <div className="toolbar">{createActions}</div>
        </div>
      ) : (
        <PageHeader
          eyebrow="身份与权限"
          title="用户与用户组"
          actions={createActions}
        />
      )}

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">用户</h2>
            <p className="card__hint">角色决定 API 权限；只读账号不能执行任何写操作。</p>
          </div>
          <div className="button-row">
            {usersQuery.data ? <span className="tag">{usersQuery.data.length} 人</span> : null}
            <button type="button" className="icon-button icon-button--sm" onClick={() => void usersQuery.refetch()} title="刷新">
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>

        {usersQuery.isPending ? (
          <TableSkeleton rows={4} columns={5} label="正在读取用户…" />
        ) : isEndpointMissing(usersQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.users}
            description="需要返回 id、username、role、host_uid、host_gid、disabled 与时间戳。"
            onRetry={() => void usersQuery.refetch()}
          />
        ) : usersQuery.isError ? (
          <ErrorPanel
            error={usersQuery.error}
            title="无法读取用户列表"
            onRetry={() => void usersQuery.refetch()}
          />
        ) : (usersQuery.data?.length ?? 0) === 0 ? (
          <EmptyPanel
            icon="users"
            title="还没有用户"
            description="至少保留一个管理员账号；创建用户需要宿主机 sudo 密码二次认证。"
            action={
              <button type="button" className="button button--outline" onClick={openCreateUserModal}>
                <Icon name="plus" size={16} /> 新建用户
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>用户名</th>
                  <th>角色</th>
                  <th>宿主 UID / GID</th>
                  <th>显示名</th>
                  <th>状态</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {(usersQuery.data ?? []).map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="cell-main">{user.username}</div>
                      <div className="cell-sub">#{user.id}</div>
                    </td>
                    <td>
                      {user.is_super_admin ? (
                        <span
                          className="tag tag--locked"
                          title="受保护的超级管理员：不可删除、禁用或降级"
                        >
                          <Icon name="lock" size={12} /> 超级管理员
                        </span>
                      ) : (
                        <span className="tag">{formatRole(user.role)}</span>
                      )}
                    </td>
                    <td className="mono">
                      {user.host_uid ?? "—"} / {user.host_gid ?? "—"}
                    </td>
                    <td className="cell-wrap">
                      {user.display_name ?? <span className="muted">—</span>}
                    </td>
                    <td>
                      <StatusBadge tone={userStatusTone(user.disabled ? "disabled" : "active")}>
                        {user.disabled ? "已禁用" : "正常"}
                      </StatusBadge>
                    </td>
                    <td className="actions-col">
                      <button
                        type="button"
                        className="icon-button icon-button--sm"
                        title="编辑用户"
                        aria-label={`编辑用户 ${user.username}`}
                        onClick={() => openEditUserModal(user)}
                      >
                        <Icon name="edit" size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--sm"
                        title={
                          user.is_super_admin
                            ? "超级管理员不可删除"
                            : "删除用户（需要重新认证）"
                        }
                        aria-label={`删除用户 ${user.username}`}
                        disabled={Boolean(user.is_super_admin)}
                        onClick={() => setDeleteUserTarget(user)}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">用户组</h2>
            <p className="card__hint">用户组映射到宿主机 GID，用于共享权限。</p>
          </div>
          <div className="button-row">
            {groupsQuery.data ? <span className="tag">{groupsQuery.data.length} 个</span> : null}
            <button type="button" className="icon-button icon-button--sm" onClick={() => void groupsQuery.refetch()} title="刷新">
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>

        {groupsQuery.isPending ? (
          <TableSkeleton rows={3} columns={4} label="正在读取用户组…" />
        ) : isEndpointMissing(groupsQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.groups}
            description="需要返回 id、name、gid 与成员列表。"
            onRetry={() => void groupsQuery.refetch()}
          />
        ) : groupsQuery.isError ? (
          <ErrorPanel
            error={groupsQuery.error}
            title="无法读取用户组列表"
            onRetry={() => void groupsQuery.refetch()}
          />
        ) : (groupsQuery.data?.length ?? 0) === 0 ? (
          <EmptyPanel
            icon="users"
            title="还没有用户组"
            description="用户组用于批量授权；也可以直接使用宿主机已有组。"
            action={
              <button type="button" className="button button--outline" onClick={openGroupModal}>
                <Icon name="plus" size={16} /> 新建用户组
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>GID</th>
                  <th>成员</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {(groupsQuery.data ?? []).map((group) => (
                  <tr key={group.id}>
                    <td className="cell-main">{group.name}</td>
                    <td className="mono">{group.gid}</td>
                    <td>
                      <span className="num">{group.members.length}</span>
                      {group.members.length > 0 ? (
                        <div className="cell-sub cell-wrap">
                          {group.members.map((member) => member.username).join(", ")}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button button--outline button--sm"
                        onClick={() => {
                          setMemberError(null);
                          setMemberGroupId(group.id);
                        }}
                      >
                        管理成员
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={userOpen}
        onClose={savingUser ? () => undefined : () => setUserOpen(false)}
        title={editingUser ? "编辑用户" : "新建用户"}
        subtitle={
          editingUser
            ? `用户 #${editingUser.id} · 修改后会写入审计日志`
            : "创建后会写入审计日志，并映射到宿主机 UID/GID"
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setUserOpen(false)}
              disabled={savingUser}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleSaveUser()}
              disabled={savingUser}
            >
              {savingUser
                ? "保存中…"
                : editingUser
                  ? "保存修改"
                  : "重新认证并创建"}
            </button>
          </>
        }
      >
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSaveUser();
          }}
        >
          {userError ? (
            <div className="alert alert--error" role="alert">
              <strong>{userError.message}</strong>
              <p className="mono">{userError.code}</p>
              {userError.detail ? <p className="muted">{userError.detail}</p> : null}
            </div>
          ) : null}

          <div className="field-row">
            <label className="field">
              <span>用户名</span>
              <input
                value={userForm.username}
                onChange={(event) =>
                  setUserForm((form) => ({ ...form, username: event.target.value }))
                }
                placeholder="alice"
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>显示名（昵称）</span>
              <input
                value={userForm.displayName}
                onChange={(event) =>
                  setUserForm((form) => ({ ...form, displayName: event.target.value }))
                }
                placeholder="可选"
                autoComplete="off"
              />
            </label>
          </div>
          {editingUser?.is_super_admin ? (
            <p className="modal-hint muted">
              此账号是首次安装创建的受保护超级管理员：不可删除、禁用或降级，仅可修改昵称、密码等资料。
            </p>
          ) : null}
          <div className="field-row">
            <label className="field">
              <span>{editingUser ? "新密码（留空不修改）" : "初始密码"}</span>
              <input
                type="password"
                value={userForm.password}
                onChange={(event) =>
                  setUserForm((form) => ({ ...form, password: event.target.value }))
                }
                placeholder={editingUser ? "留空保持不变" : "••••••••"}
                autoComplete="new-password"
              />
            </label>
            {editingUser ? (
              <label
                className={`checkbox${editingUser.is_super_admin ? " checkbox--locked" : ""}`}
                title={
                  editingUser.is_super_admin
                    ? "超级管理员受保护，不可禁用"
                    : undefined
                }
              >
                <input
                  type="checkbox"
                  checked={userForm.disabled}
                  disabled={Boolean(editingUser.is_super_admin)}
                  onChange={(event) =>
                    setUserForm((form) => ({ ...form, disabled: event.target.checked }))
                  }
                />
                <span>
                  {editingUser.is_super_admin
                    ? "禁用该用户（受保护，不可操作）"
                    : "禁用该用户（禁止登录）"}
                </span>
              </label>
            ) : null}
          </div>
          <div className="field">
            <span className="field__label-row">
              角色与权限
              {editingUser?.is_super_admin ? (
                <span className="locked-hint">
                  <Icon name="lock" size={12} /> 已锁定
                </span>
              ) : null}
            </span>
            <Select
              value={userForm.role}
              options={ROLE_OPTIONS}
              disabled={Boolean(editingUser?.is_super_admin)}
              onChange={(next) => setUserForm((form) => ({ ...form, role: next as Role }))}
              ariaLabel="角色"
            />
          </div>
          <div className="field-row">
            <label className="field">
              <span>{editingUser ? "宿主 UID" : "宿主 UID（自动分配）"}</span>
              <input
                inputMode="numeric"
                value={userForm.hostUid}
                disabled={!editingUser}
                onChange={(event) =>
                  setUserForm((form) => ({ ...form, hostUid: event.target.value }))
                }
                placeholder={editingUser ? "1001" : "自动分配中…"}
              />
            </label>
            <label className="field">
              <span>{editingUser ? "宿主 GID" : "宿主 GID（自动分配）"}</span>
              <input
                inputMode="numeric"
                value={userForm.hostGid}
                disabled={!editingUser}
                onChange={(event) =>
                  setUserForm((form) => ({ ...form, hostGid: event.target.value }))
                }
                placeholder={editingUser ? "1001" : "自动分配中…"}
              />
            </label>
          </div>
          <p className="modal-hint muted">
            {editingUser
              ? "修改用户名会同步重命名 Linux 账号；修改 UID/GID 会同步调整 Linux 账号（不自动递归 chown 旧文件）；以上需要重新认证。修改密码会同步更新 Linux 账号密码（Web/WebDAV/FTP/SMB/二次认证统一）并吊销现有会话。"
              : "宿主 UID/GID 会自动分配并显示在上方，同时创建同名 Linux 用户与用户组；已存在的同名 Linux 账号或已被占用的 UID/GID 会被拒绝，禁止通过创建用户接管宿主账号。"}
          </p>
        </form>
      </Modal>

      <Modal
        open={groupOpen}
        onClose={creatingGroup ? () => undefined : () => setGroupOpen(false)}
        title="新建用户组"
        subtitle="用户组映射到宿主机 GID"
        footer={
          <>
            <button type="button" className="button button--outline" onClick={() => setGroupOpen(false)} disabled={creatingGroup}>
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleCreateGroup()}
              disabled={creatingGroup}
            >
              {creatingGroup ? "创建中…" : "重新认证并创建"}
            </button>
          </>
        }
      >
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreateGroup();
          }}
        >
          {groupError ? (
            <div className="alert alert--error" role="alert">
              <strong>{groupError.message}</strong>
              <p className="mono">{groupError.code}</p>
              {groupError.detail ? <p className="muted">{groupError.detail}</p> : null}
            </div>
          ) : null}

          <label className="field">
            <span>名称</span>
            <input
              value={groupForm.name}
              onChange={(event) => setGroupForm((form) => ({ ...form, name: event.target.value }))}
              placeholder="media"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>GID（可选）</span>
            <input
              inputMode="numeric"
              value={groupForm.gid}
              onChange={(event) => setGroupForm((form) => ({ ...form, gid: event.target.value }))}
              placeholder="留空由系统分配"
            />
          </label>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteUserTarget !== null}
        title="删除用户"
        danger
        busy={deleteBusy}
        confirmLabel="重新认证并删除"
        onCancel={() => {
          if (!deleteBusy) setDeleteUserTarget(null);
        }}
        onConfirm={() => void handleDeleteUser()}
      >
        {deleteUserTarget ? (
          <>
            <p>
              将删除 ovoNAS 用户 <strong>{deleteUserTarget.username}</strong>（#{deleteUserTarget.id}）。
            </p>
            <p className="muted">用户名下的文件不会被删除；共享权限与登录凭据会失效。</p>
          </>
        ) : null}
      </ConfirmDialog>

      {(() => {
        const group = (groupsQuery.data ?? []).find((item) => item.id === memberGroupId);
        const users = usersQuery.data ?? [];
        const memberIds = new Set(group?.members.map((member) => member.id) ?? []);
        return (
          <Modal
            open={memberGroupId !== null}
            onClose={() => {
              if (memberBusyId === null) {
                setMemberGroupId(null);
                setMemberError(null);
              }
            }}
            title={group ? `管理组成员 · ${group.name}` : "管理组成员"}
            subtitle="组成员会应用到以该组授权的文件共享"
            size="md"
            footer={
              <button
                type="button"
                className="button button--outline"
                onClick={() => {
                  setMemberGroupId(null);
                  setMemberError(null);
                }}
                disabled={memberBusyId !== null}
              >
                完成
              </button>
            }
          >
            <div className="stack">
              {memberError ? (
                <div className="alert alert--error" role="alert">
                  <strong>{memberError.message}</strong>
                  <p className="mono">{memberError.code}</p>
                  {memberError.detail ? <p className="muted">{memberError.detail}</p> : null}
                </div>
              ) : null}
              {!group ? (
                <p className="muted">用户组不存在或已被删除。</p>
              ) : users.length === 0 ? (
                <p className="muted">还没有可加入组的用户。</p>
              ) : (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>用户</th>
                        <th>状态</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((user) => {
                        const inGroup = memberIds.has(user.id);
                        return (
                          <tr key={user.id}>
                            <td className="cell-main">
                              {user.username}
                              {user.display_name ? (
                                <div className="cell-sub">{user.display_name}</div>
                              ) : null}
                            </td>
                            <td>
                              {inGroup ? (
                                <span className="tag tag--ok">已在组中</span>
                              ) : (
                                <span className="muted">未加入</span>
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="button button--outline button--sm"
                                disabled={memberBusyId !== null}
                                onClick={() => void toggleGroupMember(group.id, user.id, inGroup)}
                              >
                                {memberBusyId === user.id
                                  ? "处理中…"
                                  : inGroup
                                    ? "移出"
                                    : "加入"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

    </div>
  );
}
