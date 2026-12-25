import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  createShare,
  deleteShare,
  isEndpointMissing,
  listGroups,
  listShares,
  listStoragePools,
  listUsers,
  updateShare,
} from "../api/client";
import { ENDPOINTS, type Share, type ShareProtocol } from "../api/endpoints";
import { Icon } from "../components/Icon";
import { ConfirmDialog, Modal } from "../components/Modal";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { Select } from "../components/Select";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { StatusBadge } from "../components/StatusBadge";

const PROTOCOLS: Array<{ value: ShareProtocol; label: string; hint: string }> = [
  { value: "smb", label: "SMB / CIFS", hint: "适合 Windows、macOS 与电视/播放器" },
  { value: "webdav", label: "WebDAV", hint: "适合跨平台挂载与远程访问" },
  { value: "ftp", label: "FTP", hint: "兼容老旧设备；建议仅内网使用" },
  { value: "nfs", label: "NFS", hint: "适合 Linux 主机挂载；按客户端 CIDR 授权" },
];

const PROTOCOL_LABEL: Record<ShareProtocol, string> = {
  smb: "SMB",
  webdav: "WebDAV",
  ftp: "FTP",
  nfs: "NFS",
};

interface ShareFormState {
  name: string;
  protocol: ShareProtocol;
  poolId: string;
  path: string;
  readOnly: boolean;
  guestOk: boolean;
  enabled: boolean;
  comment: string;
  nfsClients: string;
  allowedUsers: number[];
  allowedGroups: number[];
}

function emptyForm(poolId = ""): ShareFormState {
  return {
    name: "",
    protocol: "smb",
    poolId,
    path: "",
    readOnly: false,
    guestOk: false,
    enabled: true,
    comment: "",
    nfsClients: "",
    allowedUsers: [],
    allowedGroups: [],
  };
}

function formFromShare(share: Share): ShareFormState {
  return {
    name: share.name,
    protocol: share.protocol,
    poolId: share.pool_id,
    path: share.path,
    readOnly: share.read_only,
    guestOk: share.protocol === "smb" ? share.guest_ok : false,
    enabled: share.enabled,
    comment: share.comment ?? "",
    nfsClients: share.nfs_clients,
    allowedUsers: share.allowed_users,
    allowedGroups: share.allowed_groups,
  };
}

interface FormError {
  code: string;
  message: string;
  detail?: string;
}

function errorFrom(caught: unknown): FormError {
  if (caught instanceof ApiError) {
    return { code: caught.code, message: caught.message, detail: caught.detail };
  }
  return { code: "internal.error", message: "操作失败，请稍后重试" };
}

