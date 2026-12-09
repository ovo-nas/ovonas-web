import { useQuery } from "@tanstack/react-query";

import { isEndpointMissing, listStorageDevices, listStoragePools } from "../api/client";
import { ENDPOINTS, type StoragePool } from "../api/endpoints";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { StatusBadge } from "../components/StatusBadge";
import { Icon } from "../components/Icon";
import { formatBytes } from "../lib/format";
import { capacityPercent, memberId } from "../lib/storage";
import {
  poolStatusLabel,
  poolStatusTone,
  smartLabel,
  smartTone,
} from "../lib/status";
import { storageHash } from "../routes";

function noRetryOnMissing(failureCount: number, error: unknown): boolean {
  return !isEndpointMissing(error) && failureCount < 1;
}

function DeviceProtection({ device }: { device: Awaited<ReturnType<typeof listStorageDevices>>[number] }) {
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

export function StoragePage() {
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

  return (
    <div className="stack">
      <PageHeader
        eyebrow="存储"
        title="设备与存储池"
        lead="设备只读识别；系统盘与用途不明的磁盘会被锁定。存储池使用文件系统 UUID 与成员稳定标识，不依赖 /dev/sdX。"
        actions={
          <button type="button" className="button button--outline" onClick={refresh} disabled={refreshing}>
            <Icon name="refresh" size={16} />
            {refreshing ? "刷新中…" : "刷新"}
          </button>
        }
      />

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">块设备</h2>
            <p className="card__hint">SMART 只读；锁定设备不提供软件解锁入口。</p>
          </div>
          {devicesQuery.data ? <span className="tag">{devices.length} 台</span> : null}
        </div>

        {devicesQuery.isPending ? (
          <TableSkeleton rows={4} columns={5} label="正在读取块设备…" />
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
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => {
                  const stable = device.stable_id ?? device.path ?? device.id;
                  const health = device.smart?.health;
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
            description="存储池创建是分步高危操作：命名 → 选盘 → 文件系统 → 存储方式 → 挂载点 → 计划确认。当前版本尚未提供创建向导。"
            action={
              <button type="button" className="button button--outline" onClick={refresh}>
                <Icon name="refresh" size={16} /> 重新扫描
              </button>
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
    </div>
  );
}
