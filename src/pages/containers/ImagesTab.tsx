import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getRuntimePreferences, listImages, removeImage } from "../../api/client";
import type { RuntimeImageInfo } from "../../api/endpoints";
import type { SessionUser } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Notice, type ActionNotice } from "../../components/Notice";
import { EmptyPanel, ErrorPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { formatBytes, formatDateTime } from "../../lib/format";
import { CreateContainerModal } from "./CreateContainerModal";
import { PullImageModal } from "./PullImageModal";
import { noticeError, shortId } from "./utils";

interface Props {
  user: SessionUser;
}

export function ImagesTab({ user }: Props) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [pullOpen, setPullOpen] = useState(false);
  const [runImage, setRunImage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const canManage = user.role === "administrator" || user.role === "operator";

  const imagesQuery = useQuery({
    queryKey: ["runtime", "images"],
    queryFn: ({ signal }) => listImages(signal),
    refetchInterval: 10_000,
  });
  const prefsQuery = useQuery({
    queryKey: ["runtime", "preferences"],
    queryFn: ({ signal }) => getRuntimePreferences(signal),
  });
  const serviceEnabled = prefsQuery.data?.service_enabled ?? true;

  const images = imagesQuery.data ?? [];
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return images;
    return images.filter((image) => [image.id, ...image.tags].join(" ").toLowerCase().includes(keyword));
  }, [images, search]);

  const remove = async (image: RuntimeImageInfo) => {
    const label = image.tags[0] ?? shortId(image.id);
    const authorized = await requestReauth({
      op: "image.remove",
      target: image.id,
      actionLabel: `删除镜像「${label}」`,
      summary: (
        <>
          镜像 ID：<span className="mono">{image.id}</span>
          {image.tags.length > 0 ? <><br />标签：<span className="mono">{image.tags.join(", ")}</span></> : null}
          <br />正在被容器使用的镜像删除会失败。
        </>
      ),
      digest: { action: "remove", image_id: image.id },
    });
    if (!authorized) return;
    setBusy(`${image.id}:remove`);
    try {
      const result = await removeImage(image.id);
      setNotice({ tone: "ok", title: "镜像已删除", message: result.message ?? label });
      await client.invalidateQueries({ queryKey: ["runtime", "images"] });
    } catch (error) {
      setNotice(noticeError("删除镜像失败", error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <section className="card">
        <div className="card__head card__head--wrap">
          <div>
            <h2 className="card__title">镜像管理</h2>
            <p className="card__hint">当前用户的 rootless 镜像；删除镜像不会删除容器或命名卷。</p>
          </div>
          <div className="toolbar">
            <div className="search-field">
              <Icon name="search" size={16} />
              <input className="input" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索镜像或标签" />
            </div>
            <button type="button" className="icon-button" title="刷新" onClick={() => void imagesQuery.refetch()} disabled={imagesQuery.isFetching}>
              <Icon name="refresh" size={16} />
            </button>
            <button type="button" className="button button--solid" onClick={() => setPullOpen(true)} disabled={!canManage || !serviceEnabled}>
              <Icon name="plus" size={15} /> 添加镜像
            </button>
          </div>
        </div>
        {imagesQuery.isPending ? (
          <TableSkeleton rows={4} columns={4} label="正在读取镜像…" />
        ) : imagesQuery.isError ? (
          <ErrorPanel error={imagesQuery.error} title="无法读取镜像" onRetry={() => void imagesQuery.refetch()} />
        ) : images.length === 0 ? (
          <EmptyPanel icon="image" title="暂无本地镜像" description="点击「添加镜像」输入镜像引用拉取，或在镜像仓库中下载。" />
        ) : filtered.length === 0 ? (
          <EmptyPanel icon="search" title="没有匹配的镜像" description={`没有包含「${search}」的镜像。`} />
        ) : (
          <div className="container-card-list">
            {filtered.map((image) => (
              <article className="container-card" key={image.id}>
                <div className="container-card__avatar">
                  <Icon name="image" size={22} />
                </div>
                <div className="container-card__body">
                  <div className="container-card__title-row">
                    <strong className="mono">{image.tags.length > 0 ? image.tags.join(", ") : "<无标签>"}</strong>
                    {image.tags.length > 1 ? (
                      <span className="tag">{image.tags.length} 个标签</span>
                    ) : null}
                  </div>
                  <div className="container-card__meta">
                    <span className="mono" title={image.id}>{shortId(image.id)}</span>
                    <span>创建时间: {formatDateTime(image.created_at)}</span>
                    <span>大小: {formatBytes(image.size_bytes)}</span>
                  </div>
                </div>
                <div className="container-card__actions">
                  {canManage ? (
                    <>
                      <button
                        type="button"
                        className="button button--outline button--sm"
                        disabled={!serviceEnabled}
                        onClick={() => setRunImage(image.tags[0] ?? image.id)}
                      >
                        运行容器
                      </button>
                      <button
                        type="button"
                        className="button button--danger button--sm"
                        disabled={busy === `${image.id}:remove`}
                        onClick={() => void remove(image)}
                      >
                        删除
                      </button>
                    </>
                  ) : <span className="muted">只读</span>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <PullImageModal
        open={pullOpen}
        onClose={() => setPullOpen(false)}
        onSuccess={(message) => setNotice({ tone: "ok", title: "镜像已拉取", message })}
      />
      <CreateContainerModal
        open={runImage !== null}
        initialImage={runImage ?? ""}
        onClose={() => setRunImage(null)}
        onSuccess={(message) => setNotice({ tone: "ok", title: "容器已创建", message })}
      />
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
