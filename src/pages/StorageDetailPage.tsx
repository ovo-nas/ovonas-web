import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  deleteStoragePoolRecord,
  destroyStoragePool,
  getStoragePool,
  isEndpointMissing,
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
import { ConfirmDialog } from "../components/Modal";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import {
  operationDigest,
  poolActionPlan,
  poolDeletePlan,
  poolDestroyPlan,
} from "../lib/digest";
import { StatusBadge } from "../components/StatusBadge";
import { TaskProgress } from "../components/TaskProgress";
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
  const [busy, setBusy] = useState<PoolAction | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(taskId);

  const [destroyOpen, setDestroyOpen] = useState(false);
  const [destroyName, setDestroyName] = useState("");
  const [destroyBusy, setDestroyBusy] = useState(false);
  const [destroyError, setDestroyError] = useState<string | null>(null);

  const [recordOpen, setRecordOpen] = useState(false);
  const [recordBusy, setRecordBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);

  // 地址栏里的 task 参数是唯一事实来源：前进/后退、刷新都能恢复。
  useEffect(() => {
    setActiveTaskId(taskId);
  }, [taskId]);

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

  const refreshAll = useCallback(() => {
    void detailQuery.refetch();
    void poolsQuery.refetch();
  }, [detailQuery.refetch, poolsQuery.refetch]);

  const handleTaskSettled = useCallback(
    (_task: Task) => {
      refreshAll();
    },
    [refreshAll],
  );

  // 池记录可能已被销毁任务删除，但任务本身还需要能继续查看。
  const orphanTaskCard = activeTaskId ? (
    <section className="card">
      <div className="card__head">
        <div>
          <h2 className="card__title">任务进度</h2>
          <p className="card__hint">存储池详情暂不可用，任务仍在后台执行。</p>
        </div>
        <a className="text-link" href={storageHash()}>
          <Icon name="close" size={14} /> 收起
        </a>
      </div>
      <TaskProgress taskId={activeTaskId} onSettled={handleTaskSettled} />
    </section>
  ) : null;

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
          title="管理记录已删除"
          description="ovoNAS 已不再管理这个存储池。磁盘上的分区、文件系统与文件没有任何改动；如需再次管理，需要重新导入。"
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
        <PageHeader back={{ href: "#/storage", label: "返回存储" }} title="存储池详情" />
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
          <PageHeader back={{ href: "#/storage", label: "返回存储" }} title="存储池详情" />
          <PendingPanel
            method="GET"
            path={ENDPOINTS.storagePool(poolId)}
            description="详情接口需要返回成员设备、Data/Metadata profile 与容量。"
            onRetry={refreshAll}
          />
          {orphanTaskCard}
        </div>
      );
    }

    return (
      <div className="stack">
        <PageHeader back={{ href: "#/storage", label: "返回存储" }} title="存储池详情" />
        <ErrorPanel
          error={detailQuery.error ?? new Error("池列表中找不到这个存储池")}
          title="无法打开存储池"
          hint="它可能已被删除，或列表与详情接口返回的 id 不一致。"
          onRetry={refreshAll}
        />
        {orphanTaskCard}
      </div>
    );
  }

  const rows = memberRows(pool);
  const percent = capacityPercent(pool);
  const unmounted = pool.status === "unmounted";
  const isBtrfs = pool.filesystem === "btrfs";

  const showTask = (nextTaskId: string) => {
    setActiveTaskId(nextTaskId);
    navigate(storageHash(pool.id, nextTaskId));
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
        actionLabel: `销毁存储池「${pool.name}」`,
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

  const handleDeleteRecord = async () => {
    if (recordBusy) return;
    setRecordBusy(true);
    setNotice(null);
    try {
      const plan = poolDeletePlan(pool.id);
      const digest = await operationDigest("storage.pool.delete", pool.id, plan);
      const authorized = await requestReauth({
        op: "storage.pool.delete",
        target: pool.id,
        actionLabel: `删除存储池「${pool.name}」的管理记录`,
        summary: <>仅删除管理记录；不卸载、不格式化、不删除任何文件。</>,
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) {
        setRecordOpen(false);
        return;
      }

      await deleteStoragePoolRecord(pool.id, {
        ticket: authorized.token,
        operation_digest: digest,
      });
      setRecordOpen(false);
      setDeleted(true);
      void poolsQuery.refetch();
    } catch (error) {
      setRecordOpen(false);
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "删除管理记录接口尚未提供。",
          method: "DELETE",
          path: ENDPOINTS.storagePool(pool.id),
        });
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: "删除管理记录失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
            </>
          ),
        });
      } else {
        setNotice({ tone: "error", title: "删除管理记录失败", message: "发生未知错误" });
      }
    } finally {
      setRecordBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        back={{ href: "#/storage", label: "返回存储" }}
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
            <p className="card__hint">
              每个操作都会先要求宿主机密码；销毁与删除管理记录是两件不同的事。
            </p>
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
          <button
            type="button"
            className="button button--danger"
            onClick={openDestroy}
            disabled={busy !== null}
            title="销毁文件系统与成员分区（数据不可恢复）"
          >
            <Icon name="trash" size={16} /> 销毁
          </button>
          <button
            type="button"
            className="button button--danger"
            onClick={() => setRecordOpen(true)}
            disabled={busy !== null}
            title="只删除 ovoNAS 管理记录，不格式化、不卸载、不动数据"
          >
            删除管理记录
          </button>
          {busy ? <span className="muted">正在处理 {ACTION_LABELS[busy]}…</span> : null}
        </div>
        <p className="muted">
          Scrub 只适用于 Btrfs；ext4 的检查需要后端提供独立的文件系统检查入口。
          销毁 / 删除记录都需要在确认框中二次确认。
        </p>
      </section>

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      {activeTaskId ? (
        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">任务进度</h2>
              <p className="card__hint">
                按 task_id 查询；刷新本页或稍后从同一链接打开都会继续显示。
              </p>
            </div>
            <a className="text-link" href={storageHash(pool.id)}>
              <Icon name="close" size={14} /> 收起
            </a>
          </div>
          <TaskProgress taskId={activeTaskId} onSettled={handleTaskSettled} />
        </section>
      ) : null}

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

      <ConfirmDialog
        open={destroyOpen}
        title="销毁存储池"
        danger
        busy={destroyBusy}
        confirmLabel="重新认证并销毁"
        onCancel={() => {
          if (!destroyBusy) setDestroyOpen(false);
        }}
        onConfirm={() => void handleDestroy()}
      >
        <div className="stack">
          <p>
            将销毁 <strong>{pool.name}</strong>（<span className="mono">{pool.fs_uuid}</span>）：
            删除文件系统与成员分区签名，数据不可恢复。
          </p>
          <p className="muted">
            建议先卸载并确认没有正在读写。RAID 成员会全部处理；仅拆除部分成员不是销毁。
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

      <ConfirmDialog
        open={recordOpen}
        title="删除管理记录"
        danger
        busy={recordBusy}
        confirmLabel="只删除记录"
        onCancel={() => {
          if (!recordBusy) setRecordOpen(false);
        }}
        onConfirm={() => void handleDeleteRecord()}
      >
        <div className="stack">
          <p>
            将删除 ovoNAS 中 <strong>{pool.name}</strong> 的管理记录（列在存储池列表里的那一行）。
          </p>
          <ul className="issue-list">
            <li>不会卸载文件系统，也不会停止正在进行的读写。</li>
            <li>不会格式化磁盘、不会删除分区表或任何文件。</li>
            <li>删除后 ovoNAS 不再监控该池；需要时只能重新导入。</li>
          </ul>
          <p className="muted">
            如果目标是清空磁盘数据，请使用「销毁」；本操作只清理管理记录。
          </p>
        </div>
      </ConfirmDialog>
    </div>
  );
}
