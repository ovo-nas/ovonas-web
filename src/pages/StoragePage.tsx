import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  isEndpointMissing,
  listStorageDevices,
  listStoragePools,
  partitionStorageDevice,
  taskIdOf,
  wipeStorageDevice,
} from "../api/client";
import {
  ENDPOINTS,
  type StorageDevice,
  type StoragePool,
  type WipeLevel,
} from "../api/endpoints";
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
import { operationDigest, partitionPlan, wipePlan } from "../lib/digest";
import { StatusBadge } from "../components/StatusBadge";
import { TaskProgress } from "../components/TaskProgress";
import { formatBytes } from "../lib/format";
import { capacityPercent, deviceBlockReason, deviceLabel, memberId } from "../lib/storage";
import {
  poolStatusLabel,
  poolStatusTone,
  smartLabel,
  smartTone,
} from "../lib/status";
import { navigate, storageHash, storageNewHash } from "../routes";

const WIPE_LABELS: Record<WipeLevel, string> = {
  signatures: "擦除签名",
  full_zero: "完全清零",
};

const WIPE_NOTES: Record<WipeLevel, string> = {
  signatures:
    "只清除文件系统 / 分区表签名（mkfs 前的最小清理）。速度快，但数据块仍在，可能被恢复。",
  full_zero:
    "向整盘写入零。耗时随容量线性增长（数小时），完成后数据不可恢复。",
};

interface WipeTarget {
  device: StorageDevice;
  level: WipeLevel;
}

interface WipeError {
  code?: string;
  message: string;
  detail?: string;
}

function noRetryOnMissing(failureCount: number, error: unknown): boolean {
  return !isEndpointMissing(error) && failureCount < 1;
}

function DeviceProtection({ device }: { device: StorageDevice }) {
  if (device.system_disk) {
    return (
      <StatusBadge tone="warn" title={device.lock_reason ?? "根 / boot / efi / swap 所在磁盘"}>
        <Icon name="lock" size={12} /> 系统盘
      </StatusBadge>
    );
  }
  if (device.locked) {
    return (
      <StatusBadge tone="warn" title={device.lock_reason ?? "设备用途无法判定，默认锁定"}>
        <Icon name="lock" size={12} /> 已锁定
      </StatusBadge>
    );
  }
  if (device.in_use_by) {
    return <StatusBadge tone="ok">使用中 · {device.in_use_by}</StatusBadge>;
  }
  return <StatusBadge tone="neutral">可操作</StatusBadge>;
}

