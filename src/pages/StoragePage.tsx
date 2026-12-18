import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  destroyStoragePool,
  isEndpointMissing,
  listStorageDevices,
  listStoragePools,
  runPoolAction,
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
import {
  operationDigest,
  poolActionPlan,
  poolDestroyPlan,
  wipePlan,
} from "../lib/digest";
import { StatusBadge } from "../components/StatusBadge";
import { useTaskTips } from "../components/TaskTipsProvider";
import { formatBytes } from "../lib/format";
import { capacityPercent, deviceLabel, memberId } from "../lib/storage";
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

function deviceKindLabel(kind: string | undefined): string {
  switch (kind) {
    case "disk":
      return "磁盘";
    case "partition":
      return "分区";
    case "virtual":
      return "虚拟盘";
    case "loop":
      return "loop";
    case "optical":
      return "光驱";
    default:
      return kind ?? "设备";
  }
}

function partitionBelongsTo(partition: StorageDevice, disk: StorageDevice): boolean {
  if (partition.kind !== "partition") return false;
  if (partition.id.startsWith(`${disk.id}-part`)) return true;
  const diskName = disk.name ?? "";
  const partName = partition.name ?? "";
  if (!diskName || !partName.startsWith(diskName)) return false;
  return /^(p)?\d+$/.test(partName.slice(diskName.length));
}

function partitionsOf(disk: StorageDevice, devices: StorageDevice[]): StorageDevice[] {
  return devices.filter((item) => partitionBelongsTo(item, disk));
}

type ProtectedReasonKey =
  | "system"
  | "pool"
  | "mounted"
  | "filesystem"
  | "locked"
  | "occupied";

interface ProtectedGroupDef {
  key: ProtectedReasonKey;
  title: string;
  hint: string;
}

const PROTECTED_GROUP_DEFS: ProtectedGroupDef[] = [
  {
    key: "system",
    title: "系统盘",
    hint: "根 / boot / EFI / swap 所在磁盘，硬锁保护，不可用于存储池或擦除",
  },
  {
    key: "pool",
    title: "被已知存储池占用",
    hint: "属于 ovoNAS 存储池成员，请在对应存储池中卸载、扩容或删除",
  },
  {
    key: "mounted",
    title: "已挂载的其他文件系统",
    hint: "挂载中的设备禁止擦除或加入存储池，请先在宿主机卸载",
  },
  {
    key: "filesystem",
    title: "磁盘内已有文件系统 / 分区",
    hint: "未挂载但带有文件系统签名或分区信息，擦除签名后可作为空盘使用",
  },
  {
    key: "locked",
    title: "其他锁定 / 无法判定设备",
    hint: "缺少稳定标识或用途无法判定，默认锁定",
  },
  {
    key: "occupied",
    title: "被其他用途占用",
    hint: "被 LVM / LUKS / DM 等占用，请先在宿主机处理",
  },
];

function classifyProtectedDevice(
  device: StorageDevice,
  partitions: StorageDevice[],
  poolName: string | undefined,
): ProtectedReasonKey | null {
  if (device.system_disk) return "system";
  if (poolName) return "pool";
  if (!device.stable_id) return "locked";
  if (device.locked) return "locked";
  if (device.mounted) return "mounted";
  if (
    device.filesystem ||
    device.filesystem_uuid ||
    partitions.length > 0 ||
    partitions.some((part) => part.filesystem || part.filesystem_uuid)
  ) {
    return "filesystem";
  }
  if (device.in_use_by) return "occupied";
  return null;
}

