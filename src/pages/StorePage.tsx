import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  getApp,
  installApp,
  isEndpointMissing,
  listApps,
} from "../api/client";
import { ENDPOINTS, type CatalogApp } from "../api/endpoints";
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
import { useTaskTips } from "../components/TaskTipsProvider";
import { formatDateTime } from "../lib/format";
import { navigate, storeHash } from "../routes";

function safeExternalUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

interface StorePageProps {
  appId: string | null;
}

function appCategories(apps: CatalogApp[]): string[] {
  const set = new Set<string>();
  for (const app of apps) {
    if (app.category) set.add(app.category);
  }
  return Array.from(set).sort((left, right) => left.localeCompare(right, "zh-CN"));
}

function initialOf(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

export function StorePage({ appId }: StorePageProps) {
  const { requestReauth } = useReauth();
  const { trackTask } = useTaskTips();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [installing, setInstalling] = useState(false);

  const appsQuery = useQuery({
    queryKey: ["apps"],
    queryFn: ({ signal }) => listApps(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const detailQuery = useQuery({
    queryKey: ["apps", appId],
    queryFn: ({ signal }) => getApp(appId ?? "", signal),
    enabled: Boolean(appId),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const apps = appsQuery.data ?? [];
  const categories = useMemo(() => appCategories(apps), [apps]);
  const selected = appId
    ? (detailQuery.data ?? apps.find((app) => app.id === appId))
    : undefined;
  const detailMissing = isEndpointMissing(detailQuery.error);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return apps.filter((app) => {
      if (category && app.category !== category) return false;
      if (!keyword) return true;
      const haystack = [app.name, app.id, app.description ?? "", app.category ?? ""]
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [apps, category, query]);

  const closeDrawer = () => {
    setNotice(null);
    navigate(storeHash());
  };

  const handleInstall = async () => {
    if (!selected || installing) return;
    setInstalling(true);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "app.install",
        target: selected.id,
        actionLabel: `安装应用「${selected.name}」`,
        summary: (
          <>
            {selected.version ? `版本 ${selected.version}` : "未指定版本"}
            {selected.repository ? ` · 仓库 ${selected.repository}` : ""}
          </>
        ),
        digest: {
          app_id: selected.id,
          version: selected.version ?? null,
          repository: selected.repository ?? null,
          commit: selected.commit ?? null,
        },
      });
      if (!authorized) return;

      const result = await installApp(selected.id, {
        version: selected.version ?? undefined,
        repository: selected.repository ?? undefined,
        commit: selected.commit ?? undefined,
      });
      if (result.task_id) {
        trackTask(result.task_id);
      } else {
        setNotice({ tone: "ok", title: "安装任务已提交", message: "任务已进入队列。" });
      }
      void appsQuery.refetch();
      void detailQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "重新认证已通过，但应用安装接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.appInstall(selected.id),
        });
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: "安装失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
              {error.detail ? <span className="muted"> · {error.detail}</span> : null}
            </>
          ),
        });
      } else {
        setNotice({ tone: "error", title: "安装失败", message: "发生未知错误" });
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="应用商店"
        title="Compose Catalog"
        actions={
          <button
            type="button"
            className="button button--outline"
            onClick={() => void appsQuery.refetch()}
            disabled={appsQuery.isFetching}
          >
            <Icon name="refresh" size={16} />
            {appsQuery.isFetching ? "刷新中…" : "刷新目录"}
          </button>
        }
      />

      <section className="card">
        <div className="card__head card__head--wrap">
          <div className="search-field">
            <Icon name="search" size={16} />
            <input
              className="input"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索名称、描述或分类"
              aria-label="搜索应用"
            />
          </div>
          <span className="muted">
            {appsQuery.data ? `${filtered.length} / ${apps.length} 个应用` : "等待目录"}
          </span>
        </div>

        {categories.length > 0 ? (
          <div className="chip-row" role="group" aria-label="应用分类">
            <button
              type="button"
              className={category === null ? "chip chip--active" : "chip"}
              onClick={() => setCategory(null)}
            >
              全部
            </button>
            {categories.map((item) => (
              <button
                type="button"
                key={item}
                className={category === item ? "chip chip--active" : "chip"}
                onClick={() => setCategory(category === item ? null : item)}
              >
                {item}
              </button>
            ))}
          </div>
        ) : null}

        {appsQuery.isPending ? (
          <div className="app-grid" aria-hidden="true">
            {[0, 1, 2, 3].map((index) => (
              <div className="app-card skeleton" key={index}>
                <div className="skeleton-line" style={{ width: "40%" }} />
                <div className="skeleton-line" style={{ width: "80%" }} />
                <div className="skeleton-line" style={{ width: "60%" }} />
              </div>
            ))}
          </div>
        ) : isEndpointMissing(appsQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.apps}
            description="需要返回 catalog 条目：id / name / description / version / category / requirements / maintainer。"
            onRetry={() => void appsQuery.refetch()}
          />
        ) : appsQuery.isError ? (
          <ErrorPanel
            error={appsQuery.error}
            title="无法读取应用目录"
            hint="检查官方 / 社区仓库是否已拉取，以及 Core 能否访问 Git 远端。"
            onRetry={() => void appsQuery.refetch()}
          />
        ) : apps.length === 0 ? (
          <EmptyPanel
            icon="store"
            title="应用目录为空"
            description="尚未配置任何 Catalog 仓库，或仓库索引下载失败。GitHub 内容默认不可信，部署前会固定 commit。"
          />
        ) : filtered.length === 0 ? (
          <EmptyPanel
            icon="search"
            title="没有匹配的应用"
            description={query ? `没有名称、描述或分类包含「${query}」的应用。` : "当前分类下没有应用。"}
            action={
              <button
                type="button"
                className="button button--outline"
                onClick={() => {
                  setQuery("");
                  setCategory(null);
                }}
              >
                清除筛选
              </button>
            }
          />
        ) : (
          <div className="app-grid">
            {filtered.map((app) => (
              <article className="app-card" key={app.id}>
                <div className="app-card__head">
                  <span className="app-avatar" aria-hidden="true">
                    {initialOf(app.name)}
                  </span>
                  <div className="app-card__title">
                    <a className="cell-link" href={storeHash(app.id)}>
                      {app.name}
                    </a>
                    <span className="cell-sub">
                      {app.version ? `v${app.version}` : "版本未知"}
                      {app.category ? ` · ${app.category}` : ""}
                    </span>
                  </div>
                  {app.installed ? <span className="tag tag--ok">已安装</span> : null}
                </div>
                <p className="app-card__desc">
                  {app.description ?? "目录没有提供描述。"}
                </p>
                <div className="app-card__foot">
                  <span className="cell-sub">
                    {app.requirements?.runtime ? `运行时 ${app.requirements.runtime}` : "运行时未声明"}
                  </span>
                  <a className="button button--outline button--sm" href={storeHash(app.id)}>
                    详情
                  </a>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={appId !== null}
        onClose={closeDrawer}
        variant="drawer"
        size="lg"
        title={selected?.name ?? "应用详情"}
        subtitle={selected ? `${selected.id}${selected.version ? ` · v${selected.version}` : ""}` : appId ?? ""}
        footer={
          <>
            <button type="button" className="button button--outline" onClick={closeDrawer}>
              关闭
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleInstall()}
              disabled={!selected || installing || selected.installed === true}
            >
              {selected?.installed ? "已安装" : installing ? "提交中…" : "安装（需要重新认证）"}
            </button>
          </>
        }
      >
        {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

        {!selected ? (
          detailQuery.isPending && appId ? (
            <TableSkeleton rows={4} columns={2} label="正在读取应用详情…" />
          ) : (
            <EmptyPanel
              icon="store"
              title="应用不在目录中"
              description="这个 id 可能来自旧仓库，或目录尚未刷新。"
              action={
                <button type="button" className="button button--outline" onClick={closeDrawer}>
                  返回目录
                </button>
              }
            />
          )
        ) : (
          <div className="stack">
            <div className="app-detail-head">
              <span className="app-avatar app-avatar--lg" aria-hidden="true">
                {initialOf(selected.name)}
              </span>
              <div>
                <p className="app-card__desc">{selected.description ?? "目录没有提供描述。"}</p>
                <div className="badge-row">
                  {selected.category ? <span className="tag">{selected.category}</span> : null}
                  {selected.version ? <span className="tag">v{selected.version}</span> : null}
                  {selected.installed ? <span className="tag tag--ok">已安装</span> : null}
                  {selected.repository ? <span className="tag mono">{selected.repository}</span> : null}
                </div>
              </div>
            </div>

            {detailMissing ? (
              <div className="alert alert--warn" role="status">
                <strong>详情接口未实现</strong>
                <p>
                  当前展示 catalog 元数据；Compose、README 与风险清单需要{" "}
                  <code>GET /api/v1/apps/{selected.id}</code>。
                </p>
              </div>
            ) : null}

            <dl className="kv">
              <div>
                <dt>应用 ID</dt>
                <dd className="mono">{selected.id}</dd>
              </div>
              <div>
                <dt>维护者</dt>
                <dd>{selected.maintainer?.name ?? "—"}</dd>
              </div>
              <div>
                <dt>运行时要求</dt>
                <dd>{selected.requirements?.runtime ?? "—"}</dd>
              </div>
              <div>
                <dt>架构要求</dt>
                <dd>{selected.requirements?.architecture ?? "—"}</dd>
              </div>
              <div>
                <dt>Commit</dt>
                <dd className="mono">{detailQuery.data?.commit ?? selected.commit ?? "部署时固定"}</dd>
              </div>
              <div>
                <dt>已安装版本</dt>
                <dd>{selected.installed_version ?? "—"}</dd>
              </div>
            </dl>

            <div className="link-row">
              {safeExternalUrl(selected.metadata?.website) ? (
                <a className="text-link" href={safeExternalUrl(selected.metadata?.website)} target="_blank" rel="noreferrer">
                  <Icon name="external" size={14} /> 官网
                </a>
              ) : null}
              {safeExternalUrl(selected.metadata?.documentation) ? (
                <a className="text-link" href={safeExternalUrl(selected.metadata?.documentation)} target="_blank" rel="noreferrer">
                  <Icon name="external" size={14} /> 文档
                </a>
              ) : null}
              {safeExternalUrl(selected.metadata?.repository) ? (
                <a className="text-link" href={safeExternalUrl(selected.metadata?.repository)} target="_blank" rel="noreferrer">
                  <Icon name="external" size={14} /> 仓库
                </a>
              ) : null}
            </div>

            {detailQuery.data?.risks && detailQuery.data.risks.length > 0 ? (
              <div>
                <h3 className="section-title">风险预检</h3>
                <ul className="risk-list">
                  {detailQuery.data.risks.map((risk) => (
                    <li key={risk}>{risk}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {detailQuery.data?.compose ? (
              <div>
                <h3 className="section-title">最终 Compose</h3>
                <pre className="code-block">{detailQuery.data.compose}</pre>
              </div>
            ) : null}

            {detailQuery.data?.readme ? (
              <div>
                <h3 className="section-title">README</h3>
                <pre className="code-block code-block--text">{detailQuery.data.readme}</pre>
              </div>
            ) : null}

            <p className="muted">
              安装前会展示变量展开后的 Compose、宿主机挂载与风险项；卸载默认只删除容器和 ovoNAS 管理配置，
              持久化数据单独保留。
            </p>

            {selected.updated_at ? (
              <p className="muted">目录更新时间：{formatDateTime(selected.updated_at)}</p>
            ) : null}
          </div>
        )}
      </Modal>
    </div>
  );
}
