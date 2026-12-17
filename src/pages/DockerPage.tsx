import { useQuery } from "@tanstack/react-query";

import {
  getRuntimeStatus,
  isEndpointMissing,
  listContainers,
} from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { StatusBadge } from "../components/StatusBadge";
import { containerLabel, containerTone } from "../lib/status";
import { storeHash } from "../routes";

const POLL_MS = 10_000;

export function DockerPage() {
  const runtimeQuery = useQuery({
    queryKey: ["runtime"],
    queryFn: ({ signal }) => getRuntimeStatus(signal),
    refetchInterval: POLL_MS,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const runtime = runtimeQuery.data;
  const installed = runtime?.installed ?? Boolean(runtime?.runtime);
  const running = runtime?.running ?? false;
  const containersQuery = useQuery({
    queryKey: ["runtime", "containers"],
    queryFn: ({ signal }) => listContainers(signal),
    enabled: installed && running,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const refresh = () => {
    void runtimeQuery.refetch();
    if (installed && running) void containersQuery.refetch();
  };

  const runtimeTone = !runtime
    ? "neutral"
    : running
      ? "ok"
      : installed
        ? "warn"
        : "error";
  const runtimeLabel = !runtime
    ? "运行时未知"
    : running
      ? "运行中"
      : installed
        ? "已安装 · 未运行"
        : "未安装";

  return (
    <div className="stack">
      <PageHeader
        eyebrow="扩展应用"
        title="Docker 运行时"
        actions={
          <button type="button" className="button button--outline" onClick={refresh} disabled={runtimeQuery.isFetching}>
            <Icon name="refresh" size={16} />
            {runtimeQuery.isFetching ? "刷新中…" : "刷新"}
          </button>
        }
      />

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">运行时状态</h2>
          </div>
          {runtime ? <StatusBadge tone={runtimeTone} pulse={running}>{runtimeLabel}</StatusBadge> : null}
        </div>

        {runtimeQuery.isPending ? (
          <TableSkeleton rows={3} columns={4} label="正在读取运行时状态…" />
        ) : isEndpointMissing(runtimeQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.runtime}
            description="需要返回 installed / running / version，以及 Compose Plugin 的独立状态。"
            onRetry={() => void runtimeQuery.refetch()}
          />
        ) : runtimeQuery.isError ? (
          <ErrorPanel
            error={runtimeQuery.error}
            title="无法读取运行时状态"
            hint="状态读取失败不影响存储与文件功能。"
            onRetry={() => void runtimeQuery.refetch()}
          />
        ) : runtime ? (
          <>
            <div className="detail-grid">
              <div className="detail-stat">
                <span className="card__label">运行时</span>
                <span>{runtime.runtime ?? "—"}</span>
              </div>
              <div className="detail-stat">
                <span className="card__label">版本</span>
                <span className="mono">{runtime.version ?? "—"}</span>
              </div>
              <div className="detail-stat">
                <span className="card__label">Compose Plugin</span>
                <span>
                  {runtime.compose
                    ? runtime.compose.installed
                      ? `已安装 ${runtime.compose.version ?? ""}`.trim()
                      : "未安装"
                    : "—"}
                </span>
              </div>
              <div className="detail-stat">
                <span className="card__label">Socket</span>
                <span className="mono cell-wrap">{runtime.socket_path ?? "—"}</span>
              </div>
            </div>

            {runtime.message ? <p className="muted">{runtime.message}</p> : null}
          </>
        ) : null}
      </section>

      {installed ? (
        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">容器与应用</h2>
              <p className="card__hint">只展示 ovoNAS 管理的应用容器；外部 Compose 项目不接管。</p>
            </div>
            {containersQuery.data ? <span className="tag">{containersQuery.data.length} 个</span> : null}
          </div>

          {!running ? (
            <EmptyPanel
              icon="docker"
              title="Docker 已安装但未运行"
              description="启动 Docker 服务后再查看容器；ovoNAS 不会擅自重启已有容器。"
            />
          ) : containersQuery.isPending ? (
            <TableSkeleton rows={4} columns={5} label="正在读取容器…" />
          ) : isEndpointMissing(containersQuery.error) ? (
            <PendingPanel
              method="GET"
              path={ENDPOINTS.runtimeContainers}
              description="需要返回容器 id、名称、镜像、状态、端口与所属应用。"
              onRetry={() => void containersQuery.refetch()}
            />
          ) : containersQuery.isError ? (
            <ErrorPanel
              error={containersQuery.error}
              title="无法读取容器"
              onRetry={() => void containersQuery.refetch()}
            />
          ) : (containersQuery.data?.length ?? 0) === 0 ? (
            <EmptyPanel
              icon="docker"
              title="没有 ovoNAS 管理的容器"
              description="从应用商店安装应用后，容器会登记在这里；手动 docker run 的容器不会被接管。"
              action={
                <a className="button button--outline" href="#/store">
                  打开应用商店
                </a>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>镜像</th>
                    <th>状态</th>
                    <th>端口</th>
                    <th>应用</th>
                  </tr>
                </thead>
                <tbody>
                  {(containersQuery.data ?? []).map((container) => (
                    <tr key={container.id}>
                      <td>
                        <div className="cell-main">{container.name}</div>
                        <div className="cell-sub mono">{container.id.slice(0, 12)}</div>
                      </td>
                      <td className="mono cell-wrap">{container.image}</td>
                      <td>
                        <StatusBadge tone={containerTone(container.state)}>
                          {containerLabel(container.state)}
                        </StatusBadge>
                        {container.status ? <div className="cell-sub">{container.status}</div> : null}
                      </td>
                      <td className="mono cell-wrap">
                        {container.ports && container.ports.length > 0 ? container.ports.join(", ") : "—"}
                      </td>
                      <td>
                        {container.app_id ? (
                          <a className="cell-link" href={storeHash(container.app_id)}>
                            {container.app_id}
                          </a>
                        ) : (
                          <span className="muted">未登记</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}


    </div>
  );
}
