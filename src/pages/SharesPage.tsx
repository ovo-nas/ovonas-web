import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  createShare,
  deleteShare,
  isEndpointMissing,
  listShares,
  listStoragePools,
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
  { value: "smb", label: "SMB / CIFS", hint: "Windows、macOS 与电视/播放器；登录后按系统权限访问" },
  { value: "webdav", label: "WebDAV（HTTPS）", hint: "跨平台挂载与远程访问；启用 TLS 后以 HTTPS 提供" },
  { value: "ftp", label: "FTP / FTPS", hint: "兼容老旧设备；启用 TLS 后强制 FTPS" },
  { value: "nfs", label: "NFS", hint: "Linux 主机挂载；按客户端 CIDR 授权" },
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
  enabled: boolean;
  comment: string;
  nfsClients: string;
}

function emptyForm(poolId = ""): ShareFormState {
  return {
    name: "",
    protocol: "smb",
    poolId,
    path: "",
    readOnly: false,
    enabled: true,
    comment: "",
    nfsClients: "",
  };
}

function formFromShare(share: Share): ShareFormState {
  return {
    name: share.name,
    protocol: share.protocol,
    poolId: share.pool_id,
    path: share.path,
    readOnly: share.read_only,
    enabled: share.enabled,
    comment: share.comment ?? "",
    nfsClients: share.nfs_clients,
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

  const shares = sharesQuery.data?.items ?? [];
  const services = sharesQuery.data?.services ?? [];
  const pools = poolsQuery.data ?? [];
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
        message: "共享名必须以小写字母或数字开头，仅允许小写字母、数字、下划线和连字符，长度 2–32 个字符",
      });
      return;
    }
    if (form.protocol === "nfs" && !form.nfsClients.trim()) {
      setFormError({ code: "request.validation_failed", message: "请填写 NFS 客户端地址或 CIDR" });
      return;
    }
    const isNfs = form.protocol === "nfs";
    const path = isNfs ? form.path.trim().replace(/^\/+/, "") : "";
    setCreating(true);
    setFormError(null);
    try {
      if (editTarget) {
        await updateShare(editTarget.id, {
          name,
          path,
          read_only: form.readOnly,
          enabled: form.enabled,
          comment: form.comment.trim(),
          nfs_clients: isNfs ? form.nfsClients.trim() : undefined,
        });
        setNotice({ tone: "ok", title: "共享已更新", message: `已保存 ${name} 的配置，协议服务已重新应用。` });
      } else {
        await createShare({
          name,
          protocol: form.protocol,
          pool_id: form.poolId,
          path,
          read_only: form.readOnly,
          enabled: form.enabled,
          comment: form.comment.trim() || undefined,
          nfs_clients: isNfs ? form.nfsClients.trim() : undefined,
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
            <h2 className="card__title">协议服务</h2>
            <p className="card__hint">
              登录用户按系统权限与个人目录访问，不再配置共享级用户/组或子目录限制。WebDAV 在启用管理面 TLS 后自动以 HTTPS 提供。
            </p>
          </div>
          <div className="button-row">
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
        {sharesQuery.data && services.length > 0 ? (
          <div className="grid-2">
            {services.map((service) => (
              <div key={service.protocol} className="stack" style={{ gap: 4 }}>
                <div className="button-row">
                  <span className="tag">{PROTOCOL_LABEL[service.protocol] ?? service.protocol}</span>
                  <StatusBadge tone={service.enabled ? "ok" : "neutral"}>
                    {service.enabled ? service.scheme.toUpperCase() : "未启用"}
                  </StatusBadge>
                  {service.tls ? <StatusBadge tone="ok">TLS</StatusBadge> : null}
                </div>
                {service.endpoint ? <div className="mono cell-main">{service.endpoint}</div> : null}
                {service.bind ? <div className="cell-sub mono">监听 {service.bind}</div> : null}
                {service.detail ? <div className="cell-sub">{service.detail}</div> : null}
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">共享列表</h2>
            <p className="card__hint">
              SMB 由 Samba 提供，NFS 由 exportfs 提供；WebDAV/FTP 由 Core 内置并经 Helper 访问个人目录。
            </p>
          </div>
          <div className="button-row">
            {sharesQuery.data ? <span className="tag">{shares.length} 个</span> : null}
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
          <TableSkeleton rows={4} columns={5} label="正在读取共享…" />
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
        ) : shares.length === 0 ? (
          <EmptyPanel
            icon="layers"
            title="还没有共享"
            description="先创建存储池，再创建 SMB、WebDAV、FTP 或 NFS 共享。"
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
                  <th>存储池 / 入口</th>
                  <th>权限</th>
                  <th>状态</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {shares.map((share) => (
                  <tr key={share.id}>
                    <td>
                      <div className="cell-main">{share.name}</div>
                      {share.comment ? <div className="cell-sub">{share.comment}</div> : null}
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
                        {share.protocol === "nfs"
                          ? `/${share.path || ""}`
                          : "池根 · 按用户系统权限隔离"}
                      </div>
                    </td>
                    <td>
                      {share.read_only ? (
                        <StatusBadge tone="warn">只读</StatusBadge>
                      ) : (
                        <StatusBadge tone="ok">读写</StatusBadge>
                      )}
                      <div className="cell-sub">
                        {share.protocol === "nfs" ? "按 NFS 客户端限制" : "登录用户 · 系统权限"}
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
            <span className="muted">2–32 个字符，小写字母/数字开头，可含 `_`、`-`；共享名是客户端看到的入口名。</span>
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
                  setForm((current) => ({ ...current, protocol: next as ShareProtocol }))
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
                onChange={(next) => setForm((current) => ({ ...current, poolId: next }))}
                disabled={editTarget !== null}
                ariaLabel="存储池"
              />
            </div>
          </div>

          {form.protocol !== "nfs" ? (
            <p className="muted">
              入口固定为存储池根：登录用户按系统权限访问，文件管理/WebDAV/FTP 只暴露当前用户自己的 UUID 目录；管理员也一样。
            </p>
          ) : null}

          {form.protocol === "nfs" ? (
            <>
              <label className="field">
                <span>池内路径（留空表示池根）</span>
                <input
                  value={form.path}
                  onChange={(event) => setForm((current) => ({ ...current, path: event.target.value }))}
                  placeholder="media/movies"
                  autoComplete="off"
                />
              </label>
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
                <span className="muted">必须填写明确的 IP/CIDR（不支持 `*`）；NFS AUTH_SYS 不做用户级过滤，请依赖客户端限制与文件权限。</span>
              </label>
            </>
          ) : null}

          <label className="field">
            <span>备注（可选）</span>
            <input
              value={form.comment}
              onChange={(event) => setForm((current) => ({ ...current, comment: event.target.value }))}
              placeholder="家庭媒体库"
              autoComplete="off"
            />
          </label>

          <div className="field-row">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.readOnly}
                onChange={(event) => setForm((current) => ({ ...current, readOnly: event.target.checked }))}
              />
              <span>只读共享</span>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(event) => setForm((current) => ({ ...current, enabled: event.target.checked }))}
              />
              <span>启用</span>
            </label>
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
