import { useQuery } from "@tanstack/react-query";

import {
  dismissStorageAlert,
  getHealth,
  getSystemInfo,
  isApiError,
  isEndpointMissing,
  listStorageAlerts,
} from "../api/client";
import type { Health, SessionUser, SystemInfo } from "../api/types";
import { Icon } from "../components/Icon";
import { StatusBadge } from "../components/StatusBadge";
import { formatKib, formatLoad, formatPercent, formatUptime } from "../lib/format";

const POLL_MS = 5_000;

interface DashboardProps {
  user: SessionUser;
}

function errorMessage(error: unknown): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return "加载失败";
}

function HelperBanner({ health, info }: { health?: Health; info?: SystemInfo }) {
  const reachable = health?.helper?.reachable ?? info?.helper_privileged ?? null;

  if (reachable === false) {
    return (
      <div className="alert alert--error" role="alert">
        <strong>Root Helper 不可达</strong>
        <p>
          依赖特权侧的操作已全部暂停（存储池、文件访问、应用安装等）。请检查
          <code>ovonas-helper.socket</code> 与 <code>/run/ovonas/helper.sock</code> 权限，
          以及 <code>helper.core_uid</code> 是否等于 <code>nas</code> 的 UID。
        </p>
        {health?.helper?.message ? <p className="mono">{health.helper.message}</p> : null}
      </div>
    );
  }

  if (info && !info.helper_privileged) {
    return (
      <div className="alert alert--warn" role="status">
        <strong>Helper 未以 root 运行</strong>
        <p>
          系统信息仍可读取，但特权操作会被拒绝。当前是开发模式（
          <code>allow_non_root</code>），生产环境请用 systemd 以 root 启动 Helper。
        </p>
      </div>
    );
  }

  return null;
}

function Skeleton() {
  return (
    <div className="stack" aria-hidden="true">
      <div className="card skeleton skeleton--hero" />
      <div className="stat-row">
        {[0, 1, 2].map((index) => (
          <div className="card skeleton skeleton--stat" key={index} />
        ))}
      </div>
    </div>
  );
}

