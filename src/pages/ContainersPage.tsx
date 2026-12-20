import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  getContainerLogs,
  getRuntimeStatus,
  isEndpointMissing,
  listContainers,
  listImages,
  removeImage,
  runContainerAction,
} from "../api/client";
import {
  ENDPOINTS,
  type ContainerInfo,
  type RuntimeContainerAction,
  type RuntimeImageInfo,
} from "../api/endpoints";
import type { SessionUser } from "../api/types";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { StatusBadge } from "../components/StatusBadge";
import { formatBytes, formatDateTime } from "../lib/format";
import { containerLabel, containerTone } from "../lib/status";

const POLL_MS = 10_000;

interface ContainersPageProps {
  user: SessionUser;
}

const ACTION_META: Record<
  RuntimeContainerAction,
  { op: string; label: string; done: string; danger?: boolean }
> = {
  start: { op: "container.start", label: "启动", done: "容器已启动" },
  stop: { op: "container.stop", label: "停止", done: "容器已停止" },
  restart: { op: "container.restart", label: "重启", done: "容器已重启" },
  remove: { op: "container.remove", label: "删除", done: "容器已删除", danger: true },
};

function actionError(error: unknown): ActionNotice {
  if (error instanceof ApiError) {
    return {
      tone: "error",
      title: "操作失败",
      message: (
        <>
          {error.message} <span className="mono">({error.code})</span>
          {error.detail ? <span className="muted"> · {error.detail}</span> : null}
        </>
      ),
    };
  }
  return { tone: "error", title: "操作失败", message: "发生未知错误" };
}

function shortId(id: string): string {
  return id.length > 12 ? id.slice(0, 12) : id;
}

