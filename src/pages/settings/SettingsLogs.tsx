import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { isEndpointMissing, listAuditEvents } from "../../api/client";
import { ENDPOINTS } from "../../api/endpoints";
import { Icon } from "../../components/Icon";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../../components/PageState";
import { Select } from "../../components/Select";
import { StatusBadge } from "../../components/StatusBadge";
import {
  auditOutcomeLabel,
  formatDateTime,
  formatTime,
} from "../../lib/format";
import { auditTone } from "../../lib/status";

const LIMITS = [50, 100, 200, 500] as const;

export function SettingsLogs() {
  const [auditLimit, setAuditLimit] = useState<number>(100);

  const auditQuery = useQuery({
    queryKey: ["audit", auditLimit],
    queryFn: ({ signal }) => listAuditEvents(auditLimit, signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const events = auditQuery.data ?? [];

  return (
    <div className="stack">
      <div className="file-toolbar">
        <span className="file-toolbar__count">
          最近 {events.length} 条记录
        </span>
        <div className="toolbar">
          <Select
            className="select--toolbar"
            compact
            value={String(auditLimit)}
            options={LIMITS.map((limit) => ({
              value: String(limit),
              label: `最近 ${limit} 条`,
            }))}
            onChange={(next) => setAuditLimit(Number(next))}
            ariaLabel="审计条数"
          />
          <button
            type="button"
            className="button button--outline"
            onClick={() => void auditQuery.refetch()}
            disabled={auditQuery.isFetching}
          >
            <Icon name="refresh" size={16} />
            {auditQuery.isFetching ? "刷新中…" : "刷新"}
          </button>
        </div>
      </div>

      <section className="card">
        {auditQuery.isPending ? (
          <TableSkeleton rows={6} columns={6} label="正在读取审计日志…" />
        ) : isEndpointMissing(auditQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.auditEvents(auditLimit)}
            description="审计日志接口尚未提供。"
            onRetry={() => void auditQuery.refetch()}
          />
        ) : auditQuery.isError ? (
          <ErrorPanel
            error={auditQuery.error}
            title="无法读取审计日志"
            hint="审计读取需要 AuditView 权限（管理员 / 运维）。"
            onRetry={() => void auditQuery.refetch()}
          />
        ) : events.length === 0 ? (
          <EmptyPanel
            icon="layers"
            title="暂无审计事件"
            action={
              <button
                type="button"
                className="button button--outline"
                onClick={() => void auditQuery.refetch()}
              >
                刷新
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作者</th>
                  <th>动作</th>
                  <th>目标</th>
                  <th>结果</th>
                  <th>来源</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td className="nowrap">
                      <span className="mono">{formatTime(event.at)}</span>
                      <div className="cell-sub">
                        {formatDateTime(event.at).split(" ")[0]}
                      </div>
                    </td>
                    <td>
                      <div className="cell-main">{event.actor.name}</div>
                      <div className="cell-sub">
                        {event.actor.kind}
                        {event.actor.uid !== null && event.actor.uid !== undefined
                          ? ` · uid ${event.actor.uid}`
                          : ""}
                      </div>
                    </td>
                    <td>
                      <span className="mono">{event.action}</span>
                      {event.detail !== undefined && event.detail !== null ? (
                        <details className="detail-toggle">
                          <summary>详情</summary>
                          <pre className="code-block code-block--compact">
                            {JSON.stringify(event.detail, null, 2)}
                          </pre>
                        </details>
                      ) : null}
                    </td>
                    <td className="mono cell-wrap">{event.target ?? "—"}</td>
                    <td>
                      <StatusBadge tone={auditTone(event.outcome)}>
                        {auditOutcomeLabel(event.outcome)}
                      </StatusBadge>
                    </td>
                    <td>
                      <span className="mono">{event.source}</span>
                      {event.request_id ? (
                        <div className="cell-sub mono">{event.request_id}</div>
                      ) : null}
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