export function Dashboard({ user }: DashboardProps) {
  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: POLL_MS,
    retry: 1,
  });

  const infoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: ({ signal }) => getSystemInfo(signal),
    refetchInterval: POLL_MS,
    retry: 1,
  });

  const alertsQuery = useQuery({
    queryKey: ["storage-alerts"],
    queryFn: ({ signal }) => listStorageAlerts(signal),
    refetchInterval: POLL_MS,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const alerts = alertsQuery.data ?? [];

  const dismissAlert = async (id: string) => {
    try {
      await dismissStorageAlert(id);
    } catch {
      // 失败时保留提示，等待下一次刷新。
    } finally {
      void alertsQuery.refetch();
    }
  };

  const info = infoQuery.data;
  const health = healthQuery.data;
  const failed = infoQuery.isError && !info;
  const refreshing = healthQuery.isFetching || infoQuery.isFetching;
  const updatedAt = Math.max(healthQuery.dataUpdatedAt, infoQuery.dataUpdatedAt);

  const refresh = () => {
    void healthQuery.refetch();
    void infoQuery.refetch();
  };

  const coreTone = health ? (health.status === "ok" ? "ok" : "warn") : "neutral";
  const coreLabel = health ? (health.status === "ok" ? "Core 正常" : "Core 降级") : "Core 未知";

  const helperReachable = health?.helper?.reachable ?? info?.helper_privileged;
  const helperTone = helperReachable === undefined ? "neutral" : helperReachable ? "ok" : "error";
  const helperLabel =
    helperReachable === undefined
      ? "Helper 未知"
      : helperReachable
        ? "Helper 就绪"
        : "Helper 不可达";

  const memoryUsedKib = info ? Math.max(0, info.memory_total_kib - info.memory_available_kib) : 0;
  const memoryPercent = info ? formatPercent(memoryUsedKib, info.memory_total_kib) : 0;

  if (!info && infoQuery.isPending) {
    return <Skeleton />;
  }

  if (failed) {
    return (
      <div className="stack">
        <div className="alert alert--error" role="alert">
          <strong>无法读取系统信息</strong>
          <p>{errorMessage(infoQuery.error)}</p>
          <p className="muted">
            常见原因：Core 尚未启动、Helper 未就绪、反向代理拦截了 <code>/api</code>。
          </p>
          <button type="button" className="button button--solid" onClick={refresh}>
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!info) return null;

  return (
    <div className="stack">
      {alerts.map((alert) => (
        <div className="alert alert--warn alert--dismissible" key={alert.id} role="alert">
          <div className="alert__body">
            <Icon name="warning" size={18} />
            <p>{alert.message}</p>
          </div>
          <button
            type="button"
            className="icon-button icon-button--sm"
            title="关闭提示"
            aria-label="关闭提示"
            onClick={() => void dismissAlert(alert.id)}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
      <HelperBanner health={health} info={info} />

      {healthQuery.isError ? (
        <div className="alert alert--warn" role="status">
          健康检查失败：{errorMessage(healthQuery.error)}，以下数据为上次结果。
        </div>
      ) : null}

      <section className="card card--hero">
        <div>
          <p className="eyebrow">系统概览</p>
          <h2 className="hero__host">{info.hostname}</h2>
          <p className="hero__meta">
            {info.os_name}
            {info.os_version !== "unknown" ? ` ${info.os_version}` : ""} · {info.kernel} ·{" "}
            {info.arch}
          </p>
        </div>
        <div className="hero__aside">
          <p className="muted">
            {updatedAt > 0
              ? `更新于 ${new Date(updatedAt).toLocaleTimeString("zh-CN", { hour12: false })}`
              : "等待数据"}
          </p>
          <button
            type="button"
            className="button button--outline"
            onClick={refresh}
            disabled={refreshing}
          >
            {refreshing ? "刷新中…" : "立即刷新"}
          </button>
        </div>
      </section>

      <div className="stat-row">
        <article className="card stat">
          <p className="card__label">系统状态</p>
          <div className="badge-row">
            <StatusBadge tone={coreTone} pulse={health?.status === "ok"}>
              {coreLabel}
            </StatusBadge>
            <StatusBadge tone={helperTone} pulse={helperReachable === true}>
              {helperLabel}
            </StatusBadge>
          </div>
          <p className="muted">
            ovoNAS {info.ovonas_version}
            {health ? ` · 运行 ${formatUptime(health.uptime_secs ?? 0)}` : ""}
          </p>
        </article>

        <article className="card stat">
          <p className="card__label">运行时间</p>
          <p className="stat__value">{formatUptime(info.uptime_secs)}</p>
          <p className="muted">自内核启动</p>
        </article>

        <article className="card stat">
          <p className="card__label">平均负载</p>
          <p className="stat__value">{formatLoad(info.load_average)}</p>
          <p className="muted">1 分钟 / 5 分钟 / 15 分钟</p>
        </article>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card__head">
            <h2 className="card__title">系统信息</h2>
          </div>
          <dl className="kv">
            <div>
              <dt>主机名</dt>
              <dd>{info.hostname}</dd>
            </div>
            <div>
              <dt>操作系统</dt>
              <dd>{info.os_name}</dd>
            </div>
            <div>
              <dt>内核</dt>
              <dd className="mono">{info.kernel}</dd>
            </div>
            <div>
              <dt>架构</dt>
              <dd>{info.arch}</dd>
            </div>
            <div>
              <dt>CPU 核心</dt>
              <dd>{info.cpu_count} 核</dd>
            </div>
            <div>
              <dt>登录用户</dt>
              <dd>{user.username}</dd>
            </div>
          </dl>
        </section>

        <section className="card">
          <div className="card__head">
            <h2 className="card__title">内存</h2>
            <span className="muted">{memoryPercent.toFixed(0)}%</span>
          </div>
          <p className="stat__value">{formatKib(memoryUsedKib)}</p>
          <p className="muted">已用 / 总计 {formatKib(info.memory_total_kib)}</p>
          <div
            className="meter"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(memoryPercent)}
            aria-label="内存使用率"
          >
            <span
              className={memoryPercent >= 90 ? "meter__fill meter__fill--high" : "meter__fill"}
              style={{ width: `${memoryPercent}%` }}
            />
          </div>
          <p className="muted">可用 {formatKib(info.memory_available_kib)}</p>

          <div className="divider" />

          <div className="card__head">
            <h2 className="card__title">Helper</h2>
            <StatusBadge tone={helperTone}>{helperLabel}</StatusBadge>
          </div>
          <p className="muted">
            {info.helper_privileged
              ? "以 root 运行，可执行挂载、设备与文件权限操作。"
              : "以非 root 运行（开发模式），特权操作会被拒绝。"}
          </p>
        </section>
      </div>
    </div>
  );
}
