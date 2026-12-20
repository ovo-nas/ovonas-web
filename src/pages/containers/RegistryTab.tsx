import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { pullImage, searchRegistry } from "../../api/client";
import { Icon } from "../../components/Icon";
import { Notice, type ActionNotice } from "../../components/Notice";
import { EmptyPanel, ErrorPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { ProxyModal, MirrorsModal } from "./RuntimeSettingsModals";
import { compactCount, noticeError } from "./utils";

const PAGE_SIZE = 20;

export function RegistryTab() {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [jump, setJump] = useState("1");
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mirrorsOpen, setMirrorsOpen] = useState(false);
  const [proxyOpen, setProxyOpen] = useState(false);

  useEffect(() => {
    setJump(String(page));
  }, [page]);

  const searchQuery = useQuery({
    queryKey: ["runtime", "registry", query, page],
    queryFn: ({ signal }) => searchRegistry({ q: query, page, page_size: PAGE_SIZE }, signal),
    retry: false,
  });

  const totalPages = Math.max(1, Math.ceil((searchQuery.data?.total ?? 0) / PAGE_SIZE));

  const submitSearch = () => {
    setPage(1);
    setQuery(input.trim());
  };

  const pull = async (name: string, pullRef: string) => {
    const authorized = await requestReauth({
      op: "image.pull",
      target: pullRef,
      actionLabel: `拉取镜像「${name}」`,
      summary: <>将使用当前用户的加速源/代理由 rootless Podman 拉取 <span className="mono">{pullRef}</span></>,
      digest: { action: "pull", image: pullRef },
    });
    if (!authorized) return;
    setBusy(pullRef);
    try {
      const result = await pullImage(pullRef);
      await client.invalidateQueries({ queryKey: ["runtime", "images"] });
      setNotice({ tone: "ok", title: "镜像已拉取", message: result.message ?? pullRef });
    } catch (error) {
      setNotice(noticeError("拉取镜像失败", error));
    } finally {
      setBusy(null);
    }
  };

  const jumpTo = () => {
    const value = Number.parseInt(jump, 10);
    if (Number.isFinite(value)) {
      setPage(Math.min(totalPages, Math.max(1, value)));
    }
  };

  return (
    <div className="stack">
      <section className="card">
        <div className="card__head card__head--wrap">
          <div>
            <h2 className="card__title">镜像仓库</h2>
            <p className="card__hint">Docker Hub 公共镜像搜索（官方默认源 + 已配置加速源）；下载会通过当前用户态 Podman 拉取。</p>
          </div>
          <div className="toolbar">
            <div className="search-field">
              <Icon name="search" size={16} />
              <input
                className="input"
                type="search"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
                placeholder="搜索镜像，例如 nginx"
              />
            </div>
            <button type="button" className="button button--solid" onClick={submitSearch}>
              搜索
            </button>
            <button type="button" className="icon-button" title="加速源设置" onClick={() => setMirrorsOpen(true)}>
              <Icon name="settings" size={16} />
            </button>
            <button type="button" className="button button--outline button--sm" onClick={() => setProxyOpen(true)}>
              代理设置
            </button>
          </div>
        </div>

        {searchQuery.isPending ? (
          <TableSkeleton rows={6} columns={2} label="正在搜索镜像仓库…" />
        ) : searchQuery.isError ? (
          <>
            <ErrorPanel
              error={searchQuery.error}
              title="无法访问镜像仓库"
              hint="可能是测试环境无外网；可配置加速源/代理后重试，或直接使用镜像引用拉取。"
              onRetry={() => void searchQuery.refetch()}
            />
            <div className="toolbar registry-error-actions">
              <button type="button" className="button button--outline button--sm" onClick={() => setMirrorsOpen(true)}>
                配置加速源
              </button>
              <button type="button" className="button button--outline button--sm" onClick={() => setProxyOpen(true)}>
                配置代理
              </button>
            </div>
          </>
        ) : (searchQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyPanel icon="store" title="没有找到镜像" description={query ? `没有匹配「${query}」的公开镜像。` : "暂无可展示的热门镜像。"} />
        ) : (
          <div className="registry-list">
            {(searchQuery.data?.items ?? []).map((item) => (
              <article className="registry-item" key={`${item.pull_ref}-${item.name}`}>
                <span className="registry-icon" aria-hidden="true">{item.name.charAt(0).toUpperCase()}</span>
                <div className="registry-item__body">
                  <div className="registry-item__title">
                    <strong className="mono">{item.name}</strong>
                    {item.official ? <span className="tag tag--ok">官方</span> : null}
                  </div>
                  <div className="registry-item__meta">
                    <span><Icon name="download" size={12} /> {compactCount(item.pull_count)} 次下载</span>
                    <span>☆ {compactCount(item.star_count)}</span>
                    <span className="cell-wrap">{item.description || "暂无描述"}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  disabled={busy === item.pull_ref}
                  onClick={() => void pull(item.name, item.pull_ref)}
                >
                  <Icon name="download" size={14} /> {busy === item.pull_ref ? "拉取中…" : "拉取"}
                </button>
              </article>
            ))}
          </div>
        )}

        {searchQuery.data ? (
          <div className="registry-pager">
            <span className="muted">共 {searchQuery.data.total.toLocaleString()} 项</span>
            <div className="registry-pager__buttons">
              <button type="button" className="button button--outline button--sm" disabled={page <= 1} onClick={() => setPage(1)}>«</button>
              <button type="button" className="button button--outline button--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
              <span className="mono">{page} / {totalPages}</span>
              <button type="button" className="button button--outline button--sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>›</button>
              <button type="button" className="button button--outline button--sm" disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
              <span className="muted">每页 {PAGE_SIZE} 条</span>
              <span>跳至</span>
              <input
                className="input registry-jump"
                value={jump}
                onChange={(event) => setJump(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") jumpTo();
                }}
              />
              <button type="button" className="button button--outline button--sm" onClick={jumpTo}>跳转</button>
            </div>
          </div>
        ) : null}
      </section>

      <MirrorsModal open={mirrorsOpen} onClose={() => setMirrorsOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "已保存", message })} />
      <ProxyModal open={proxyOpen} onClose={() => setProxyOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "已保存", message })} />
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