/** 文件共享：SMB / WebDAV / FTP / NFS 的统一管理入口。 */
export function SharesPage() {
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ShareFormState>(() => emptyForm());
  const [formError, setFormError] = useState<FormError | null>(null);
  const [creating, setCreating] = useState(false);
  const [editTarget, setEditTarget] = useState<Share | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Share | null>(null);
  const [deleting, setDeleting] = useState(false);

  const sharesQuery = useQuery({
    queryKey: ["shares"],
    queryFn: ({ signal }) => listShares(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: false,
  });
  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: ({ signal }) => listUsers(signal),
    retry: false,
  });
  const groupsQuery = useQuery({
    queryKey: ["groups"],
    queryFn: ({ signal }) => listGroups(signal),
    retry: false,
  });

  const pools = poolsQuery.data ?? [];
  const users = usersQuery.data ?? [];
  const groups = groupsQuery.data ?? [];
  const poolName = (id: string) => pools.find((pool) => pool.id === id)?.name ?? id.slice(0, 8);

  function openCreate() {
    setEditTarget(null);
    setForm(emptyForm(pools[0]?.id ?? ""));
    setFormError(null);
    setOpen(true);
  }

  function openEdit(share: Share) {
    setEditTarget(share);
    setForm(formFromShare(share));
    setFormError(null);
    setOpen(true);
  }

  function closeModal() {
    if (creating) return;
    setOpen(false);
    setEditTarget(null);
    setFormError(null);
  }

  async function handleSubmit() {
    if (creating) return;
    const name = form.name.trim();
    if (!form.poolId) {
      setFormError({ code: "request.validation_failed", message: "请先选择存储池" });
      return;
    }
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(name)) {
      setFormError({
        code: "request.validation_failed",
        message: "共享名必须以小写字母或数字开头，仅允许小写字母、数字、下划线和连字符，长度 2–32 个字符（不支持中文或空格）",
      });
      return;
    }
    if (form.protocol === "nfs" && !form.nfsClients.trim()) {
      setFormError({ code: "request.validation_failed", message: "请填写 NFS 客户端地址或 CIDR" });
      return;
    }
    const isNfs = form.protocol === "nfs";
    const allowedUsers = isNfs ? [] : form.allowedUsers;
    const allowedGroups = isNfs ? [] : form.allowedGroups;
    const guestOk = form.protocol === "smb" ? form.guestOk : false;
    if (
      form.protocol === "smb" &&
      !guestOk &&
      allowedUsers.length === 0 &&
      allowedGroups.length === 0
    ) {
      setFormError({
        code: "request.validation_failed",
        message: "请选择允许的用户/用户组，或明确勾选允许 guest",
      });
      return;
    }
    if (
      (form.protocol === "webdav" || form.protocol === "ftp") &&
      allowedUsers.length === 0 &&
      allowedGroups.length === 0
    ) {
      setFormError({
        code: "request.validation_failed",
        message: "请至少选择一个允许的用户或用户组",
      });
      return;
    }
    setCreating(true);
    setFormError(null);
    try {
      if (editTarget) {
        await updateShare(editTarget.id, {
          name,
          path: form.path.trim().replace(/^\/+/, ""),
          read_only: form.readOnly,
          guest_ok: guestOk,
          enabled: form.enabled,
          comment: form.comment.trim(),
          nfs_clients: form.protocol === "nfs" ? form.nfsClients.trim() : undefined,
          allowed_users: allowedUsers,
          allowed_groups: allowedGroups,
        });
        setNotice({ tone: "ok", title: "共享已更新", message: `已保存 ${name} 的配置，协议服务已重新应用。` });
      } else {
        await createShare({
          name,
          protocol: form.protocol,
          pool_id: form.poolId,
          path: form.path.trim().replace(/^\/+/, ""),
          read_only: form.readOnly,
          guest_ok: guestOk,
          enabled: form.enabled,
          comment: form.comment.trim() || undefined,
          nfs_clients: form.protocol === "nfs" ? form.nfsClients.trim() : undefined,
          allowed_users: allowedUsers,
          allowed_groups: allowedGroups,
        });
        setNotice({ tone: "ok", title: "共享已创建", message: "协议服务会在保存后自动应用配置。" });
      }
      setOpen(false);
      setEditTarget(null);
      await sharesQuery.refetch();
    } catch (caught) {
      setFormError(errorFrom(caught));
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteShare(deleteTarget.id);
      setDeleteTarget(null);
      setNotice({ tone: "ok", title: "共享已删除", message: "对应协议配置已重新加载。" });
      await sharesQuery.refetch();
    } catch (caught) {
      const error = errorFrom(caught);
      setNotice({ tone: "error", title: error.message, message: error.detail ?? error.code });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="文件服务"
        title="文件共享"
        actions={
          <button type="button" className="button button--outline" onClick={openCreate}>
            <Icon name="plus" size={16} /> 新建共享
          </button>
        }
      />

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">共享列表</h2>
            <p className="card__hint">
              SMB 由 Samba 提供，NFS 由 exportfs 提供；WebDAV/FTP 由 Core 内置并全部经 Helper 访问文件。
            </p>
          </div>
          <div className="button-row">
            {sharesQuery.data ? <span className="tag">{sharesQuery.data.length} 个</span> : null}
            <button
              type="button"
              className="icon-button icon-button--sm"
              onClick={() => void sharesQuery.refetch()}
              title="刷新"
            >
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>

        {sharesQuery.isPending ? (
          <TableSkeleton rows={4} columns={6} label="正在读取共享…" />
        ) : isEndpointMissing(sharesQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.shares}
            description="需要返回共享的名称、协议、池、路径与访问控制。"
            onRetry={() => void sharesQuery.refetch()}
          />
        ) : sharesQuery.isError ? (
          <ErrorPanel
            error={sharesQuery.error}
            title="无法读取共享列表"
            onRetry={() => void sharesQuery.refetch()}
          />
        ) : (sharesQuery.data?.length ?? 0) === 0 ? (
          <EmptyPanel
            icon="layers"
            title="还没有共享"
            description="先创建存储池，再选择目录创建 SMB、WebDAV、FTP 或 NFS 共享。"
            action={
              <button type="button" className="button button--outline" onClick={openCreate}>
                <Icon name="plus" size={16} /> 新建共享
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>协议</th>
                  <th>存储池 / 路径</th>
                  <th>权限</th>
                  <th>状态</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {(sharesQuery.data ?? []).map((share) => (
                  <tr key={share.id}>
                    <td>
                      <div className="cell-main">{share.name}</div>
                      {share.comment ? <div className="cell-sub">{share.comment}</div> : null}
                      {share.protocol === "smb" && share.guest_ok ? (
                        <span className="tag">允许 guest</span>
                      ) : null}
                    </td>
                    <td>
                      <span className="tag">{PROTOCOL_LABEL[share.protocol] ?? share.protocol}</span>
                      {share.protocol === "nfs" ? (
                        <div className="cell-sub mono">{share.nfs_clients}</div>
                      ) : null}
                    </td>
                    <td className="cell-wrap">
                      <div className="cell-main">{poolName(share.pool_id)}</div>
                      <div className="cell-sub mono">
                        /{share.path || ""}
                      </div>
                    </td>
                    <td>
                      {share.read_only ? (
                        <StatusBadge tone="warn">只读</StatusBadge>
                      ) : (
                        <StatusBadge tone="ok">读写</StatusBadge>
                      )}
                      <div className="cell-sub">
                        {share.protocol === "nfs"
                          ? "按 NFS 客户端限制"
                          : share.allowed_users.length === 0 && share.allowed_groups.length === 0
                            ? share.protocol === "smb" && share.guest_ok
                              ? "仅 guest"
                              : "未授权"
                            : `${share.allowed_users.length} 用户 · ${share.allowed_groups.length} 组`}
                      </div>
                    </td>
                    <td>
                      {share.enabled ? (
                        <StatusBadge tone="ok">已启用</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">已停用</StatusBadge>
                      )}
                    </td>
                    <td className="actions-col">
                      <button
                        type="button"
                        className="button button--outline button--sm"
                        onClick={() => openEdit(share)}
                      >
                        <Icon name="edit" size={14} /> 编辑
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
        open={open}
        onClose={creating ? () => undefined : closeModal}
        title={editTarget ? "编辑共享" : "新建共享"}
        subtitle={editTarget ? `${editTarget.name} · 保存后自动重新应用协议配置` : "保存后自动应用"}
        size="md"
        footer={
          <>
            {editTarget ? (
              <button
                type="button"
                className="button button--danger share-edit-delete"
                onClick={() => {
                  setDeleteTarget(editTarget);
                  setOpen(false);
                  setEditTarget(null);
                }}
                disabled={creating}
              >
                <Icon name="trash" size={15} /> 删除共享
              </button>
            ) : null}
            <button
              type="button"
              className="button button--outline"
              onClick={closeModal}
              disabled={creating}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleSubmit()}
              disabled={creating}
            >
              {creating ? "保存中…" : editTarget ? "保存修改" : "创建共享"}
            </button>
          </>
        }
      >
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          {formError ? (
            <div className="alert alert--error" role="alert">
              <strong>{formError.message}</strong>
              <p className="mono">{formError.code}</p>
              {formError.detail ? <p className="muted">{formError.detail}</p> : null}
            </div>
          ) : null}

          <label className="field">
            <span>共享名</span>
            <input
              value={form.name}
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
              placeholder="media"
              autoComplete="off"
            />
            <span className="muted">2–32 个字符，小写字母/数字开头，可含 `_`、`-`；不支持中文和空格（中文路径可写在下方「池内路径」）。共享名就是 SMB/客户端看到的入口名，共享存储池根目录时建议直接使用存储池名。</span>
          </label>

          <div className="field-row">
            <div className="field">
              <span>协议</span>
              <Select
                value={form.protocol}
                options={PROTOCOLS.map((protocol) => ({
                  value: protocol.value,
                  label: protocol.label,
                  description: protocol.hint,
                }))}
                onChange={(next) =>
                  setForm((current) => {
                    const protocol = next as ShareProtocol;
                    return {
                      ...current,
                      protocol,
                      guestOk: protocol === "smb" ? current.guestOk : false,
                      allowedUsers: protocol === "nfs" ? [] : current.allowedUsers,
                      allowedGroups: protocol === "nfs" ? [] : current.allowedGroups,
                    };
                  })
                }
                disabled={editTarget !== null}
                ariaLabel="共享协议"
              />
            </div>
            <div className="field">
              <span>存储池</span>
              <Select
                value={form.poolId}
                placeholder="请选择存储池"
                options={[
                  { value: "", label: "请选择存储池", disabled: true },
                  ...pools.map((pool) => ({ value: pool.id, label: pool.name })),
                ]}
                onChange={(next) =>
                  setForm((current) => ({ ...current, poolId: next }))
                }
                disabled={editTarget !== null}
                ariaLabel="存储池"
              />
            </div>
          </div>

          {editTarget ? (
            <p className="muted">编辑时协议和存储池不可修改；如需更换请新建共享。删除共享入口在弹窗左下角。</p>
          ) : null}

          <label className="field">
            <span>池内路径（留空表示池根）</span>
            <input
              value={form.path}
              onChange={(event) => setForm((current) => ({ ...current, path: event.target.value }))}
              placeholder="media/movies"
              autoComplete="off"
            />
          </label>

          {form.protocol === "nfs" ? (
            <label className="field">
              <span>NFS 客户端（空格分隔的 IP/CIDR）</span>
              <input
                value={form.nfsClients}
                onChange={(event) =>
                  setForm((current) => ({ ...current, nfsClients: event.target.value }))
                }
                placeholder="192.168.1.0/24 10.0.0.5"
                autoComplete="off"
              />
              <span className="muted">必须填写明确的 IP/CIDR（不支持 `*`）；NFS AUTH_SYS 不能按用户/组过滤，请保持允许用户和组为空。</span>
            </label>
          ) : null}

          <label className="field">
            <span>备注（可选）</span>
            <input
              value={form.comment}
              onChange={(event) =>
                setForm((current) => ({ ...current, comment: event.target.value }))
              }
              placeholder="家庭媒体库"
              autoComplete="off"
            />
          </label>

          <div className="field-row">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.readOnly}
                onChange={(event) =>
                  setForm((current) => ({ ...current, readOnly: event.target.checked }))
                }
              />
              <span>只读共享</span>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.protocol === "smb" && form.guestOk}
                disabled={form.protocol !== "smb"}
                onChange={(event) =>
                  setForm((current) => ({ ...current, guestOk: event.target.checked }))
                }
              />
              <span>允许 guest（仅 SMB）</span>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(event) =>
                  setForm((current) => ({ ...current, enabled: event.target.checked }))
                }
              />
              <span>启用</span>
            </label>
          </div>

          <div className="field-row">
            <div className="field">
              <span>
                {form.protocol === "nfs"
                  ? "允许的用户（NFS 不支持按用户过滤）"
                  : form.protocol === "smb"
                    ? "允许的用户（不选需允许 guest，否则无人可访问）"
                    : "允许的用户（至少选择一个用户或组）"}
              </span>
              <div className="checkbox-list">
                {users.length === 0 ? <span className="muted">暂无用户</span> : null}
                {users.map((user) => (
                  <label className="checkbox" key={user.id}>
                    <input
                      type="checkbox"
                      checked={form.allowedUsers.includes(user.id)}
                      disabled={form.protocol === "nfs"}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          allowedUsers: event.target.checked
                            ? [...current.allowedUsers, user.id]
                            : current.allowedUsers.filter((id) => id !== user.id),
                        }))
                      }
                    />
                    <span>{user.username}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="field">
              <span>
                {form.protocol === "nfs"
                  ? "允许的用户组（NFS 不支持按组过滤）"
                  : form.protocol === "smb"
                    ? "允许的用户组（不选需允许 guest，否则无人可访问）"
                    : "允许的用户组（至少选择一个用户或组）"}
              </span>
              <div className="checkbox-list">
                {groups.length === 0 ? <span className="muted">暂无用户组</span> : null}
                {groups.map((group) => (
                  <label className="checkbox" key={group.id}>
                    <input
                      type="checkbox"
                      checked={form.allowedGroups.includes(group.id)}
                      disabled={form.protocol === "nfs"}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          allowedGroups: event.target.checked
                            ? [...current.allowedGroups, group.id]
                            : current.allowedGroups.filter((id) => id !== group.id),
                        }))
                      }
                    />
                    <span>{group.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <p className="muted">
            {PROTOCOLS.find((protocol) => protocol.value === form.protocol)?.hint}
          </p>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除共享"
        danger
        confirmLabel={deleting ? "删除中…" : "删除"}
        busy={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleDelete()}
      >
        {deleteTarget ? (
          <p>
            确定删除共享「{deleteTarget.name}」？只移除共享定义，不会删除存储池中的文件。
          </p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
