import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  getContainerLogs,
  getRuntimePreferences,
  getRuntimeStatus,
  listContainers,
  runContainerAction,
} from "../../api/client";
import type { ContainerInfo, RuntimeContainerAction } from "../../api/endpoints";
import type { SessionUser } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { Notice, type ActionNotice } from "../../components/Notice";
import { EmptyPanel, ErrorPanel, PendingPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { StatusBadge } from "../../components/StatusBadge";
import { formatBytes, formatDateTime } from "../../lib/format";
import { containerLabel, containerTone } from "../../lib/status";
import { CreateContainerModal } from "./CreateContainerModal";
import { noticeError, shortId } from "./utils";

const ACTION_META: Record<
  RuntimeContainerAction,
  { op: string; label: string; done: string }
> = {
  start: { op: "container.start", label: "启动", done: "容器已启动" },
  stop: { op: "container.stop", label: "停止", done: "容器已停止" },
  restart: { op: "container.restart", label: "重启", done: "容器已重启" },
  remove: { op: "container.remove", label: "删除", done: "容器已删除" },
};

interface Props {
  user: SessionUser;
}

export function ContainersTab({ user }: Props) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logsTarget, setLogsTarget] = useState<ContainerInfo | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const canManage = user.role === "administrator" || user.role === "operator";

  const runtimeQuery = useQuery({
    queryKey: ["runtime"],
    queryFn: ({ signal }) => getRuntimeStatus(signal),
    refetchInterval: 10_000,
  });
  const prefsQuery = useQuery({
    queryKey: ["runtime", "preferences"],
    queryFn: ({ signal }) => getRuntimePreferences(signal),
    refetchInterval: 15_000,
  });
  const containersQuery = useQuery({
    queryKey: ["runtime", "containers"],
    queryFn: ({ signal }) => listContainers(signal),
    refetchInterval: 3000,
  });
  const logsQuery = useQuery({
    queryKey: ["runtime", "containers", logsTarget?.id, "logs"],
    queryFn: () => getContainerLogs(logsTarget?.id ?? ""),
    enabled: logsTarget !== null,
    retry: false,
  });

  const runtime = runtimeQuery.data;
  const serviceEnabled = prefsQuery.data?.service_enabled ?? true;
  const containers = containersQuery.data ?? [];
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return containers;
    return containers.filter((item) =>
      [item.name, item.image, item.project ?? "", item.service ?? "", ...(item.ports ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(keyword),
    );
  }, [containers, search]);

  const performAction = async (container: ContainerInfo, action: RuntimeContainerAction) => {
    const meta = ACTION_META[action];
    const authorized = await requestReauth({
      op: meta.op,
      target: container.id,
      actionLabel: `${meta.label}容器「${container.name || shortId(container.id)}」`,
      summary: (
        <>
          容器：<span className="mono">{container.name || "—"}</span>
          <br />
          镜像：<span className="mono">{container.image || "—"}</span>
          {action === "remove" ? <><br />将删除该容器（命名卷与容器数据保留）。</> : null}
        </>
      ),
      digest: { action, container_id: container.id },
    });
    if (!authorized) return;
    setBusy(`${container.id}:${action}`);
    try {
      const result = await runContainerAction(container.id, action);
      setNotice({ tone: "ok", title: meta.done, message: result.message ?? container.name });
      if (action === "remove" && logsTarget?.id === container.id) setLogsTarget(null);
      await client.invalidateQueries({ queryKey: ["runtime", "containers"] });
    } catch (error) {
      setNotice(noticeError(`${meta.label}失败`, error));
    } finally {
      setBusy(null);
    }
  };

  if (runtimeQuery.isPending) {
    return <TableSkeleton rows={5} columns={4} label="正在读取容器…" />;
  }
  if (!runtime) {
    return (
      <PendingPanel
        method="GET"
        path="/runtime"
        description="需要读取当前用户的用户态 Podman 容器状态。"
        onRetry={() => void runtimeQuery.refetch()}
      />
    );
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card__head card__head--wrap">
          <div>
            <h2 className="card__title">容器</h2>
            <p className="card__hint">
              当前用户态命名空间：{runtime.user ?? "—"} · {containers.length} 个容器
              {!serviceEnabled ? " · 服务已停用（启停/创建被禁用）" : ""}
            </p>
          </div>
          <div className="toolbar">
            <div className="search-field">
              <Icon name="search" size={16} />
              <input
                className="input"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索容器名、镜像或项目"
                aria-label="搜索容器"
              />
            </div>
            <button
              type="button"
              className="icon-button"
              title="刷新"
              onClick={() => void containersQuery.refetch()}
              disabled={containersQuery.isFetching}
            >
              <Icon name="refresh" size={16} />
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => setCreateOpen(true)}
              disabled={!canManage || !runtime.running || !serviceEnabled}
            >
              <Icon name="plus" size={15} /> 添加容器
            </button>
          </div>
        </div>

        {containersQuery.isPending ? (
          <TableSkeleton rows={4} columns={4} label="正在读取容器…" />
        ) : containersQuery.isError ? (
          <ErrorPanel
            error={containersQuery.error}
            title="无法读取容器列表"
            onRetry={() => void containersQuery.refetch()}
          />
        ) : containers.length === 0 ? (
          <EmptyPanel
            icon="containers"
            title="还没有容器"
            description="点击「添加容器」选择镜像创建，或运行 Compose 项目。"
          />
        ) : filtered.length === 0 ? (
          <EmptyPanel icon="search" title="没有匹配的容器" description={`没有包含「${search}」的容器。`} />
        ) : (
          <div className="container-card-list">
            {filtered.map((container) => {
              const running = container.state === "running";
              const busyRow = busy?.startsWith(`${container.id}:`) ?? false;
              const stats = container.stats;
              const disabledStart = !serviceEnabled;
              return (
                <article className="container-card" key={container.id}>
                  <div className={`container-card__avatar ${running ? "container-card__avatar--running" : ""}`}>
                    <Icon name="containers" size={22} />
                    <span className={`state-dot ${running ? "state-dot--ok" : "state-dot--muted"}`} />
                  </div>
                  <div className="container-card__body">
                    <div className="container-card__title-row">
                      <strong>{container.name || shortId(container.id)}</strong>
                      <StatusBadge tone={containerTone(container.state)}>
                        {containerLabel(container.state)}
                      </StatusBadge>
                      {container.managed ? <span className="tag tag--ok">托管</span> : <span className="tag">外部</span>}
                      {container.autostart ? <span className="tag">自动启动</span> : null}
                    </div>
                    <div className="container-card__meta">
                      <span className="mono">{container.image || "—"}</span>
                      {container.project ? <span>项目: {container.project}{container.service ? ` / ${container.service}` : ""}</span> : <span>独立容器</span>}
                      {container.ports && container.ports.length > 0 ? <span className="mono">{container.ports.join(", ")}</span> : null}
                      {container.created_at ? <span>{formatDateTime(container.created_at)}</span> : null}
                    </div>
                    <div className="container-card__stats">
                      <span>内存: {stats ? formatBytes(stats.memory_bytes) : "—"}</span>
                      <span>CPU: {stats ? `${stats.cpu_percent.toFixed(2)}%` : "—"}</span>
                      <span>↑ {stats ? `${(stats.net_tx_bytes / 1024).toFixed(1)} KiB` : "—"}</span>
                      <span>↓ {stats ? `${(stats.net_rx_bytes / 1024).toFixed(1)} KiB` : "—"}</span>
                    </div>
                  </div>
                  <div className="container-card__actions">
                    {canManage ? (
                      <>
                        <button type="button" className="button button--outline button--sm" onClick={() => setLogsTarget(container)}>
                          日志
                        </button>
                        {running ? (
                          <>
                            <button type="button" className="button button--outline button--sm" disabled={busyRow} onClick={() => void performAction(container, "stop")}>
                              停止
                            </button>
                            <button type="button" className="button button--outline button--sm" disabled={busyRow || disabledStart} onClick={() => void performAction(container, "restart")}>
                              重启
                            </button>
                          </>
                        ) : (
                          <button type="button" className="button button--outline button--sm" disabled={busyRow || disabledStart} onClick={() => void performAction(container, "start")}>
                            启动
                          </button>
                        )}
                        <button type="button" className="button button--danger button--sm" disabled={busyRow} onClick={() => void performAction(container, "remove")}>
                          删除
                        </button>
                      </>
                    ) : (
                      <span className="muted">只读</span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <CreateContainerModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSuccess={(message) => setNotice({ tone: "ok", title: "容器已创建", message })}
      />
      <Modal
        open={logsTarget !== null}
        onClose={() => setLogsTarget(null)}
        variant="drawer"
        size="lg"
        title={`容器日志${logsTarget?.name ? ` · ${logsTarget.name}` : ""}`}
        subtitle={logsTarget ? `最近 200 行 · ${shortId(logsTarget.id)}` : ""}
        footer={
          <>
            <button type="button" className="button button--outline" onClick={() => void logsQuery.refetch()} disabled={logsQuery.isFetching}>
              {logsQuery.isFetching ? "刷新中…" : "刷新日志"}
            </button>
            <button type="button" className="button button--solid" onClick={() => setLogsTarget(null)}>
              关闭
            </button>
          </>
        }
      >
        {logsQuery.isPending ? (
          <TableSkeleton rows={4} columns={1} label="正在读取容器日志…" />
        ) : logsQuery.isError ? (
          <ErrorPanel error={logsQuery.error} title="无法读取容器日志" onRetry={() => void logsQuery.refetch()} />
        ) : (
          <>
            {logsQuery.data.truncated ? <p className="muted">日志过长已截断，仅显示尾部内容。</p> : null}
            <pre className="container-logs">{logsQuery.data.logs.trim() || "（暂无日志输出）"}</pre>
          </>
        )}
      </Modal>
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