function CapacityCell({ pool }: { pool: StoragePool }) {
  const total = pool.capacity?.total_bytes;
  const used = pool.capacity?.used_bytes;
  const percent = capacityPercent(pool);

  if (total === null || total === undefined) {
    return <span className="muted">—</span>;
  }

  return (
    <div className="capacity-cell">
      <span className="num">
        {formatBytes(used)} <span className="muted">/ {formatBytes(total)}</span>
      </span>
      <div className="meter meter--sm" aria-hidden="true">
        <span
          className={percent >= 90 ? "meter__fill meter__fill--high" : "meter__fill"}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export function StoragePage({ taskId = null }: { taskId?: string | null }) {
  const { requestReauth } = useReauth();
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [wipeTarget, setWipeTarget] = useState<WipeTarget | null>(null);
  const [wipeConfirm, setWipeConfirm] = useState("");
  const [wipeError, setWipeError] = useState<WipeError | null>(null);
  const [wipeBusy, setWipeBusy] = useState(false);
  const [partitionTarget, setPartitionTarget] = useState<StorageDevice | null>(null);
  const [partitionBusy, setPartitionBusy] = useState(false);

  const devicesQuery = useQuery({
    queryKey: ["storage", "devices"],
    queryFn: ({ signal }) => listStorageDevices(signal),
    retry: noRetryOnMissing,
  });
  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: noRetryOnMissing,
  });

  const devices = devicesQuery.data ?? [];
  const pools = poolsQuery.data ?? [];
  const refreshing = devicesQuery.isFetching || poolsQuery.isFetching;

  const refresh = () => {
    void devicesQuery.refetch();
    void poolsQuery.refetch();
  };

  const openWipe = (device: StorageDevice, level: WipeLevel) => {
    setWipeTarget({ device, level });
    setWipeConfirm("");
    setWipeError(null);
    setNotice(null);
  };

  const closeWipe = () => {
    if (wipeBusy) return;
    setWipeTarget(null);
    setWipeConfirm("");
    setWipeError(null);
  };

  const handleWipe = async () => {
    if (!wipeTarget || wipeBusy) return;
    const { device, level } = wipeTarget;
    const stableId = device.stable_id;
    if (!stableId) {
      setWipeError({ message: "设备缺少稳定标识，不能作为授权目标" });
      return;
    }
    if (level === "full_zero" && wipeConfirm.trim() !== stableId) {
      setWipeError({ message: "稳定标识不一致，请完整输入后重试" });
      return;
    }

    setWipeBusy(true);
    setWipeError(null);
    try {
      const plan = wipePlan(stableId, level);
      const digest = await operationDigest("storage.disk.wipe", stableId, plan);
      const authorized = await requestReauth({
        op: "storage.disk.wipe",
        target: stableId,
        actionLabel: `${WIPE_LABELS[level]}：${device.model ?? stableId}`,
        summary: (
          <>
            {formatBytes(device.size_bytes)} · {stableId} ·{" "}
            {level === "full_zero" ? "整盘写零" : "仅擦除签名"}
          </>
        ),
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;

      const result = await wipeStorageDevice(stableId, {
        level,
        ticket: authorized.token,
        operation_digest: digest,
      });
      const nextTaskId = taskIdOf(result);

      setWipeTarget(null);
      setWipeConfirm("");
      void devicesQuery.refetch();

      if (nextTaskId) {
        navigate(storageHash(null, nextTaskId));
      } else {
        setNotice({
          tone: "ok",
          title: `${WIPE_LABELS[level]}请求已提交`,
          message: "Core 没有返回 task_id；请稍后刷新设备列表确认结果。",
        });
      }
    } catch (error) {
      if (isEndpointMissing(error)) {
        setWipeTarget(null);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但设备擦除接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.storageDeviceWipe(stableId),
        });
      } else if (error instanceof ApiError) {
        setWipeError({ code: error.code, message: error.message, detail: error.detail });
      } else {
        setWipeError({ message: "擦除请求失败，请稍后重试" });
      }
    } finally {
      setWipeBusy(false);
    }
  };

  const handlePartition = async () => {
    if (!partitionTarget || partitionBusy) return;
    const device = partitionTarget;
    const stableId = device.stable_id;
    if (!stableId) {
      setNotice({ tone: "error", title: "缺少稳定标识", message: "该设备不能作为分区授权目标。" });
      setPartitionTarget(null);
      return;
    }
    setPartitionBusy(true);
    setNotice(null);
    try {
      const plan = partitionPlan(stableId);
      const digest = await operationDigest("storage.disk.partition", stableId, plan);
      const authorized = await requestReauth({
        op: "storage.disk.partition",
        target: stableId,
        actionLabel: `从零新建数据分区：${device.model ?? stableId}`,
        summary: <>清空 GPT/MBR 分区表并创建 GPT + 单个 Linux 数据分区</>,
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;
      const result = await partitionStorageDevice(stableId, {
        ticket: authorized.token,
        operation_digest: digest,
      });
      const nextTaskId = taskIdOf(result);
      setPartitionTarget(null);
      void devicesQuery.refetch();
      if (nextTaskId) {
        navigate(storageHash(null, nextTaskId));
      } else {
        setNotice({
          tone: "ok",
          title: "分区任务已提交",
          message: "请稍后刷新设备列表查看新分区。",
        });
      }
    } catch (error) {
      if (error instanceof ApiError) {
        setNotice({ tone: "error", title: "创建分区失败", message: `${error.message}（${error.code}）` });
      } else {
        setNotice({ tone: "error", title: "创建分区失败", message: "请求失败，请稍后重试。" });
      }
    } finally {
      setPartitionBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="存储"
        title="设备与存储池"
        lead="设备只读识别；系统盘与用途不明的磁盘会被锁定。存储池使用文件系统 UUID 与成员稳定标识，不依赖 /dev/sdX。"
        actions={
          <>
            <a className="button button--solid" href={storageNewHash()}>
              <Icon name="plus" size={16} /> 创建存储池
            </a>
            <button type="button" className="button button--outline" onClick={refresh} disabled={refreshing}>
              <Icon name="refresh" size={16} />
              {refreshing ? "刷新中…" : "刷新"}
            </button>
          </>
        }
      />

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      {taskId ? (
        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">任务进度</h2>
              <p className="card__hint">
                擦除与创建任务在后台执行；刷新页面或稍后从同一链接打开都会继续查询。
              </p>
            </div>
            <a className="text-link" href={storageHash()}>
              <Icon name="close" size={14} /> 收起
            </a>
          </div>
          <TaskProgress
            taskId={taskId}
            onSettled={() => {
              void devicesQuery.refetch();
              void poolsQuery.refetch();
            }}
          />
        </section>
      ) : null}

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">块设备</h2>
            <p className="card__hint">
              SMART 只读；锁定设备不提供软件解锁入口。擦除签名与完全清零都会先要求宿主机密码。
            </p>
          </div>
          {devicesQuery.data ? <span className="tag">{devices.length} 台</span> : null}
        </div>

        {devicesQuery.isPending ? (
          <TableSkeleton rows={4} columns={6} label="正在读取块设备…" />
        ) : isEndpointMissing(devicesQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.storageDevices}
            description="需要返回型号、容量、稳定标识、SMART 健康与系统盘锁定原因。"
            onRetry={() => void devicesQuery.refetch()}
          />
        ) : devicesQuery.isError ? (
          <ErrorPanel
            error={devicesQuery.error}
            title="无法读取块设备"
            hint="检查 Helper 是否以 root 运行，以及它能否读取 sysfs / udev。"
            onRetry={() => void devicesQuery.refetch()}
          />
        ) : devices.length === 0 ? (
          <EmptyPanel
            icon="storage"
            title="没有检测到块设备"
            description="如果主机上确实有磁盘，请检查 Helper 的设备发现权限；未找到稳定标识的整盘会被拒绝作为授权目标。"
            action={
              <button type="button" className="button button--outline" onClick={refresh}>
                重新扫描
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>设备</th>
                  <th className="num">容量</th>
                  <th>稳定标识</th>
                  <th>SMART</th>
                  <th>保护状态</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => {
                  const stable = deviceLabel(device);
                  const health = device.smart?.health;
                  const blockReason = deviceBlockReason(device);
                  const wipeDisabled = blockReason !== null || wipeBusy;
                  return (
                    <tr key={device.id}>
                      <td>
                        <div className="cell-main">{device.model ?? "未知型号"}</div>
                        <div className="cell-sub mono">
                          {device.name ?? device.path ?? device.id}
                          {device.filesystem ? ` · ${device.filesystem}` : ""}
                          {device.mounted ? " · 已挂载" : ""}
                        </div>
                      </td>
                      <td className="num">{formatBytes(device.size_bytes)}</td>
                      <td>
                        <span className="mono cell-wrap">{stable}</span>
                        {device.stable_id_kind ? (
                          <div className="cell-sub">{device.stable_id_kind}</div>
                        ) : null}
                      </td>
                      <td>
                        <StatusBadge tone={smartTone(health)} title={device.smart?.message ?? undefined}>
                          {smartLabel(health)}
                        </StatusBadge>
                        {device.smart?.temperature_celsius !== null &&
                        device.smart?.temperature_celsius !== undefined ? (
                          <div className="cell-sub">{device.smart.temperature_celsius} °C</div>
                        ) : null}
                      </td>
                      <td>
                        <DeviceProtection device={device} />
                        {device.lock_reason ? (
                          <div className="cell-sub">{device.lock_reason}</div>
                        ) : null}
                      </td>
                      <td className="actions-col">
                        <div className="button-row">
                          <button
                            type="button"
                            className="button button--outline button--sm"
                            onClick={() => openWipe(device, "signatures")}
                            disabled={wipeDisabled}
                            title={blockReason ?? "只擦除文件系统 / 分区表签名（需要重新认证）"}
                          >
                            {WIPE_LABELS.signatures}
                          </button>
                          <button
                            type="button"
                            className="button button--danger button--sm"
                            onClick={() => openWipe(device, "full_zero")}
                            disabled={wipeDisabled}
                            title={blockReason ?? "整盘写零（需要输入稳定标识 + 重新认证）"}
                          >
                            {WIPE_LABELS.full_zero}
                          </button>
                          {device.kind !== "partition" ? (
                            <button
                              type="button"
                              className="button button--outline button--sm"
                              onClick={() => setPartitionTarget(device)}
                              disabled={wipeDisabled || partitionBusy}
                              title={blockReason ?? "清空旧分区表并从零创建 GPT + Linux 数据分区"}
                            >
                              新建数据分区
                            </button>
                          ) : null}
                        </div>
                        {blockReason ? <div className="cell-sub">{blockReason}</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">存储池</h2>
            <p className="card__hint">名称与挂载路径分离；ext4 单盘，Btrfs 支持多盘与 Data/Metadata profile。</p>
          </div>
          {poolsQuery.data ? <span className="tag">{pools.length} 个</span> : null}
        </div>

        {poolsQuery.isPending ? (
          <TableSkeleton rows={3} columns={6} label="正在读取存储池…" />
        ) : isEndpointMissing(poolsQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.storagePools}
            description="需要返回名称、文件系统、容量、状态、挂载点与成员稳定标识。"
            onRetry={() => void poolsQuery.refetch()}
          />
        ) : poolsQuery.isError ? (
          <ErrorPanel
            error={poolsQuery.error}
            title="无法读取存储池"
            hint="可能尚未创建任何池，或 Core 的存储模块未初始化。"
            onRetry={() => void poolsQuery.refetch()}
          />
        ) : pools.length === 0 ? (
          <EmptyPanel
            icon="database"
            title="还没有存储池"
            description="创建是分步高危操作：名称与文件系统 → 选盘 → 挂载点 → Btrfs profile → 计划预览 → 宿主机密码确认。"
            action={
              <a className="button button--solid" href={storageNewHash()}>
                <Icon name="plus" size={16} /> 创建存储池
              </a>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>文件系统</th>
                  <th>容量</th>
                  <th>状态</th>
                  <th>挂载点</th>
                  <th>成员</th>
                </tr>
              </thead>
              <tbody>
                {pools.map((pool) => (
                  <tr key={pool.id}>
                    <td>
                      <a className="cell-link" href={storageHash(pool.id)}>
                        {pool.name}
                      </a>
                      <div className="cell-sub mono">{pool.fs_uuid}</div>
                    </td>
                    <td>
                      <span className="mono">{pool.filesystem}</span>
                      {pool.profiles ? (
                        <div className="cell-sub">
                          {pool.profiles.data} / {pool.profiles.metadata}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <CapacityCell pool={pool} />
                    </td>
                    <td>
                      <StatusBadge tone={poolStatusTone(pool.status)}>
                        {poolStatusLabel(pool.status)}
                      </StatusBadge>
                      {pool.origin === "imported" ? (
                        <div className="cell-sub">显式导入</div>
                      ) : null}
                    </td>
                    <td className="mono cell-wrap">{pool.mount_path}</td>
                    <td>
                      <span className="num">{pool.members.length}</span>
                      <div className="cell-sub mono cell-wrap">
                        {pool.members.slice(0, 2).map(memberId).join(", ")}
                        {pool.members.length > 2 ? " …" : ""}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={wipeTarget !== null}
        onClose={closeWipe}
        title={wipeTarget ? `${WIPE_LABELS[wipeTarget.level]}：${wipeTarget.device.model ?? "未知型号"}` : "擦除设备"}
        subtitle="高危操作：先重新认证宿主机管理员，再由 Helper 执行"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={closeWipe}
              disabled={wipeBusy}
            >
              取消
            </button>
            {wipeTarget?.level === "full_zero" ? (
              <button
                type="button"
                className="button button--danger"
                onClick={() => void handleWipe()}
                disabled={
                  wipeBusy ||
                  !wipeTarget.device.stable_id ||
                  wipeConfirm.trim() !== wipeTarget.device.stable_id
                }
              >
                {wipeBusy ? "提交中…" : "重新认证并清零"}
              </button>
            ) : (
              <button
                type="button"
                className="button button--solid"
                onClick={() => void handleWipe()}
                disabled={wipeBusy || !wipeTarget?.device.stable_id}
              >
                {wipeBusy ? "提交中…" : "重新认证并擦除"}
              </button>
            )}
          </>
        }
      >
        {wipeTarget ? (
          <div className="stack">
            <dl className="kv kv--compact">
              <div>
                <dt>稳定标识</dt>
                <dd className="mono cell-wrap">{wipeTarget.device.stable_id ?? "—"}</dd>
              </div>
              <div>
                <dt>容量</dt>
                <dd className="num">{formatBytes(wipeTarget.device.size_bytes)}</dd>
              </div>
              <div>
                <dt>序列号</dt>
                <dd className="mono">{wipeTarget.device.serial ?? "—"}</dd>
              </div>
              <div>
                <dt>内核名 / 路径</dt>
                <dd className="mono cell-wrap">
                  {wipeTarget.device.name ?? wipeTarget.device.path ?? "—"}
                </dd>
              </div>
            </dl>

            <div className={wipeTarget.level === "full_zero" ? "alert alert--error" : "alert alert--warn"}>
              <strong>{WIPE_LABELS[wipeTarget.level]}</strong>
              <p>{WIPE_NOTES[wipeTarget.level]}</p>
            </div>

            {wipeError ? (
              <div className="alert alert--error" role="alert">
                <strong>{wipeError.message}</strong>
                {wipeError.code ? <p className="mono">{wipeError.code}</p> : null}
                {wipeError.detail ? <p className="muted">{wipeError.detail}</p> : null}
              </div>
            ) : null}

            {wipeTarget.level === "full_zero" ? (
              <label className="field">
                <span>输入稳定标识以确认清零</span>
                <input
                  value={wipeConfirm}
                  onChange={(event) => setWipeConfirm(event.target.value)}
                  placeholder={wipeTarget.device.stable_id ?? ""}
                  autoComplete="off"
                  className="mono"
                />
              </label>
            ) : null}

            <p className="muted">
              擦除完成后设备不再带有可识别的文件系统，可重新加入存储池；
              系统盘、已锁定与正在被池使用的设备在列表中已禁用。
            </p>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={partitionTarget !== null}
        title={`新建数据分区：${partitionTarget?.model ?? "设备"}`}
        danger
        busy={partitionBusy}
        confirmLabel={partitionBusy ? "提交中…" : "重新认证并创建分区"}
        onCancel={() => {
          if (!partitionBusy) setPartitionTarget(null);
        }}
        onConfirm={() => void handlePartition()}
      >
        {partitionTarget ? (
          <div className="stack">
            <p>
              将清空 <code className="mono">{partitionTarget.stable_id}</code> 上已有的分区表，
              并创建 GPT 分区表与一个使用整盘空间的 Linux 数据分区。
            </p>
            <p className="muted">
              该操作会破坏设备上原有的分区/文件系统元数据，需要重新认证宿主机管理员；
              新分区会出现在设备列表中，随后可用于创建存储池。
            </p>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
