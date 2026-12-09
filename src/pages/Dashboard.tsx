import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { getHealth, getSystemInfo, isApiError } from "../api/client";
import type { Health, SessionUser, SystemInfo } from "../api/types";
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

interface MetricProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  wide?: boolean;
}

function Metric({ label, value, hint, wide = false }: MetricProps) {
  return (
    <section className={`metric${wide ? " metric--wide" : ""}`}>
      <h2 className="metric__label">{label}</h2>
      <div className="metric__value">{value}</div>
      {hint ? <p className="metric__hint">{hint}</p> : null}
    </section>
  );
}

function HelperBanner({
  health,
  info,
}: {
  health?: Health;
  info?: SystemInfo;
}) {
  const reachable = health?.helper?.reachable ?? info?.helper_privileged ?? null;

  if (reachable === false) {
    const reason = health?.helper?.message;
    return (
      <div className="banner banner--error" role="alert">
        <span className="banner__icon" aria-hidden="true">
          !
        </span>
        <div>
          <strong>Root Helper 不可达</strong>
          <p>
            依赖特权侧的操作已全部暂停（存储池创建/挂载、文件访问、应用安装等）。
            只读信息仍由 Core 提供。请检查 <code>ovonas-helper.socket</code> 是否已启动、
            <code>/run/ovonas/helper.sock</code> 权限是否为 <code>nas:nas 0600</code>，以及
            <code>config.toml</code> 中 <code>helper.core_uid</code> 是否等于 <code>nas</code> 的
            UID。
          </p>
          {reason ? <p className="banner__detail">Helper 返回：{reason}</p> : null}
        </div>
      </div>
    );
  }

  if (info && !info.helper_privileged) {
    return (
      <div className="banner banner--warn" role="alert">
        <span className="banner__icon" aria-hidden="true">
          !
        </span>
        <div>
          <strong>Helper 未以 root 运行</strong>
          <p>
            系统信息可以读取，但任何特权操作都会被拒绝。请用
            <code>systemctl show ovonas-helper.service -p User -p ExecStart</code>
            检查进程身份，或确认 unit 没有被 drop-in 改成非 root。
          </p>
        </div>
      </div>
    );
  }

  return null;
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

  const info = infoQuery.data;
  const health = healthQuery.data;
  const loading = infoQuery.isPending;
  const failed = infoQuery.isError && !info;
  const refreshing = healthQuery.isFetching || infoQuery.isFetching;

  const updatedAt = Math.max(healthQuery.dataUpdatedAt, infoQuery.dataUpdatedAt);

  function refresh() {
    void healthQuery.refetch();
    void infoQuery.refetch();
  }

  const coreTone = health ? (health.status === "ok" ? "ok" : "warn") : "neutral";
  const coreLabel = health
    ? health.status === "ok"
      ? "Core 正常"
      : "Core 降级"
    : "Core 状态未知";

  const helperReachable = health?.helper?.reachable ?? info?.helper_privileged;
  const helperTone =
    helperReachable === undefined ? "neutral" : helperReachable ? "ok" : "error";
  const helperLabel =
    helperReachable === undefined
      ? "Helper 未知"
      : helperReachable
        ? "Helper 已就绪"
        : "Helper 不可达";

  const memoryUsedKib = info
    ? Math.max(0, info.memory_total_kib - info.memory_available_kib)
    : 0;
  const memoryPercent = info
    ? formatPercent(memoryUsedKib, info.memory_total_kib)
    : 0;

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <p className="page__eyebrow">系统概览</p>
          <h1 className="page__title">{info ? info.hostname : "正在连接 Core…"}</h1>
          <p className="page__subtitle">
            你好，{user.username}。数据每 {POLL_MS / 1000} 秒自动刷新
            {updatedAt > 0
              ? ` · 最后更新 ${new Date(updatedAt).toLocaleTimeString("zh-CN", {
                  hour12: false,
                })}`
              : ""}
          </p>
        </div>
        <div className="page__actions">
          <div className="page__badges">
            <StatusBadge tone={coreTone} pulse={health?.status === "ok"}>
              {coreLabel}
            </StatusBadge>
            <StatusBadge tone={helperTone} pulse={helperReachable === true}>
              {helperLabel}
            </StatusBadge>
          </div>
          <button
            type="button"
            className="button button--ghost"
            onClick={refresh}
            disabled={refreshing}
          >
            {refreshing ? "刷新中…" : "立即刷新"}
          </button>
        </div>
      </header>

      <HelperBanner health={health} info={info} />

      {healthQuery.isError && info ? (
        <div className="notice notice--warn" role="status">
          <span className="notice__code">health</span>
          <span>健康检查失败：{errorMessage(healthQuery.error)}，系统信息仍为上次结果。</span>
        </div>
      ) : null}

      {failed ? (
        <div className="panel panel--error">
          <h2>无法读取系统信息</h2>
          <p>{errorMessage(infoQuery.error)}</p>
          <p className="muted">
            常见原因：Core 尚未启动、Helper 未就绪、反向代理拦截了 <code>/api</code>。
          </p>
          <button type="button" className="button button--primary" onClick={refresh}>
            重试
          </button>
        </div>
      ) : null}

      {loading && !failed ? (
        <div className="metrics" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <div className="metric metric--skeleton" key={index}>
              <span className="skeleton skeleton--label" />
              <span className="skeleton skeleton--value" />
            </div>
          ))}
        </div>
      ) : null}

      {info ? (
        <>
          <div className="metrics">
            <Metric label="主机名" value={info.hostname} hint={info.os_name} />
            <Metric
              label="操作系统"
              value={info.os_name}
              hint={info.os_version !== "unknown" ? info.os_version : "版本未知"}
            />
            <Metric label="内核" value={info.kernel} hint={`${info.arch} 架构`} />
            <Metric label="CPU 核心" value={`${info.cpu_count} 核`} hint="逻辑核心数" />
            <Metric
              label="平均负载"
              value={formatLoad(info.load_average)}
              hint="1 分钟 / 5 分钟 / 15 分钟"
            />
            <Metric label="运行时间" value={formatUptime(info.uptime_secs)} hint="自内核启动起" />
            <Metric
              label="ovoNAS 版本"
              value={info.ovonas_version}
              hint={health ? `Core ${health.version}` : "Core 版本未知"}
            />
            <Metric
              label="Helper 特权"
              value={
                <StatusBadge tone={info.helper_privileged ? "ok" : "error"}>
                  {info.helper_privileged ? "已就绪" : "未就绪"}
                </StatusBadge>
              }
              hint={info.helper_privileged ? "以 root 运行" : "特权操作被禁用"}
            />
          </div>

          <section className="panel panel--memory">
            <div className="memory__head">
              <h2>内存</h2>
              <span className="memory__usage">
                {formatKib(memoryUsedKib)} / {formatKib(info.memory_total_kib)}
                <span className="muted"> · {memoryPercent.toFixed(0)}% 已用</span>
              </span>
            </div>
            <div
              className="memory__bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(memoryPercent)}
              aria-label="内存使用率"
            >
              <span
                className={memoryPercent >= 90 ? "memory__fill memory__fill--high" : "memory__fill"}
                style={{ width: `${memoryPercent}%` }}
              />
            </div>
            <p className="muted memory__hint">
              可用 {formatKib(info.memory_available_kib)} · 总计{" "}
              {formatKib(info.memory_total_kib)}
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
