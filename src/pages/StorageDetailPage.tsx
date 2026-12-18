import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  destroyStoragePool,
  expandStoragePool,
  getStoragePool,
  isEndpointMissing,
  listStorageDevices,
  listStoragePools,
  runPoolAction,
  taskIdOf,
} from "../api/client";
import {
  ENDPOINTS,
  type PoolAction,
  type PoolMember,
  type StoragePool,
} from "../api/endpoints";
import type { Task } from "../api/types";
import { Icon } from "../components/Icon";
import { ConfirmDialog, Modal } from "../components/Modal";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { Select } from "../components/Select";
import {
  operationDigest,
  poolActionPlan,
  poolDestroyPlan,
} from "../lib/digest";
import { StatusBadge } from "../components/StatusBadge";
import { useTaskTips } from "../components/TaskTipsProvider";
import { formatBytes, formatDateTime, formatPercent } from "../lib/format";
import { capacityPercent, memberId, memberObject } from "../lib/storage";
import { poolStatusLabel, poolStatusTone, smartLabel, smartTone } from "../lib/status";
import { navigate, storageHash } from "../routes";

interface StorageDetailPageProps {
  poolId: string;
  /** 来自 `#/storage/<id>?task=<task-id>`；刷新后继续显示任务进度。 */
  taskId: string | null;
}

const ACTION_LABELS: Record<PoolAction, string> = {
  mount: "挂载",
  unmount: "卸载",
  scrub: "Scrub",
};

const ACTION_OPS: Record<PoolAction, string> = {
  mount: "storage.mount",
  unmount: "storage.unmount",
  scrub: "storage.filesystem.check",
};

function actionPath(poolId: string, action: PoolAction): string {
  switch (action) {
    case "mount":
      return ENDPOINTS.storagePoolMount(poolId);
    case "unmount":
      return ENDPOINTS.storagePoolUnmount(poolId);
    case "scrub":
      return ENDPOINTS.storagePoolScrub(poolId);
  }
}

function memberRows(pool: StoragePool): PoolMember[] {
  return pool.members.map((member) => memberObject(member) ?? { id: memberId(member) });
}

