import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  createGroup,
  createUser,
  deleteGroup,
  deleteUser,
  isEndpointMissing,
  listGroups,
  listUsers,
} from "../api/client";
import {
  ENDPOINTS,
  type NasGroup,
  type NasUser,
  type Role,
} from "../api/endpoints";
import { ConfirmDialog, Modal } from "../components/Modal";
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
import { formatDateTime, formatRole } from "../lib/format";

const ROLE_OPTIONS: Array<{ value: Role; label: string }> = [
  { value: "administrator", label: "管理员" },
  { value: "operator", label: "运维" },
  { value: "user", label: "用户" },
  { value: "readonly", label: "只读" },
];

interface UserFormState {
  username: string;
  password: string;
  role: Role;
  hostUid: string;
}

interface GroupFormState {
  name: string;
  gid: string;
  description: string;
}

interface FormError {
  code: string;
  message: string;
  detail?: string;
}

function emptyUserForm(): UserFormState {
  return { username: "", password: "", role: "user", hostUid: "" };
}

function emptyGroupForm(): GroupFormState {
  return { name: "", gid: "", description: "" };
}

function userStatusTone(status: string | null | undefined): "ok" | "warn" | "neutral" {
  if (!status) return "neutral";
  return status === "active" ? "ok" : "warn";
}