export function ContainersPage({ user }: ContainersPageProps) {
  const { requestReauth } = useReauth();
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logsTarget, setLogsTarget] = useState<ContainerInfo | null>(null);

  const canManage = user.role === "administrator" || user.role === "operator";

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
    refetchInterval: POLL_MS,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const imagesQuery = useQuery({
    queryKey: ["runtime", "images"],
    queryFn: ({ signal }) => listImages(signal),
    enabled: installed && running,
    refetchInterval: POLL_MS,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const logsQuery = useQuery({
    queryKey: ["runtime", "containers", logsTarget?.id, "logs"],
    queryFn: () => getContainerLogs(logsTarget?.id ?? ""),
    enabled: logsTarget !== null,
    retry: false,
  });

  const refresh = () => {
    void runtimeQuery.refetch();
    if (installed && running) {
      void containersQuery.refetch();
      void imagesQuery.refetch();
    }
  };

  const performImageRemove = async (image: RuntimeImageInfo) => {
    const tag = image.tags[0] ?? image.id.slice(0, 12);
    const authorized = await requestReauth({
      op: "image.remove",
      target: image.id,
      actionLabel: `删除镜像「${tag}」`,
      summary: (
        <>
          镜像 ID：<span className="mono">{image.id}</span>
          {image.tags.length > 0 ? (
            <>
              <br />
              标签：<span className="mono">{image.tags.join(", ")}</span>
            </>
          ) : null}
          <br />
          将删除该镜像及其所有标签；正在被容器使用的镜像会删除失败。
        </>
      ),
      digest: { action: "remove", image_id: image.id },
    });
    if (!authorized) return;
    const key = `${image.id}:remove-image`;
    setBusy(key);
    setNotice(null);
    try {
      const result = await removeImage(image.id);
      setNotice({
        tone: "ok",
        title: "镜像已删除",
        message: result.message ?? tag,
      });
      await imagesQuery.refetch();
    } catch (error) {
      setNotice(actionError(error));
    } finally {
      setBusy(null);
    }
  };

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
          {action === "remove" ? <><br />将删除该容器（命名卷与宿主机数据保留）。</> : null}
        </>
      ),
      digest: { action, container_id: container.id },
    });
    if (!authorized) return;
    const key = `${container.id}:${action}`;
    setBusy(key);
    setNotice(null);
    try {
      const result = await runContainerAction(container.id, action);
      setNotice({
        tone: "ok",
        title: meta.done,
        message: result.message ?? container.name,
      });
      if (action === "remove" && logsTarget?.id === container.id) setLogsTarget(null);
      await containersQuery.refetch();
      await runtimeQuery.refetch();
    } catch (error) {
      setNotice(actionError(error));
    } finally {
      setBusy(null);
    }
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
    : !installed
      ? "未安装"
      : running
        ? "用户态运行中"
        : "已安装 · 不可用";

  return (
    <div className="stack">
      <PageHeader
        eyebrow="扩展应用"
        title="容器管理"
        actions={
          <button
            type="button"
            className="button button--outline"
            onClick={refresh}
            disabled={runtimeQuery.isFetching}
          >
            <Icon name="refresh" size={16} />
            {runtimeQuery.isFetching ? "刷新中…" : "刷新"}
          </button>
        }
      />

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">Podman 用户态运行时</h2>
            <p className="card__hint">
              每个 ovoNAS 用户映射到自己的宿主机 Linux 账号，容器以该用户的 rootless Podman 运行。
            </p>
          </div>
          {runtime ? (
            <StatusBadge tone={runtimeTone} pulse={running}>
              {runtimeLabel}
            </StatusBadge>
          ) : null}
        </div>

        {runtimeQuery.isPending ? (
          <TableSkeleton rows={3} columns={4} label="正在读取运行时状态…" />
        ) : isEndpointMissing(runtimeQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.runtime}
            description="需要返回 Podman 用户态状态、当前映射用户与存储路径。"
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
                <span className="card__label">运行时 / 模式</span>
                <span>
                  {runtime.runtime ?? "—"}
                  {runtime.mode ? ` · ${runtime.mode}` : ""}
                </span>
              </div>
              <div className="detail-stat">
                <span className="card__label">映射用户</span>
                <span className="mono">
                  {runtime.user ?? "—"}
                  {runtime.uid ? ` (UID ${runtime.uid})` : ""}
                </span>
              </div>
              <div className="detail-stat">
                <span className="card__label">版本</span>
                <span className="mono">{runtime.version ?? "—"}</span>
              </div>
              <div className="detail-stat">
                <span className="card__label">Compose 支持</span>
                <span>
                  {runtime.compose
                    ? runtime.compose.installed
                      ? `已安装 ${runtime.compose.version ?? ""}`.trim()
                      : "未安装（podman-compose）"
                    : "—"}
                </span>
              </div>
              <div className="detail-stat detail-stat--wide">
                <span className="card__label">用户态存储</span>
                <span className="mono cell-wrap">{runtime.storage_path ?? "—"}</span>
              </div>
              <div className="detail-stat">
                <span className="card__label">守护进程 Socket</span>
                <span>无（rootless 无守护进程）</span>
              </div>
            </div>

            {runtime.message ? <p className="muted">{runtime.message}</p> : null}
            {!installed ? (
              <div className="alert alert--warn" role="status">
                <strong>需要安装 Podman</strong>
                <p>
                  Debian / Ubuntu 可执行 <code>sudo apt install podman uidmap crun podman-compose</code>；
                  ovoNAS 不会自动修改宿主机软件包。
                </p>
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {installed ? (
        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">当前用户的容器</h2>
              <p className="card__hint">
                只操作当前用户态命名空间。外部手动创建的容器会展示，但只有带{" "}
                <code>ovonas.managed=true</code> 标签的容器允许启动、停止、重启与删除。
              </p>
            </div>
            {containersQuery.data ? <span className="tag">{containersQuery.data.length} 个</span> : null}
          </div>

          {!canManage ? (
            <p className="muted">当前账号只读：启动、停止、重启、删除与查看日志需要管理员或操作员权限。</p>
          ) : null}

          {!running ? (
            <EmptyPanel
              icon="containers"
              title="用户态 Podman 当前不可用"
              description={runtime?.message ?? "请先处理运行时提示后再查看容器。"}
            />
          ) : containersQuery.isPending ? (
            <TableSkeleton rows={4} columns={5} label="正在读取容器…" />
          ) : isEndpointMissing(containersQuery.error) ? (
            <PendingPanel
              method="GET"
              path={ENDPOINTS.runtimeContainers}
              description="需要返回当前用户态容器 id、名称、镜像、状态、端口、托管标记与所属应用。"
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
              icon="containers"
              title="当前用户还没有容器"
              description="用户态 Podman 已就绪。带 ovonas.managed=true 标签的容器会显示管理按钮。"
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
                    <th>容器</th>
                    <th>镜像</th>
                    <th>状态</th>
                    <th>端口</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {(containersQuery.data ?? []).map((container) => {
                    const isRunning = container.state.toLowerCase() === "running";
                    const actionBusy = busy?.startsWith(`${container.id}:`) ?? false;
                    return (
                      <tr key={container.id}>
                        <td>
                          <div className="cell-main">
                            {container.name || "—"}
                            {container.managed ? (
                              <span className="tag tag--ok container-tag">托管</span>
                            ) : (
                              <span className="tag container-tag">外部</span>
                            )}
                          </div>
                          <div className="cell-sub mono" title={container.id}>
                            {shortId(container.id)}
                            {container.app_id ? ` · 应用 ${container.app_id}` : ""}
                          </div>
                        </td>
                        <td className="mono cell-wrap">{container.image || "—"}</td>
                        <td>
                          <StatusBadge tone={containerTone(container.state)}>
                            {containerLabel(container.state)}
                          </StatusBadge>
                          {container.status ? (
                            <div className="cell-sub">{container.status}</div>
                          ) : null}
                        </td>
                        <td className="mono cell-wrap">
                          {container.ports && container.ports.length > 0
                            ? container.ports.join(", ")
                            : "—"}
                        </td>
                        <td>
                          <div className="container-actions">
                            {canManage ? (
                              <button
                                type="button"
                                className="button button--outline button--sm"
                                disabled={actionBusy}
                                onClick={() => setLogsTarget(container)}
                              >
                                日志
                              </button>
                            ) : null}
                            {canManage && container.managed ? (
                              <>
                                {isRunning ? (
                                  <>
                                    <button
                                      type="button"
                                      className="button button--outline button--sm"
                                      disabled={actionBusy}
                                      onClick={() => void performAction(container, "stop")}
                                    >
                                      停止
                                    </button>
                                    <button
                                      type="button"
                                      className="button button--outline button--sm"
                                      disabled={actionBusy}
                                      onClick={() => void performAction(container, "restart")}
                                    >
                                      重启
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      className="button button--outline button--sm"
                                      disabled={actionBusy}
                                      onClick={() => void performAction(container, "start")}
                                    >
                                      启动
                                    </button>
                                    <button
                                      type="button"
                                      className="button button--danger button--sm"
                                      disabled={actionBusy}
                                      onClick={() => void performAction(container, "remove")}
                                    >
                                      删除
                                    </button>
                                  </>
                                )}
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {containersQuery.data && containersQuery.data.some((item) => !item.managed) ? (
            <p className="muted">
              标为「外部」的容器不是 ovoNAS 创建的，仅展示与查看；需要管理请先停止并用 Podman
              重新创建为托管容器。
            </p>
          ) : null}
        </section>
      ) : null}

      {installed && running ? (
        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">镜像</h2>
              <p className="card__hint">
                当前用户态存储中的本地镜像。删除镜像不会删除任何容器或命名卷。
              </p>
            </div>
            {imagesQuery.data ? <span className="tag">{imagesQuery.data.length} 个</span> : null}
          </div>
          {imagesQuery.isPending ? (
            <TableSkeleton rows={3} columns={5} label="正在读取镜像…" />
          ) : isEndpointMissing(imagesQuery.error) ? (
            <PendingPanel
              method="GET"
              path={ENDPOINTS.runtimeImages}
              description="需要返回当前用户态镜像 id、标签、大小与创建时间。"
              onRetry={() => void imagesQuery.refetch()}
            />
          ) : imagesQuery.isError ? (
            <ErrorPanel
              error={imagesQuery.error}
              title="无法读取镜像"
              onRetry={() => void imagesQuery.refetch()}
            />
          ) : (imagesQuery.data?.length ?? 0) === 0 ? (
            <EmptyPanel
              icon="containers"
              title="当前用户还没有镜像"
              description="在用户态 Podman 中导入或拉取镜像后会显示在这里。"
            />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>镜像 / 标签</th>
                    <th>镜像 ID</th>
                    <th>大小</th>
                    <th>创建时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {(imagesQuery.data ?? []).map((image) => (
                    <tr key={image.id}>
                      <td className="mono cell-wrap">
                        {image.tags.length > 0 ? image.tags.join(", ") : "<无标签>"}
                      </td>
                      <td className="mono">{shortId(image.id)}</td>
                      <td>{formatBytes(image.size_bytes)}</td>
                      <td>{formatDateTime(image.created_at)}</td>
                      <td>
                        {canManage ? (
                          <button
                            type="button"
                            className="button button--danger button--sm"
                            disabled={busy === `${image.id}:remove-image`}
                            onClick={() => void performImageRemove(image)}
                          >
                            删除
                          </button>
                        ) : (
                          <span className="muted">只读</span>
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

      <Modal
        open={logsTarget !== null}
        onClose={() => setLogsTarget(null)}
        variant="drawer"
        size="lg"
        title={`容器日志${logsTarget?.name ? ` · ${logsTarget.name}` : ""}`}
        subtitle={logsTarget ? `最近 200 行 · ${shortId(logsTarget.id)}` : ""}
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => void logsQuery.refetch()}
              disabled={logsQuery.isFetching}
            >
              {logsQuery.isFetching ? "刷新中…" : "刷新日志"}
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => setLogsTarget(null)}
            >
              关闭
            </button>
          </>
        }
      >
        {logsQuery.isPending ? (
          <TableSkeleton rows={4} columns={1} label="正在读取容器日志…" />
        ) : logsQuery.isError ? (
          <ErrorPanel
            error={logsQuery.error}
            title="无法读取容器日志"
            onRetry={() => void logsQuery.refetch()}
          />
        ) : (
          <>
            {logsQuery.data.truncated ? (
              <p className="muted">日志过长已截断，仅显示尾部内容。</p>
            ) : null}
            <pre className="container-logs">
              {logsQuery.data.logs.trim() || "（暂无日志输出）"}
            </pre>
          </>
        )}
      </Modal>

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
