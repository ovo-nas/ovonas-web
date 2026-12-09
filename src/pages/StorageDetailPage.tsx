import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  ApiError,
  getStoragePool,
  isEndpointMissing,
  listStoragePools,
  runPoolAction,
} from "../api/client";
import {
  ENDPOINTS,
  type PoolAction,
  type PoolMember,
  type StoragePool,
} from "../api/endpoints";
import { Icon } from "../components/Icon";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import {
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { StatusBadge } from "../components/StatusBadge";
import { formatBytes, formatDateTime, formatPercent } from "../lib/format";
import { capacityPercent, memberId, memberObject } from "../lib/storage";
import { poolStatusLabel, poolStatusTone, smartLabel, smartTone } from "../lib/status";

interface StorageDetailPageProps {
  poolId: string;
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

export function StorageDetailPage({ poolId }: StorageDetailPageProps) {
  const { requestReauth } = useReauth();
  const [busy, setBusy] = useState<PoolAction | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);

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

  const fallback = poolsQuery.data?.find((pool) => pool.id === poolId);
  const pool: StoragePool | undefined = detailQuery.data ?? fallback;
  const detailMissing = isEndpointMissing(detailQuery.error);
  const loading =
    (!pool && detailQuery.isPending) ||
    (!pool && !detailQuery.isError && poolsQuery.isPending);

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
            onRetry={() => {
              void detailQuery.refetch();
              void poolsQuery.refetch();
            }}
          />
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
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  const rows = memberRows(pool);
  const percent = capacityPercent(pool);
  const unmounted = pool.status === "unmounted";
  const isBtrfs = pool.filesystem === "btrfs";

  const runAction = async (action: PoolAction) => {
    const label = ACTION_LABELS[action];
    const path = actionPath(pool.id, action);
    setBusy(action);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: ACTION_OPS[action],
        target: pool.fs_uuid,
        actionLabel: `${label}存储池「${pool.name}」`,
        summary: (
          <>
            {pool.filesystem} · {pool.mount_path} · 成员 {pool.members.length} 台
          </>
        ),
        digest: {
          action,
          pool_id: pool.id,
          fs_uuid: pool.fs_uuid,
          mount_path: pool.mount_path,
        },
      });
      if (!authorized) return;

      const result = await runPoolAction(pool.id, action);
      setNotice({
        tone: "ok",
        title: `${label}请求已提交`,
        message: result.task_id ? (
          <>
            任务 <code>{result.task_id}</code> 已进入队列，状态由 Task Manager 推进。
          </>
        ) : (
          "任务已进入队列。"
        ),
      });
      void detailQuery.refetch();
      void poolsQuery.refetch();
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
            <p className="card__hint">每个操作都会先要求重新认证；删除与销毁是不同操作，本页不提供。</p>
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
          {busy ? <span className="muted">正在处理 {ACTION_LABELS[busy]}…</span> : null}
        </div>
        <p className="muted">
          Scrub 只适用于 Btrfs；ext4 的检查需要后端提供独立的文件系统检查入口。
        </p>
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
    </div>
  );
}
