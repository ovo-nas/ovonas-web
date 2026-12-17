import { useQuery } from "@tanstack/react-query";

import {
  getDependencies,
  getHealth,
  getSystemInfo,
  isEndpointMissing,
} from "../../api/client";
import { ENDPOINTS } from "../../api/endpoints";
import { Icon } from "../../components/Icon";
import {
  EmptyPanel,
  ErrorPanel,
  LoadingPanel,
  PendingPanel,
  TableSkeleton,
} from "../../components/PageState";
import { useReauth, ticketRemainingLabel } from "../../components/ReauthProvider";
import { StatusBadge } from "../../components/StatusBadge";
import {
  formatDateTime,
  formatKib,
  formatPercent,
  formatUptime,
} from "../../lib/format";

const DEPENDENCY_CLASS_LABELS: Record<string, string> = {
  required: "必需",
  optional: "可选",
  recommended: "推荐",
  conflict: "冲突",
};

function dependencyClassLabel(value: string): string {
  return DEPENDENCY_CLASS_LABELS[value] ?? value;
}

export function SettingsAbout() {
  const { ticket, clearTicket } = useReauth();

  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: 10_000,
  });
  const infoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: ({ signal }) => getSystemInfo(signal),
    refetchInterval: 10_000,
  });
  const dependenciesQuery = useQuery({
    queryKey: ["dependencies"],
    queryFn: ({ signal }) => getDependencies(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const info = infoQuery.data;
  const health = healthQuery.data;
  const helperReachable = health?.helper?.reachable ?? info?.helper_privileged;
  const memoryUsed = info
    ? Math.max(0, info.memory_total_kib - info.memory_available_kib)
    : 0;
  const memoryPercent = info
    ? formatPercent(memoryUsed, info.memory_total_kib)
    : 0;

  const refreshAll = () => {
    void healthQuery.refetch();
    void infoQuery.refetch();
    void dependenciesQuery.refetch();
  };

  return (
    <div className="stack">
      <div className="file-toolbar">
        <span className="file-toolbar__count">
          {info ? `ovoNAS ${info.ovonas_version} · ${info.hostname}` : "系统信息"}
        </span>
        <div className="toolbar">
          <button
            type="button"
            className="button button--outline"
            onClick={refreshAll}
          >
            <Icon name="refresh" size={16} /> 刷新
          </button>
        </div>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card__head">
            <h2 className="card__title">系统信息</h2>
            {info ? <span className="tag">ovoNAS {info.ovonas_version}</span> : null}
          </div>
          {infoQuery.isPending ? (
            <TableSkeleton rows={5} columns={2} label="正在读取系统信息…" />
          ) : infoQuery.isError ? (
            <ErrorPanel
              error={infoQuery.error}
              title="无法读取系统信息"
              hint="Core 存活但 Helper 不可用时，部分字段可能缺失。"
              onRetry={() => void infoQuery.refetch()}
            />
          ) : info ? (
            <>
              <dl className="kv">
                <div>
                  <dt>主机名</dt>
                  <dd>{info.hostname}</dd>
                </div>
                <div>
                  <dt>操作系统</dt>
                  <dd>
                    {info.os_name}
                    {info.os_version !== "unknown" ? ` ${info.os_version}` : ""}
                  </dd>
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
                  <dt>CPU</dt>
                  <dd>{info.cpu_count} 核</dd>
                </div>
                <div>
                  <dt>运行时间</dt>
                  <dd>{formatUptime(info.uptime_secs)}</dd>
                </div>
              </dl>
              <div className="divider" />
              <div className="card__head">
                <span className="card__label">内存</span>
                <span className="muted">
                  {formatKib(memoryUsed)} / {formatKib(info.memory_total_kib)}（
                  {memoryPercent.toFixed(0)}%）
                </span>
              </div>
              <div className="meter" aria-hidden="true">
                <span
                  className={
                    memoryPercent >= 90 ? "meter__fill meter__fill--high" : "meter__fill"
                  }
                  style={{ width: `${memoryPercent}%` }}
                />
              </div>
            </>
          ) : null}
        </section>

        <section className="card">
          <div className="card__head">
            <h2 className="card__title">服务状态</h2>
            {health ? (
              <StatusBadge
                tone={health.status === "ok" ? "ok" : "warn"}
                pulse={health.status === "ok"}
              >
                {health.status === "ok" ? "Core 正常" : "Core 降级"}
              </StatusBadge>
            ) : null}
          </div>

          {healthQuery.isPending ? (
            <LoadingPanel label="正在探测 Core 与 Helper…" />
          ) : healthQuery.isError ? (
            <ErrorPanel
              error={healthQuery.error}
              title="健康检查失败"
              onRetry={() => void healthQuery.refetch()}
            />
          ) : health ? (
            <dl className="kv">
              <div>
                <dt>Core</dt>
                <dd>
                  <StatusBadge tone={health.status === "ok" ? "ok" : "warn"}>
                    {health.status === "ok" ? "正常" : "降级"}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Core 版本</dt>
                <dd className="mono">{health.version}</dd>
              </div>
              <div>
                <dt>运行时间</dt>
                <dd>{formatUptime(health.uptime_secs ?? 0)}</dd>
              </div>
              <div>
                <dt>Helper</dt>
                <dd>
                  <StatusBadge
                    tone={
                      helperReachable === undefined
                        ? "neutral"
                        : helperReachable
                          ? "ok"
                          : "error"
                    }
                  >
                    {helperReachable === undefined
                      ? "未知"
                      : helperReachable
                        ? "可达"
                        : "不可达"}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Helper 特权</dt>
                <dd>
                  {info?.helper_privileged
                    ? "root"
                    : info
                      ? "非 root（开发模式）"
                      : "—"}
                </dd>
              </div>
            </dl>
          ) : null}

          {health?.helper?.message ? (
            <p className="mono muted">{health.helper.message}</p>
          ) : null}
        </section>
      </div>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">依赖检查</h2>
          </div>
          <div className="button-row">
            {dependenciesQuery.data?.checked_at ? (
              <span className="muted">
                检查于 {formatDateTime(dependenciesQuery.data.checked_at)}
              </span>
            ) : null}
            <button
              type="button"
              className="icon-button icon-button--sm"
              onClick={() => void dependenciesQuery.refetch()}
              title="重新检查"
            >
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>

        {dependenciesQuery.isPending ? (
          <TableSkeleton rows={4} columns={4} label="正在检查依赖…" />
        ) : isEndpointMissing(dependenciesQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.dependencies}
            description="依赖检查接口尚未提供。"
            onRetry={() => void dependenciesQuery.refetch()}
          />
        ) : dependenciesQuery.isError ? (
          <ErrorPanel
            error={dependenciesQuery.error}
            title="依赖检查失败"
            onRetry={() => void dependenciesQuery.refetch()}
          />
        ) : (dependenciesQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyPanel
            icon="layers"
            title="没有依赖检查结果"
            action={
              <button
                type="button"
                className="button button--outline"
                onClick={() => void dependenciesQuery.refetch()}
              >
                重新检查
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>能力</th>
                  <th>状态</th>
                  <th>版本</th>
                  <th>路径</th>
                </tr>
              </thead>
              <tbody>
                {(dependenciesQuery.data?.items ?? []).map((item) => (
                  <tr key={`${item.capability}:${item.program}`}>
                    <td>
                      <div className="cell-main">{item.program}</div>
                      <div className="cell-sub mono">{item.capability}</div>
                    </td>
                    <td>
                      <StatusBadge tone={item.present ? "ok" : "error"}>
                        {item.present ? "可用" : "缺失"}
                      </StatusBadge>
                      <div className="cell-sub">{dependencyClassLabel(item.class)}</div>
                      {item.note ? <div className="cell-sub">{item.note}</div> : null}
                    </td>
                    <td className="mono">{item.version ?? "—"}</td>
                    <td className="mono cell-wrap">{item.path ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {dependenciesQuery.data?.install_command ? (
          <p className="card__hint">
            安装缺失依赖：<code>{dependenciesQuery.data.install_command}</code>
          </p>
        ) : null}
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">临时授权</h2>
          </div>
          <Icon name="key" size={18} />
        </div>
        {ticket ? (
          <dl className="kv">
            <div>
              <dt>操作</dt>
              <dd className="mono">{ticket.op}</dd>
            </div>
            <div>
              <dt>目标</dt>
              <dd className="mono cell-wrap">{ticket.target}</dd>
            </div>
            <div>
              <dt>有效期</dt>
              <dd>{ticketRemainingLabel(ticket)}</dd>
            </div>
            <div>
              <dt>操作</dt>
              <dd>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={clearTicket}
                >
                  立即清除
                </button>
              </dd>
            </div>
          </dl>
        ) : (
          <p className="muted">当前没有有效的临时授权。</p>
        )}
      </section>
    </div>
  );
}
