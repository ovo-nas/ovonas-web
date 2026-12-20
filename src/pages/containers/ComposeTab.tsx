import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { composeAction, listComposeProjects } from "../../api/client";
import type { ComposeAction, ComposeProject } from "../../api/endpoints";
import type { SessionUser } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { Notice, type ActionNotice } from "../../components/Notice";
import { EmptyPanel, ErrorPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { StatusBadge } from "../../components/StatusBadge";
import { formatDateTime } from "../../lib/format";
import { noticeError } from "./utils";

const DEFAULT_COMPOSE = `services:
  app:
    image: nginx:latest
    ports:
      - "8080:80"
    restart: unless-stopped
`;

const STEPS: Record<ComposeAction, string> = {
  up: "启动",
  start: "启动",
  stop: "停止",
  restart: "重启",
  down: "停止并移除容器",
  remove: "删除项目",
};

interface Props {
  user: SessionUser;
}

export function ComposeTab({ user }: Props) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [composeText, setComposeText] = useState(DEFAULT_COMPOSE);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const canManage = user.role === "administrator" || user.role === "operator";

  const projectsQuery = useQuery({
    queryKey: ["runtime", "compose"],
    queryFn: ({ signal }) => listComposeProjects(signal),
    refetchInterval: 10_000,
  });

  const projects = projectsQuery.data ?? [];
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return keyword ? projects.filter((item) => item.name.toLowerCase().includes(keyword)) : projects;
  }, [projects, search]);

  const runAction = async (project: ComposeProject, action: ComposeAction, compose?: string, onDone?: () => void) => {
    const authorized = await requestReauth({
      op: "compose.manage",
      target: project.name,
      actionLabel: `${STEPS[action]} Compose 项目「${project.name}」`,
      summary: (
        <>
          项目：<span className="mono">{project.name}</span>
          {compose ? <><br />将写入 compose.yaml 并以 Podman 用户态启动（可能需要拉取镜像）。</> : null}
          {action === "remove" ? <><br />将停止并移除项目容器，并删除项目 compose.yaml。</> : null}
        </>
      ),
      digest: { action, project: project.name },
    });
    if (!authorized) return;
    setBusy(`${project.name}:${action}`);
    setNotice(null);
    try {
      const outcome = await composeAction(project.name, action, compose);
      onDone?.();
      setNotice({ tone: "ok", title: "Compose 操作完成", message: outcome.message ?? project.name });
      await client.invalidateQueries({ queryKey: ["runtime", "compose"] });
      await client.invalidateQueries({ queryKey: ["runtime", "containers"] });
    } catch (error) {
      setNotice(noticeError("Compose 操作失败", error));
    } finally {
      setBusy(null);
    }
  };

  const openCreate = () => {
    setProjectName("");
    setComposeText(DEFAULT_COMPOSE);
    setModalError(null);
    setCreateOpen(true);
  };

  const createProject = async () => {
    const name = projectName.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) {
      setModalError("项目名只允许小写字母/数字开头，及小写字母、数字、_、-，最长 32 字符");
      return;
    }
    if (!composeText.trim()) {
      setModalError("Compose 内容不能为空");
      return;
    }
    setModalError(null);
    await runAction(
      { name, status: "stopped", containers_total: 0, containers_running: 0 },
      "up",
      composeText,
      () => setCreateOpen(false),
    );
  };

  return (
    <div className="stack">
      <section className="card">
        <div className="card__head card__head--wrap">
          <div>
            <h2 className="card__title">项目管理</h2>
            <p className="card__hint">使用 podman-compose 管理当前用户的项目；Compose 文件保存在用户态目录中。</p>
          </div>
          <div className="toolbar">
            <div className="search-field">
              <Icon name="search" size={16} />
              <input className="input" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索项目" />
            </div>
            <button type="button" className="icon-button" title="刷新" onClick={() => void projectsQuery.refetch()} disabled={projectsQuery.isFetching}>
              <Icon name="refresh" size={16} />
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={openCreate}
              disabled={!canManage}
            >
              <Icon name="plus" size={15} /> 新增项目
            </button>
          </div>
        </div>
        {projectsQuery.isPending ? (
          <TableSkeleton rows={3} columns={4} label="正在读取 Compose 项目…" />
        ) : projectsQuery.isError ? (
          <ErrorPanel error={projectsQuery.error} title="无法读取 Compose 项目" onRetry={() => void projectsQuery.refetch()} />
        ) : projects.length === 0 ? (
          <EmptyPanel
            icon="layers"
            title="暂无 Compose 项目"
            description="粘贴或编写 compose.yaml，在当前用户态目录中创建项目并一键启动。"
            action={
              <button type="button" className="button button--solid" onClick={openCreate} disabled={!canManage}>
                <Icon name="plus" size={15} /> 新建第一个项目
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyPanel icon="search" title="没有匹配的项目" description={`没有包含「${search}」的项目。`} />
        ) : (
          <div className="container-card-list">
            {filtered.map((project) => {
              const running = project.status === "running";
              const rowBusy = busy?.startsWith(`${project.name}:`) ?? false;
              return (
                <article className="container-card" key={project.name}>
                  <div className={`container-card__avatar ${running ? "container-card__avatar--running" : ""}`}>
                    <Icon name="layers" size={22} />
                  </div>
                  <div className="container-card__body">
                    <div className="container-card__title-row">
                      <strong>{project.name}</strong>
                      <StatusBadge tone={running ? "ok" : project.status === "partial" ? "warn" : "neutral"}>
                        {running ? "正在运行" : project.status === "partial" ? "部分运行" : "已停止"}
                      </StatusBadge>
                    </div>
                    <div className="container-card__meta">
                      <span>容器: {project.containers_running} / {project.containers_total}</span>
                      {project.created_at ? <span>创建时间: {formatDateTime(project.created_at)}</span> : null}
                    </div>
                  </div>
                  <div className="container-card__actions">
                    {canManage ? (
                      <>
                        <button type="button" className="button button--outline button--sm" disabled={rowBusy} onClick={() => void runAction(project, "up")}>
                          启动
                        </button>
                        <button type="button" className="button button--outline button--sm" disabled={rowBusy} onClick={() => void runAction(project, "stop")}>
                          停止
                        </button>
                        <button type="button" className="button button--outline button--sm" disabled={rowBusy} onClick={() => void runAction(project, "restart")}>
                          重启
                        </button>
                        <button type="button" className="button button--danger button--sm" disabled={rowBusy} onClick={() => void runAction(project, "remove")}>
                          删除
                        </button>
                      </>
                    ) : <span className="muted">只读</span>}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={createOpen}
        onClose={busy ? () => undefined : () => setCreateOpen(false)}
        title="新增 Compose 项目"
        subtitle="写入用户态项目目录，并通过 podman-compose 启动"
        size="lg"
        footer={
          <>
            <button type="button" className="button button--outline" onClick={() => setCreateOpen(false)} disabled={busy !== null}>取消</button>
            <button type="button" className="button button--solid" onClick={() => void createProject()} disabled={busy !== null}>
              {busy ? "创建中…" : "创建并启动"}
            </button>
          </>
        }
      >
        <div className="stack compose-form">
          <label className="field">
            <span>项目名</span>
            <input
              className="input mono"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="my-app"
              maxLength={32}
              autoComplete="off"
            />
            <small className="field__help">小写字母或数字开头，仅允许小写字母、数字、下划线和连字符，最长 32 个字符。</small>
          </label>
          <div className="field">
            <div className="field__head">
              <span>compose.yaml</span>
              <button type="button" className="link-button" onClick={() => setComposeText(DEFAULT_COMPOSE)} disabled={busy !== null}>
                恢复示例
              </button>
            </div>
            <textarea
              className="input mono compose-editor"
              rows={14}
              value={composeText}
              onChange={(e) => setComposeText(e.target.value)}
              spellCheck={false}
            />
          </div>
          <p className="compose-hint">
            <Icon name="info" size={14} />
            <span>以当前用户的 rootless Podman 执行；容器端口建议使用 ≥1024，宿主机路径挂载仍受用户权限限制。</span>
          </p>
          {modalError ? <div className="alert alert--error" role="alert">{modalError}</div> : null}
        </div>
      </Modal>
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