export function UsersPage() {
  const { requestReauth } = useReauth();
  const [notice, setNotice] = useState<ActionNotice | null>(null);

  const [userOpen, setUserOpen] = useState(false);
  const [userForm, setUserForm] = useState<UserFormState>(emptyUserForm);
  const [userError, setUserError] = useState<FormError | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);

  const [groupOpen, setGroupOpen] = useState(false);
  const [groupForm, setGroupForm] = useState<GroupFormState>(emptyGroupForm);
  const [groupError, setGroupError] = useState<FormError | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [deleteUserTarget, setDeleteUserTarget] = useState<NasUser | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<NasGroup | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const openUserModal = () => {
    setUserForm(emptyUserForm());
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

  const handleCreateUser = async () => {
    if (creatingUser) return;
    const username = userForm.username.trim();
    if (!username) {
      setUserError({ code: "request.validation_failed", message: "请输入用户名" });
      return;
    }
    if (!userForm.password) {
      setUserError({ code: "request.validation_failed", message: "请输入初始密码" });
      return;
    }
    const hostUid = userForm.hostUid.trim();
    if (hostUid && !/^\d+$/.test(hostUid)) {
      setUserError({ code: "request.validation_failed", message: "宿主 UID 必须是非负整数" });
      return;
    }

    setCreatingUser(true);
    setUserError(null);
    try {
      const authorized = await requestReauth({
        op: "user.create",
        target: username,
        actionLabel: `创建用户「${username}」`,
        summary: (
          <>
            角色 {ROLE_OPTIONS.find((option) => option.value === userForm.role)?.label}
            {hostUid ? ` · 宿主 UID ${hostUid}` : ""}
          </>
        ),
        digest: {
          username,
          role: userForm.role,
          host_uid: hostUid ? Number(hostUid) : null,
        },
      });
      if (!authorized) return;

      await createUser({
        username,
        password: userForm.password,
        role: userForm.role,
        host_uid: hostUid ? Number(hostUid) : undefined,
      });
      setUserOpen(false);
      setUserForm(emptyUserForm());
      setNotice({ tone: "ok", title: "用户已创建", message: username });
      void usersQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setUserOpen(false);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但用户创建接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.users,
        });
      } else if (error instanceof ApiError) {
        setUserError({ code: error.code, message: error.message, detail: error.detail });
      } else {
        setUserError({ code: "internal.error", message: "创建用户失败" });
      }
    } finally {
      setCreatingUser(false);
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
      const authorized = await requestReauth({
        op: "group.create",
        target: name,
        actionLabel: `创建用户组「${name}」`,
        summary: <>{gid ? `GID ${gid}` : "GID 由系统分配"}</>,
        digest: { name, gid: gid ? Number(gid) : null },
      });
      if (!authorized) return;

      await createGroup({
        name,
        description: groupForm.description.trim() || undefined,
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

  const handleDeleteUser = async () => {
    if (!deleteUserTarget || deleteBusy) return;
    const target = deleteUserTarget;
    setDeleteBusy(true);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "user.delete",
        target: target.username,
        actionLabel: `删除用户「${target.username}」`,
        summary: <>角色 {formatRole(target.role)} · ovoNAS 用户 #{target.id}</>,
        digest: { user_id: target.id, username: target.username },
      });
      if (!authorized) return;

      await deleteUser(target.id);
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

  const handleDeleteGroup = async () => {
    if (!deleteGroupTarget || deleteBusy) return;
    const target = deleteGroupTarget;
    setDeleteBusy(true);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "group.delete",
        target: target.name,
        actionLabel: `删除用户组「${target.name}」`,
        summary: <>{target.member_count ?? target.members?.length ?? 0} 名成员</>,
        digest: { group_id: target.id, name: target.name },
      });
      if (!authorized) return;

      await deleteGroup(target.id);
      setDeleteGroupTarget(null);
      setNotice({ tone: "ok", title: "用户组已删除", message: target.name });
      void groupsQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setDeleteGroupTarget(null);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但删除用户组接口尚未提供。",
          method: "DELETE",
          path: ENDPOINTS.group(target.id),
        });
      } else if (error instanceof ApiError) {
        setDeleteGroupTarget(null);
        setNotice({
          tone: "error",
          title: "删除用户组失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
            </>
          ),
        });
      } else {
        setDeleteGroupTarget(null);
        setNotice({ tone: "error", title: "删除用户组失败", message: "发生未知错误" });
      }
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="身份与权限"
        title="用户与用户组"
        lead="ovoNAS 用户与宿主机 UID/GID 映射；共享权限在同一处配置。删除用户与创建用户都需要重新认证。"
        actions={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={openUserModal}
            >
              <Icon name="plus" size={16} /> 新建用户
            </button>
            <button type="button" className="button button--outline" onClick={openGroupModal}>
              <Icon name="plus" size={16} /> 新建用户组
            </button>
          </>
        }
      />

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
            description="需要返回 id、username、role、host_uid、groups 与状态。"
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
              <button type="button" className="button button--outline" onClick={openUserModal}>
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
                  <th>宿主 UID</th>
                  <th>用户组</th>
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
                      <span className="tag">{formatRole(user.role)}</span>
                    </td>
                    <td className="mono">{user.host_uid ?? "—"}</td>
                    <td className="cell-wrap">
                      {user.groups && user.groups.length > 0 ? user.groups.join(", ") : <span className="muted">—</span>}
                    </td>
                    <td>
                      <StatusBadge tone={userStatusTone(user.status)}>
                        {user.status === "disabled" ? "已禁用" : user.status === "active" ? "正常" : "未知"}
                      </StatusBadge>
                      {user.last_login_at ? (
                        <div className="cell-sub">上次登录 {formatDateTime(user.last_login_at)}</div>
                      ) : null}
                    </td>
                    <td className="actions-col">
                      <button
                        type="button"
                        className="icon-button icon-button--sm"
                        title="删除用户（需要重新认证）"
                        aria-label={`删除用户 ${user.username}`}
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
            description="需要返回 id、name、gid、description 与成员数。"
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
                  <th>描述</th>
                  <th>成员</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {(groupsQuery.data ?? []).map((group) => (
                  <tr key={group.id}>
                    <td className="cell-main">{group.name}</td>
                    <td className="mono">{group.gid ?? "—"}</td>
                    <td className="cell-wrap">{group.description ?? <span className="muted">—</span>}</td>
                    <td>
                      <span className="num">
                        {group.member_count ?? group.members?.length ?? 0}
                      </span>
                      {group.members && group.members.length > 0 ? (
                        <div className="cell-sub cell-wrap">{group.members.join(", ")}</div>
                      ) : null}
                    </td>
                    <td className="actions-col">
                      <button
                        type="button"
                        className="icon-button icon-button--sm"
                        title="删除用户组（需要重新认证）"
                        aria-label={`删除用户组 ${group.name}`}
                        onClick={() => setDeleteGroupTarget(group)}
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

      <Modal
        open={userOpen}
        onClose={creatingUser ? () => undefined : () => setUserOpen(false)}
        title="新建用户"
        subtitle="创建后会写入审计日志，并映射到宿主机 UID/GID"
        footer={
          <>
            <button type="button" className="button button--outline" onClick={() => setUserOpen(false)} disabled={creatingUser}>
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleCreateUser()}
              disabled={creatingUser}
            >
              {creatingUser ? "创建中…" : "重新认证并创建"}
            </button>
          </>
        }
      >
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreateUser();
          }}
        >
          {userError ? (
            <div className="alert alert--error" role="alert">
              <strong>{userError.message}</strong>
              <p className="mono">{userError.code}</p>
              {userError.detail ? <p className="muted">{userError.detail}</p> : null}
            </div>
          ) : null}

          <label className="field">
            <span>用户名</span>
            <input
              value={userForm.username}
              onChange={(event) => setUserForm((form) => ({ ...form, username: event.target.value }))}
              placeholder="alice"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>初始密码</span>
            <input
              type="password"
              value={userForm.password}
              onChange={(event) => setUserForm((form) => ({ ...form, password: event.target.value }))}
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </label>
          <div className="field-row">
            <label className="field">
              <span>角色</span>
              <select
                value={userForm.role}
                onChange={(event) =>
                  setUserForm((form) => ({ ...form, role: event.target.value as Role }))
                }
              >
                {ROLE_OPTIONS.map((option) => (
                  <option value={option.value} key={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>宿主 UID（可选）</span>
              <input
                inputMode="numeric"
                value={userForm.hostUid}
                onChange={(event) => setUserForm((form) => ({ ...form, hostUid: event.target.value }))}
                placeholder="1001"
              />
            </label>
          </div>
          <p className="muted">
            密码复杂度由后端策略校验；用户文件访问始终以映射后的宿主机 UID/GID 执行。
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
          <label className="field">
            <span>描述</span>
            <textarea
              value={groupForm.description}
              onChange={(event) =>
                setGroupForm((form) => ({ ...form, description: event.target.value }))
              }
              placeholder="媒体目录读写"
              rows={3}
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

      <ConfirmDialog
        open={deleteGroupTarget !== null}
        title="删除用户组"
        danger
        busy={deleteBusy}
        confirmLabel="重新认证并删除"
        onCancel={() => {
          if (!deleteBusy) setDeleteGroupTarget(null);
        }}
        onConfirm={() => void handleDeleteGroup()}
      >
        {deleteGroupTarget ? (
          <>
            <p>
              将删除用户组 <strong>{deleteGroupTarget.name}</strong>。
            </p>
            <p className="muted">组内用户不会被删除，但会失去该组带来的共享权限。</p>
          </>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