export function StorageDetailPage({ poolId, taskId }: StorageDetailPageProps) {
  const { requestReauth } = useReauth();
  const { trackTask } = useTaskTips();
  const [busy, setBusy] = useState<PoolAction | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [destroyOpen, setDestroyOpen] = useState(false);
  const [destroyName, setDestroyName] = useState("");
  const [destroyBusy, setDestroyBusy] = useState(false);
  const [destroyError, setDestroyError] = useState<string | null>(null);

  const [expandOpen, setExpandOpen] = useState(false);
  const [expandDevice, setExpandDevice] = useState("");
  const [expandBusy, setExpandBusy] = useState(false);
  const [expandError, setExpandError] = useState<string | null>(null);

  const [deleted, setDeleted] = useState(false);

  const detailQuery = useQuery({
    queryKey: ["storage", "pool", poolId],
    queryFn: ({ signal }) => getStoragePool(poolId, signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const expandDevicesQuery = useQuery({
    queryKey: ["storage", "devices"],
    queryFn: ({ signal }) => listStorageDevices(signal),
    enabled: expandOpen,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const refreshAll = useCallback(() => {
    void detailQuery.refetch();
    void poolsQuery.refetch();
  }, [detailQuery.refetch, poolsQuery.refetch]);

  const handleTaskSettled = useCallback(
    (task: Task) => {
      if (task.kind === "storage.pool.destroy" && task.status === "succeeded") {
        setDeleted(true);
      }
      refreshAll();
    },
    [refreshAll],
  );

  useEffect(() => {
    if (!taskId) return;
    trackTask(taskId, { onSettled: handleTaskSettled });
  }, [taskId, trackTask, handleTaskSettled]);

  const fallback = poolsQuery.data?.find((pool) => pool.id === poolId);
  const pool: StoragePool | undefined = detailQuery.data ?? fallback;
  const detailMissing = isEndpointMissing(detailQuery.error);
  const loading =
    (!pool && detailQuery.isPending) ||
    (!pool && !detailQuery.isError && poolsQuery.isPending);

  if (deleted) {
    return (
      <div className="stack">
        <PageHeader back={{ href: storageHash(), label: "返回存储" }} title="存储池" />
        <EmptyPanel
          icon="database"
          title="存储池已删除"
          description="已卸载并擦除文件系统签名，成员磁盘已恢复为未使用状态。"
          action={
            <a className="button button--outline" href={storageHash()}>
              返回存储列表
            </a>
          }
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="stack">
        <PageHeader back={{ href: storageHash(), label: "返回存储" }} title="存储池详情" />
        <TableSkeleton rows={4} columns={4} label="正在读取存储池详情…" />
      </div>
    );
  }

  if (!pool) {
    // 列表已成功返回但没有这个 id：更像"池不存在"，而不是"详情接口未实现"。
    const listConfirmed = poolsQuery.isSuccess && poolsQuery.data !== undefined;
    if (isEndpointMissing(poolsQuery.error) || (detailMissing && !listConfirmed)) {
      return (
        <div className="stack">
          <PageHeader back={{ href: storageHash(), label: "返回存储" }} title="存储池详情" />
          <PendingPanel
            method="GET"
            path={ENDPOINTS.storagePool(poolId)}
            description="详情接口需要返回成员设备、Data/Metadata profile 与容量。"
            onRetry={refreshAll}
          />
        </div>
      );
    }

    return (
      <div className="stack">
        <PageHeader back={{ href: storageHash(), label: "返回存储" }} title="存储池详情" />
        <ErrorPanel
          error={detailQuery.error ?? new Error("池列表中找不到这个存储池")}
          title="无法打开存储池"
          hint="它可能已被删除，或列表与详情接口返回的 id 不一致。"
          onRetry={refreshAll}
        />
      </div>
    );
  }

  const rows = memberRows(pool);
  const percent = capacityPercent(pool);
  const unmounted = pool.status === "unmounted";
  const isBtrfs = pool.filesystem === "btrfs";

  const showTask = (nextTaskId: string) => {
    trackTask(nextTaskId, { onSettled: handleTaskSettled });
    navigate(storageHash(pool.id));
  };

  const runAction = async (action: PoolAction) => {
    const label = ACTION_LABELS[action];
    const path = actionPath(pool.id, action);
    setBusy(action);
    setNotice(null);
    try {
      const op = ACTION_OPS[action];
      const plan = poolActionPlan(op, pool.id);
      const operationDigestValue = await operationDigest(op, pool.id, plan);
      const authorized = await requestReauth({
        op,
        target: pool.id,
        actionLabel: `${label}存储池「${pool.name}」`,
        summary: (
          <>
            {pool.filesystem} · {pool.mount_path} · 成员 {pool.members.length} 台
          </>
        ),
        digest: plan,
        operationDigest: operationDigestValue,
      });
      if (!authorized) return;

      const result = await runPoolAction(pool.id, action);
      const nextTaskId = taskIdOf(result);
      if (nextTaskId) {
        showTask(nextTaskId);
      } else {
        setNotice({
          tone: "ok",
          title: `${label}请求已提交`,
          message: "Core 没有返回 task_id；请刷新确认最终状态。",
        });
        refreshAll();
      }
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但 Core 还没有提供这个操作接口；ticket 会在约 120 秒后失效。",
          method: "POST",
          path,
        });
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: `${label}失败`,
          message: (
            <>
              {error.message}
              <span className="mono"> ({error.code})</span>
              {error.detail ? <span className="muted"> · {error.detail}</span> : null}
            </>
          ),
        });
      } else {
        setNotice({ tone: "error", title: `${label}失败`, message: "发生未知错误" });
      }
    } finally {
      setBusy(null);
    }
  };

  const expandCandidates = (expandDevicesQuery.data ?? []).filter(
    (device) =>
      (device.kind === "disk" || device.kind === "virtual") &&
      !device.system_disk &&
      !device.locked &&
      !device.mounted &&
      !device.in_use_by &&
      !device.filesystem_uuid &&
      Boolean(device.stable_id ?? device.id),
  );

  const openExpand = () => {
    setExpandDevice("");
    setExpandError(null);
    setExpandOpen(true);
  };

  const handleExpand = async () => {
    if (!expandDevice || expandBusy) return;
    setExpandBusy(true);
    setExpandError(null);
    try {
      const plan = {
        action: "storage.btrfs.device_add",
        device: expandDevice,
        pool_id: pool.id,
      };
      const digest = await operationDigest(
        "storage.btrfs.device_add",
        pool.id,
        plan,
      );
      const deviceInfo = expandCandidates.find(
        (item) => (item.stable_id ?? item.id) === expandDevice,
      );
      const authorized = await requestReauth({
        op: "storage.btrfs.device_add",
        target: pool.id,
        actionLabel: `扩容存储池「${pool.name}」`,
        summary: (
          <>
            {deviceInfo
              ? `${deviceInfo.model ?? deviceInfo.name ?? expandDevice} · ${formatBytes(deviceInfo.size_bytes ?? 0)}`
              : expandDevice}
            {" → "}
            {pool.members.length + 1} 块成员
          </>
        ),
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;
      const result = await expandStoragePool(pool.id, {
        device: expandDevice,
        ticket: authorized.token,
        operation_digest: digest,
      });
      const nextTaskId = taskIdOf(result);
      setExpandOpen(false);
      if (nextTaskId) {
        trackTask(nextTaskId, { onSettled: handleTaskSettled });
        navigate(storageHash(pool.id));
      } else {
        setNotice({
          tone: "ok",
          title: "扩容请求已提交",
          message: "Core 没有返回 task_id；请刷新确认成员列表。",
        });
        refreshAll();
      }
    } catch (error) {
      if (isEndpointMissing(error)) {
        setExpandOpen(false);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "在线扩容接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.storagePoolExpand(pool.id),
        });
      } else if (error instanceof ApiError) {
        setExpandError(`${error.message}（${error.code}）`);
      } else {
        setExpandError("扩容失败，请稍后重试");
      }
    } finally {
      setExpandBusy(false);
    }
  };

  const openDestroy = () => {
    setDestroyName("");
    setDestroyError(null);
    setDestroyOpen(true);
  };

  const handleDestroy = async () => {
    if (destroyBusy) return;
    if (destroyName.trim() !== pool.name) {
      setDestroyError(`请输入完整的池名「${pool.name}」以确认`);
      return;
    }

    setDestroyBusy(true);
    setDestroyError(null);
    setNotice(null);
    try {
      const plan = poolDestroyPlan(pool.id, pool.name);
      const digest = await operationDigest("storage.pool.destroy", pool.id, plan);
      const authorized = await requestReauth({
        op: "storage.pool.destroy",
        target: pool.id,
        actionLabel: `删除存储池「${pool.name}」`,
        summary: (
          <>
            {pool.filesystem} · {pool.mount_path} · {pool.members.length} 台成员
          </>
        ),
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;

      const result = await destroyStoragePool(pool.id, {
        ticket: authorized.token,
        operation_digest: digest,
      });
      const nextTaskId = taskIdOf(result);
      setDestroyOpen(false);
      if (nextTaskId) {
        showTask(nextTaskId);
      } else {
        setNotice({
          tone: "ok",
          title: "销毁请求已提交",
          message: "Core 没有返回 task_id；请刷新确认池状态。",
        });
        refreshAll();
      }
    } catch (error) {
      if (isEndpointMissing(error)) {
        setDestroyOpen(false);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但销毁接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.storagePoolDestroy(pool.id),
        });
      } else if (error instanceof ApiError) {
        setDestroyError(`${error.message}（${error.code}）`);
      } else {
        setDestroyError("销毁失败，请稍后重试");
      }
    } finally {
      setDestroyBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        back={{ href: storageHash(), label: "返回存储" }}
        eyebrow="存储池"
        title={pool.name}
        lead={
          <>
            <span className="mono">{pool.filesystem}</span> · 挂载点{" "}
            <span className="mono">{pool.mount_path}</span>
          </>
        }
        actions={
          <div className="badge-row">
            <StatusBadge tone={poolStatusTone(pool.status)}>
              {poolStatusLabel(pool.status)}
            </StatusBadge>
            {pool.origin === "imported" ? <span className="tag">显式导入</span> : null}
          </div>
        }
      />

      {detailMissing ? (
        <div className="alert alert--warn" role="status">
          <strong>详情接口未实现</strong>
          <p>
            成员设备信息来自池列表；型号、SMART 与成员在线状态需要{" "}
            <code>GET /api/v1/storage/pools/{pool.id}</code>。
          </p>
        </div>
      ) : null}

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">容量</h2>
            <p className="card__hint">
              已用 {formatBytes(pool.capacity?.used_bytes)} / 总计{" "}
              {formatBytes(pool.capacity?.total_bytes)}
            </p>
          </div>
          <span className="stat__value">{formatPercent(pool.capacity?.used_bytes ?? 0, pool.capacity?.total_bytes ?? 0).toFixed(0)}%</span>
        </div>
        <div
          className="meter"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
          aria-label="存储池容量使用率"
        >
          <span
            className={percent >= 90 ? "meter__fill meter__fill--high" : "meter__fill"}
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="detail-grid">
          <div className="detail-stat">
            <span className="card__label">文件系统 UUID</span>
            <span className="mono cell-wrap">{pool.fs_uuid}</span>
          </div>
          <div className="detail-stat">
            <span className="card__label">文件系统</span>
            <span>{pool.filesystem}</span>
          </div>
          <div className="detail-stat">
            <span className="card__label">成员设备</span>
            <span>{pool.members.length} 台</span>
          </div>
          <div className="detail-stat">
            <span className="card__label">剩余</span>
            <span>{formatBytes(pool.capacity?.free_bytes)}</span>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">操作</h2>

          </div>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button button--outline"
            onClick={() => void runAction("mount")}
            disabled={busy !== null || !unmounted}
            title={unmounted ? "挂载存储池" : "存储池已挂载或成员缺失"}
          >
            <Icon name="play" size={16} /> 挂载
          </button>
          <button
            type="button"
            className="button button--outline"
            onClick={() => void runAction("unmount")}
            disabled={busy !== null || unmounted || pool.status === "missing"}
            title={unmounted ? "存储池未挂载" : "卸载前会检查占用"}
          >
            <Icon name="stop" size={16} /> 卸载
          </button>
          <button
            type="button"
            className="button button--outline"
            onClick={() => void runAction("scrub")}
            disabled={busy !== null || !isBtrfs}
            title={isBtrfs ? "Btrfs scrub（只读校验）" : "ext4 请使用文件系统检查"}
          >
            <Icon name="check" size={16} /> Scrub
          </button>
          {isBtrfs ? (
            <button
              type="button"
              className="button button--outline"
              onClick={openExpand}
              disabled={busy !== null || pool.status !== "online"}
              title={
                pool.status === "online"
                  ? "添加一块空闲磁盘，在线扩容 Btrfs 存储池"
                  : "在线扩容需要存储池已挂载"
              }
            >
              <Icon name="plus" size={16} /> 在线扩容
            </button>
          ) : null}
          <button
            type="button"
            className="button button--danger"
            onClick={openDestroy}
            disabled={busy !== null}
            title="卸载并擦除文件系统签名，删除池记录，磁盘恢复为未使用（数据不可恢复）"
          >
            <Icon name="trash" size={16} /> 删除存储池
          </button>
          {busy ? <span className="muted">正在处理 {ACTION_LABELS[busy]}…</span> : null}
        </div>

      </section>

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      <section className="card">
        <div className="card__head">
          <h2 className="card__title">成员设备</h2>
          <span className="tag">{rows.length} 台</span>
        </div>
        {rows.length === 0 ? (
          <p className="muted">存储池没有成员记录；成员列表不会被自动改写。</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>稳定标识</th>
                  <th>型号</th>
                  <th className="num">容量</th>
                  <th>状态</th>
                  <th>SMART</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((member) => (
                  <tr key={member.id}>
                    <td className="mono cell-wrap">{member.path ?? member.id}</td>
                    <td>{member.model ?? <span className="muted">—</span>}</td>
                    <td className="num">{formatBytes(member.size_bytes)}</td>
                    <td>
                      {member.state === "present" ? (
                        <StatusBadge tone="ok">在线</StatusBadge>
                      ) : member.state === "missing" ? (
                        <StatusBadge tone="error">缺失</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">未知</StatusBadge>
                      )}
                    </td>
                    <td>
                      <StatusBadge tone={smartTone(member.smart?.health)}>
                        {smartLabel(member.smart?.health)}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card__head">
            <h2 className="card__title">Btrfs Profile</h2>
          </div>
          {isBtrfs ? (
            <dl className="kv">
              <div>
                <dt>Data</dt>
                <dd className="mono">{pool.profiles?.data ?? "—"}</dd>
              </div>
              <div>
                <dt>Metadata</dt>
                <dd className="mono">{pool.profiles?.metadata ?? "—"}</dd>
              </div>
              <div>
                <dt>成员</dt>
                <dd>{pool.members.length} 台</dd>
              </div>
            </dl>
          ) : (
            <p className="muted">ext4 单设备池没有 Data/Metadata profile。</p>
          )}
          <p className="muted">RAID 不是备份；RAID5/6 在第一阶段禁用。</p>
        </section>

        <section className="card">
          <div className="card__head">
            <h2 className="card__title">记录</h2>
          </div>
          <dl className="kv">
            <div>
              <dt>池 ID</dt>
              <dd className="mono">{pool.id}</dd>
            </div>
            <div>
              <dt>来源</dt>
              <dd>{pool.origin === "imported" ? "显式导入" : pool.origin === "created" ? "ovoNAS 创建" : "—"}</dd>
            </div>
            <div>
              <dt>创建时间</dt>
              <dd>{formatDateTime(pool.created_at)}</dd>
            </div>
            <div>
              <dt>更新时间</dt>
              <dd>{formatDateTime(pool.updated_at)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <Modal
        open={expandOpen}
        onClose={expandBusy ? () => undefined : () => setExpandOpen(false)}
        title="在线扩容"
        subtitle={pool.name}
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setExpandOpen(false)}
              disabled={expandBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleExpand()}
              disabled={expandBusy || !expandDevice}
            >
              {expandBusy ? "提交中…" : "开始扩容"}
            </button>
          </>
        }
      >
        <div className="stack">
          <p className="muted">
            向已挂载的 Btrfs 存储池添加一块空闲磁盘，扩容过程中无需卸载存储池。
          </p>
          {expandDevicesQuery.isPending ? (
            <TableSkeleton rows={2} columns={1} label="正在读取可用磁盘…" />
          ) : isEndpointMissing(expandDevicesQuery.error) ? (
            <PendingPanel
              method="GET"
              path={ENDPOINTS.storageDevices}
              description="设备列表接口尚未提供。"
              onRetry={() => void expandDevicesQuery.refetch()}
            />
          ) : expandDevicesQuery.isError ? (
            <ErrorPanel
              error={expandDevicesQuery.error}
              title="无法读取可用磁盘"
              onRetry={() => void expandDevicesQuery.refetch()}
            />
          ) : expandCandidates.length === 0 ? (
            <div className="alert alert--warn" role="status">
              当前没有可用于扩容的空闲磁盘；请先擦除目标磁盘签名或释放其所属存储池。
            </div>
          ) : (
            <div className="field">
              <span>新增磁盘</span>
              <Select
                value={expandDevice}
                options={expandCandidates.map((device) => {
                  const value = device.stable_id ?? device.id;
                  return {
                    value,
                    label: `${device.model ?? device.name ?? value} · ${formatBytes(device.size_bytes ?? 0)}`,
                    description: device.path ?? value,
                  };
                })}
                onChange={setExpandDevice}
                ariaLabel="扩容新增磁盘"
                placeholder="选择一块空闲磁盘"
              />
            </div>
          )}
          {expandError ? (
            <div className="alert alert--error" role="alert">
              <strong>{expandError}</strong>
            </div>
          ) : null}
        </div>
      </Modal>

      <ConfirmDialog
        open={destroyOpen}
        title="删除存储池"
        danger
        busy={destroyBusy}
        confirmLabel="重新认证并删除"
        onCancel={() => {
          if (!destroyBusy) setDestroyOpen(false);
        }}
        onConfirm={() => void handleDestroy()}
      >
        <div className="stack">
          <p>
            将卸载并删除 <strong>{pool.name}</strong>，擦除成员盘文件系统签名并删除池记录，
            磁盘恢复为未使用状态；数据不可恢复。
          </p>
          {destroyError ? (
            <div className="alert alert--error" role="alert">
              <strong>{destroyError}</strong>
            </div>
          ) : null}
          <label className="field">
            <span>输入池名「{pool.name}」以确认</span>
            <input
              value={destroyName}
              onChange={(event) => setDestroyName(event.target.value)}
              placeholder={pool.name}
              autoComplete="off"
              className="mono"
            />
          </label>
        </div>
      </ConfirmDialog>


    </div>
  );
}