function protectedDeviceReason(
  device: StorageDevice,
  reason: ProtectedReasonKey,
  partitions: StorageDevice[],
): string | null {
  switch (reason) {
    case "system":
      return device.lock_reason ?? "根 / boot / EFI / swap 所在磁盘";
    case "pool":
      return null;
    case "mounted":
      return device.in_use_by?.startsWith("/")
        ? `已挂载于 ${device.in_use_by}`
        : "当前处于挂载状态";
    case "filesystem":
      if (device.filesystem_uuid) return `已有文件系统 UUID ${device.filesystem_uuid}`;
      if (partitions.length > 0) {
        const formatted = partitions.filter(
          (part) => part.filesystem || part.filesystem_uuid,
        ).length;
        return formatted > 0
          ? `${partitions.length} 个分区（其中 ${formatted} 个已有文件系统）`
          : `${partitions.length} 个分区`;
      }
      return "已有文件系统或分区信息";
    case "locked":
      return device.lock_reason ?? "缺少稳定标识或设备用途无法判定";
    case "occupied":
      return device.in_use_by ? `被 ${device.in_use_by} 占用` : "被其他用途占用";
  }
}

function DeviceProtection({
  device,
  poolName,
}: {
  device: StorageDevice;
  poolName?: string;
}) {
  if (device.system_disk) {
    return (
      <StatusBadge tone="warn" title={device.lock_reason ?? "根 / boot / efi / swap 所在磁盘"}>
        <Icon name="lock" size={12} /> 系统盘
      </StatusBadge>
    );
  }
  if (poolName) {
    return <StatusBadge tone="ok">使用中 · {poolName}</StatusBadge>;
  }
  if (device.locked) {
    return (
      <StatusBadge tone="warn" title={device.lock_reason ?? "设备用途无法判定，默认锁定"}>
        <Icon name="lock" size={12} /> 已锁定
      </StatusBadge>
    );
  }
  if (device.mounted) {
    return <StatusBadge tone="warn">已挂载</StatusBadge>;
  }
  if (device.filesystem || device.filesystem_uuid) {
    return <StatusBadge tone="warn">已有文件系统</StatusBadge>;
  }
  if (device.in_use_by) {
    return <StatusBadge tone="warn">占用 · {device.in_use_by}</StatusBadge>;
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

export function StoragePage({
  taskId = null,
  embedded = false,
}: {
  taskId?: string | null;
  embedded?: boolean;
}) {
  const { requestReauth } = useReauth();
  const { trackTask } = useTaskTips();
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [wipeTarget, setWipeTarget] = useState<WipeTarget | null>(null);
  const [wipeConfirm, setWipeConfirm] = useState("");
  const [wipeError, setWipeError] = useState<WipeError | null>(null);
  const [wipeBusy, setWipeBusy] = useState(false);
  const [unmountBusyId, setUnmountBusyId] = useState<string | null>(null);
  const [destroyTarget, setDestroyTarget] = useState<StoragePool | null>(null);
  const [destroyName, setDestroyName] = useState("");
  const [destroyBusy, setDestroyBusy] = useState(false);
  const [destroyError, setDestroyError] = useState<string | null>(null);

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
  const physicalDisks = devices.filter(
    (device) => device.kind !== "partition" && device.kind !== "loop" && device.kind !== "optical",
  );
  const poolNameByMember = new Map<string, string>();
  for (const pool of pools) {
    for (const member of pool.members) {
      poolNameByMember.set(memberId(member), pool.name);
    }
  }
  const classifiedDisks = physicalDisks.map((device) => {
    const partitions = partitionsOf(device, devices);
    const poolName = poolNameByMember.get(device.stable_id ?? device.id);
    const reason = classifyProtectedDevice(device, partitions, poolName);
    return { device, partitions, poolName, reason };
  });
  const availableDisks = classifiedDisks
    .filter((item) => item.reason === null)
    .map((item) => item.device);
  const protectedGroups = PROTECTED_GROUP_DEFS.map((def) => ({
    ...def,
    items: classifiedDisks.filter((item) => item.reason === def.key),
  })).filter((group) => group.items.length > 0);
  const protectedCount = protectedGroups.reduce(
    (total, group) => total + group.items.length,
    0,
  );

  const refresh = () => {
    void devicesQuery.refetch();
    void poolsQuery.refetch();
  };

  useEffect(() => {
    if (!taskId) return;
    trackTask(taskId, {
      onSettled: () => {
        void devicesQuery.refetch();
        void poolsQuery.refetch();
      },
    });
  }, [taskId, trackTask]);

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
        trackTask(nextTaskId, {
          onSettled: () => {
            void devicesQuery.refetch();
            void poolsQuery.refetch();
          },
        });
        navigate(storageHash());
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

  const handleUnmountPool = async (pool: StoragePool) => {
    if (unmountBusyId) return;
    setUnmountBusyId(pool.id);
    setNotice(null);
    try {
      const plan = poolActionPlan("storage.unmount", pool.id);
      const digest = await operationDigest("storage.unmount", pool.id, plan);
      const authorized = await requestReauth({
        op: "storage.unmount",
        target: pool.id,
        actionLabel: `卸载存储池「${pool.name}」`,
        summary: (
          <>
            {pool.filesystem} · {pool.mount_path}
          </>
        ),
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;
      const result = await runPoolAction(pool.id, "unmount");
      const nextTaskId = taskIdOf(result);
      if (nextTaskId) {
        trackTask(nextTaskId, { onSettled: () => refresh() });
        navigate(storageHash());
      } else {
        setNotice({
          tone: "ok",
          title: "卸载请求已提交",
          message: "Core 没有返回 task_id；请刷新确认状态。",
        });
        refresh();
      }
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "卸载接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.storagePoolUnmount(pool.id),
        });
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: "卸载失败",
          message: `${error.message}（${error.code}）`,
        });
      } else {
        setNotice({ tone: "error", title: "卸载失败", message: "发生未知错误" });
      }
    } finally {
      setUnmountBusyId(null);
    }
  };

  const openDestroyPool = (pool: StoragePool) => {
    setDestroyTarget(pool);
    setDestroyName("");
    setDestroyError(null);
    setNotice(null);
  };

  const handleDestroyPool = async () => {
    if (!destroyTarget || destroyBusy) return;
    if (destroyName.trim() !== destroyTarget.name) {
      setDestroyError(`请输入完整的池名「${destroyTarget.name}」以确认`);
      return;
    }
    const pool = destroyTarget;
    setDestroyBusy(true);
    setDestroyError(null);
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
      setDestroyTarget(null);
      setDestroyName("");
      if (nextTaskId) {
        trackTask(nextTaskId, { onSettled: () => refresh() });
        navigate(storageHash());
      } else {
        setNotice({
          tone: "ok",
          title: "删除请求已提交",
          message: "Core 没有返回 task_id；请稍后刷新确认。",
        });
        refresh();
      }
    } catch (error) {
      if (isEndpointMissing(error)) {
        setDestroyTarget(null);
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "销毁接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.storagePoolDestroy(pool.id),
        });
      } else if (error instanceof ApiError) {
        setDestroyError(`${error.message}（${error.code}）`);
      } else {
        setDestroyError("删除失败，请稍后重试");
      }
    } finally {
      setDestroyBusy(false);
    }
  };

  const headerActions = (
    <>
      <a className="button button--solid" href={storageNewHash()}>
        <Icon name="plus" size={16} /> 创建存储池
      </a>
      <button
        type="button"
        className="button button--outline"
        onClick={refresh}
        disabled={refreshing}
      >
        <Icon name="refresh" size={16} />
        {refreshing ? "刷新中…" : "刷新"}
      </button>
    </>
  );

  return (
    <div className="stack">
      {embedded ? (
        <div className="file-toolbar">
          <span className="file-toolbar__count">
            {availableDisks.length} 块可用磁盘 · {pools.length} 个存储池
          </span>
          <div className="toolbar">{headerActions}</div>
        </div>
      ) : (
        <PageHeader
          eyebrow="存储"
          title="设备与存储池"
          actions={headerActions}
        />
      )}

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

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
          <div className="device-layout">
            <div className="device-section__head">
              <div>
                <h3 className="device-section__title">可用数据盘</h3>
                <p className="card__hint">未挂载、未锁定，可直接新建分区或创建存储池。</p>
              </div>
              <span className="tag">{availableDisks.length} 块</span>
            </div>

            {availableDisks.length === 0 ? (
              <div className="device-empty">
                当前没有可直接操作的空闲磁盘；已挂载或属于存储池的设备在下方“受保护 / 使用中设备”中查看。
              </div>
            ) : (
              <div className="device-grid">
                {availableDisks.map((device) => {
                  const stable = deviceLabel(device);
                  const health = device.smart?.health;
                  const partitions = partitionsOf(device, devices);
                  return (
                    <article className="device-card" key={device.id}>
                      <header className="device-card__head">
                        <div className="device-card__identity">
                          <div className="device-card__title">{device.model ?? "未知型号"}</div>
                          <div className="device-card__meta mono">
                            {device.name ?? device.path ?? device.id}
                            <span className="tag tag--inline">{deviceKindLabel(device.kind)}</span>
                          </div>
                        </div>
                        <div className="device-card__size">{formatBytes(device.size_bytes)}</div>
                      </header>

                      <div className="device-card__badges">
                        <StatusBadge tone={smartTone(health)} title={device.smart?.message ?? undefined}>
                          SMART {smartLabel(health)}
                        </StatusBadge>
                        {device.smart?.temperature_celsius !== null &&
                        device.smart?.temperature_celsius !== undefined ? (
                          <span className="tag">{device.smart.temperature_celsius} °C</span>
                        ) : null}
                        <span className="tag">
                          {partitions.length > 0 ? `${partitions.length} 个分区` : "未分区"}
                        </span>
                      </div>

                      <div className="device-card__stable mono" title="稳定标识">
                        {stable}
                      </div>

                      {partitions.length > 0 ? (
                        <div className="partition-list">
                          <div className="partition-list__title">分区（{partitions.length}）</div>
                          {partitions.map((partition) => (
                            <div className="partition-row" key={partition.id}>
                              <div className="partition-row__main">
                                <span className="mono partition-row__name">{partition.name}</span>
                                <span className="cell-sub">
                                  {partition.filesystem ??
                                    (partition.filesystem_uuid ? "已有文件系统" : "未格式化")}
                                  {partition.filesystem_uuid ? ` · ${partition.filesystem_uuid}` : ""}
                                </span>
                              </div>
                              <span className="partition-row__size">{formatBytes(partition.size_bytes)}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      <footer className="device-card__actions">
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={() => openWipe(device, "signatures")}
                          disabled={wipeBusy}
                          title="只擦除文件系统 / 分区表签名"
                        >
                          擦除签名
                        </button>
                        <button
                          type="button"
                          className="button button--danger button--sm"
                          onClick={() => openWipe(device, "full_zero")}
                          disabled={wipeBusy}
                          title="整盘写零（需要输入稳定标识并重新认证）"
                        >
                          完全清零
                        </button>
                      </footer>
                    </article>
                  );
                })}
              </div>
            )}

            {protectedGroups.length > 0 ? (
              <details className="device-more">
                <summary>
                  受保护 / 使用中设备（{protectedCount}）
                  <span className="muted"> · 按原因分组</span>
                </summary>
                <div className="device-groups">
                  {protectedGroups.map((group) => (
                    <section className="device-reason-group" key={group.key}>
                      <div className="device-reason-group__head">
                        <h3 className="device-section__title">{group.title}</h3>
                        <span className="tag">{group.items.length} 块</span>
                        <p className="card__hint">{group.hint}</p>
                      </div>
                      <div className="device-grid device-grid--protected">
                        {group.items.map(({ device, partitions, poolName }) => {
                          const stable = deviceLabel(device);
                          const reason = protectedDeviceReason(
                            device,
                            group.key,
                            partitions,
                          );
                          return (
                            <article
                              className="device-card device-card--protected"
                              key={device.id}
                            >
                              <header className="device-card__head">
                                <div className="device-card__identity">
                                  <div className="device-card__title">
                                    {device.model ?? "未知型号"}
                                  </div>
                                  <div className="device-card__meta mono">
                                    {device.name ?? device.path ?? device.id}
                                    <span className="tag tag--inline">
                                      {deviceKindLabel(device.kind)}
                                    </span>
                                  </div>
                                </div>
                                <div className="device-card__size">
                                  {formatBytes(device.size_bytes)}
                                </div>
                              </header>
                              <div className="device-card__badges">
                                <DeviceProtection device={device} poolName={poolName} />
                                {partitions.length > 0 ? (
                                  <span className="tag">{partitions.length} 个分区</span>
                                ) : null}
                                {device.filesystem ? (
                                  <span className="tag">{device.filesystem}</span>
                                ) : null}
                              </div>
                              <div
                                className="device-card__stable mono"
                                title="稳定标识"
                              >
                                {stable}
                              </div>
                              {reason ? (
                                <p className="device-card__reason" title={reason}>
                                  {reason}
                                </p>
                              ) : null}
                              {group.key === "filesystem" ? (
                                <footer className="device-card__actions">
                                  <button
                                    type="button"
                                    className="button button--outline button--sm"
                                    onClick={() => openWipe(device, "signatures")}
                                    disabled={wipeBusy}
                                    title="只擦除文件系统 / 分区表签名"
                                  >
                                    擦除签名
                                  </button>
                                  <button
                                    type="button"
                                    className="button button--danger button--sm"
                                    onClick={() => openWipe(device, "full_zero")}
                                    disabled={wipeBusy}
                                    title="整盘写零（需要输入稳定标识并重新认证）"
                                  >
                                    完全清零
                                  </button>
                                </footer>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </details>
            ) : null}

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
                  <th className="actions-col">操作</th>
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
                    <td>
                      <span className="mono nowrap">{pool.mount_path}</span>
                    </td>
                    <td>
                      <span className="num">{pool.members.length}</span>
                      <div className="cell-sub mono cell-wrap">
                        {pool.members.slice(0, 2).map(memberId).join(", ")}
                        {pool.members.length > 2 ? " …" : ""}
                      </div>
                    </td>
                    <td className="actions-col">
                      <div className="toolbar">
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={() => void handleUnmountPool(pool)}
                          disabled={
                            unmountBusyId !== null ||
                            pool.status === "unmounted" ||
                            pool.status === "missing"
                          }
                          title={
                            pool.status === "missing"
                              ? "成员盘离线，存储池已自动卸载"
                              : pool.status === "unmounted"
                                ? "存储池未挂载"
                                : "卸载存储池"
                          }
                        >
                          {unmountBusyId === pool.id ? "卸载中…" : "卸载"}
                        </button>
                        <button
                          type="button"
                          className="button button--danger button--sm"
                          onClick={() => openDestroyPool(pool)}
                          disabled={destroyBusy}
                          title="卸载并删除存储池，磁盘恢复为未使用"
                        >
                          删除
                        </button>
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
        open={destroyTarget !== null}
        title="删除存储池"
        danger
        busy={destroyBusy}
        confirmLabel="重新认证并删除"
        onCancel={() => {
          if (!destroyBusy) setDestroyTarget(null);
        }}
        onConfirm={() => void handleDestroyPool()}
      >
        {destroyTarget ? (
          <div className="stack">
            <p>
              将卸载并删除 <strong>{destroyTarget.name}</strong>，擦除成员盘文件系统签名并删除池记录，
              磁盘恢复为未使用状态；数据不可恢复。
            </p>
            {destroyError ? (
              <div className="alert alert--error" role="alert">
                <strong>{destroyError}</strong>
              </div>
            ) : null}
            <label className="field">
              <span>输入池名「{destroyTarget.name}」以确认</span>
              <input
                value={destroyName}
                onChange={(event) => setDestroyName(event.target.value)}
                placeholder={destroyTarget.name}
                autoComplete="off"
                className="mono"
              />
            </label>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
