import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  createDirectory,
  createFileTask,
  deleteFile,
  isEndpointMissing,
  listFiles,
  listStoragePools,
  taskIdOf,
  uploadFiles,
} from "../api/client";
import { ENDPOINTS, type FileEntry } from "../api/endpoints";
import { ConfirmDialog, Modal } from "../components/Modal";
import { Icon } from "../components/Icon";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { Select } from "../components/Select";
import { TaskProgress } from "../components/TaskProgress";
import { formatBytes, formatDateTime } from "../lib/format";
import { filesHash } from "../routes";

interface FilesPageProps {
  poolId: string | null;
  path: string;
}

type FileEntryWithPool = FileEntry & {
  poolId?: string;
  poolName?: string;
};

function normalizePath(value: string): string {
  return value
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".")
    .join("/");
}

function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

function parentPath(path: string): string {
  const segments = path.split("/").filter(Boolean);
  segments.pop();
  return segments.join("/");
}

export function FilesPage({ poolId, path }: FilesPageProps) {
  const { requestReauth } = useReauth();
  const currentPath = normalizePath(path);
  const uploadInput = useRef<HTMLInputElement>(null);

  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadPoolId, setUploadPoolId] = useState("");

  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderPoolId, setFolderPoolId] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [deleting, setDeleting] = useState<FileEntryWithPool | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [transferTarget, setTransferTarget] = useState<FileEntryWithPool | null>(null);
  const [transferPoolId, setTransferPoolId] = useState("");
  const [transferOperation, setTransferOperation] = useState<"copy" | "move">("copy");
  const [transferDest, setTransferDest] = useState("");
  const [transferOverwrite, setTransferOverwrite] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferTaskId, setTransferTaskId] = useState<string | null>(null);

  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const pools = poolsQuery.data ?? [];
  const selectedPool = poolId ? pools.find((pool) => pool.id === poolId) : undefined;
  const poolsAvailable = pools.length > 0;
  const atRoot = !poolId;

  const poolNameById = (id: string | null | undefined) =>
    pools.find((pool) => pool.id === id)?.name ?? id ?? "存储池";

  const listingQuery = useQuery({
    queryKey: [
      "files",
      poolId ?? "__root__",
      poolId ? currentPath : "",
      poolId ? "" : pools.map((pool) => pool.id).join(","),
    ],
    queryFn: async ({ signal }) => {
      if (poolId) {
        const result = await listFiles(poolId, currentPath, signal);
        const entries = result.entries
          .filter(
            (entry) =>
              !(
                currentPath === "" &&
                (entry.name === "lost+found" || entry.name === ".ovonas-trash")
              ),
          )
          .map((entry) => ({ ...entry, poolId }));
        return { pool: result.pool, path: result.path, entries };
      }
      // 统一根视图：并行读取每个存储池的根目录，合并展示。
      const collected: FileEntryWithPool[] = [];
      await Promise.all(
        pools.map(async (pool) => {
          try {
            const result = await listFiles(pool.id, "", signal);
            for (const entry of result.entries) {
              if (entry.name === "lost+found" || entry.name === ".ovonas-trash") continue;
              collected.push({ ...entry, poolId: pool.id, poolName: pool.name });
            }
          } catch (error) {
            if (signal.aborted) throw error;
            // 单个池暂时不可用（如未挂载）不阻塞其他池的文件夹展示。
          }
        }),
      );
      return { pool: "__root__", path: "", entries: collected };
    },
    enabled: Boolean(poolsQuery.data && (poolId ? selectedPool : poolsAvailable)),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const entries = [...((listingQuery.data?.entries ?? []) as FileEntryWithPool[])].sort(
    (left, right) => {
      const leftDir = left.kind === "directory" ? 0 : 1;
      const rightDir = right.kind === "directory" ? 0 : 1;
      if (leftDir !== rightDir) return leftDir - rightDir;
      const byName = left.name.localeCompare(right.name, "zh-CN");
      if (byName !== 0) return byName;
      return (left.poolName ?? "").localeCompare(right.poolName ?? "", "zh-CN");
    },
  );

  const refresh = () => {
    void listingQuery.refetch();
    void poolsQuery.refetch();
  };

  const entryPoolId = (entry: FileEntryWithPool): string =>
    poolId ?? entry.poolId ?? "";

  const entryPath = (entry: FileEntryWithPool): string =>
    joinPath(poolId ? currentPath : "", entry.name);

  const handleUpload = async (files: File[], targetPoolId?: string) => {
    const targetPool = targetPoolId ?? poolId ?? "";
    if (!targetPool || files.length === 0) return;
    const targetPath = poolId ? currentPath : "";
    setUploading(true);
    setNotice(null);
    try {
      // 逐个上传，避免一次并发把 Helper 的 I/O 队列打满。
      for (const file of files) {
        await uploadFiles(targetPool, targetPath, [file]);
      }
      setNotice({
        tone: "ok",
        title: `已上传 ${files.length} 个文件`,
        message: `${poolNameById(targetPool)} · ${files.map((file) => file.name).join("、")}`,
      });
      void listingQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "文件上传接口尚未提供；不会在本地伪造上传结果。",
          method: "PUT",
          path: ENDPOINTS.fileUpload(targetPool, targetPath),
        });
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: "上传失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
            </>
          ),
        });
      } else {
        setNotice({ tone: "error", title: "上传失败", message: "发生未知错误" });
      }
    } finally {
      setUploading(false);
    }
  };

  const handleCreateFolder = async () => {
    if (creatingFolder) return;
    const targetPool = poolId ?? folderPoolId;
    if (!targetPool) {
      setNotice({ tone: "error", title: "请选择存储池", message: "新建文件夹前请选择要创建到哪个存储池。" });
      return;
    }
    const name = folderName.trim();
    if (!name || name === "." || name === ".." || name.includes("/")) {
      setNotice({ tone: "error", title: "目录名不合法", message: "不能为空，也不能包含 /" });
      return;
    }
    setCreatingFolder(true);
    setNotice(null);
    try {
      await createDirectory(targetPool, poolId ? currentPath : "", name);
      setFolderOpen(false);
      setFolderName("");
      setNotice({
        tone: "ok",
        title: "目录已创建",
        message: `${poolNameById(targetPool)} · /${joinPath(poolId ? currentPath : "", name)}`,
      });
      void listingQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "创建目录接口尚未提供。",
          method: "POST",
          path: ENDPOINTS.fileMkdir(targetPool),
        });
        setFolderOpen(false);
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: "创建目录失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
            </>
          ),
        });
      } else {
        setNotice({ tone: "error", title: "创建目录失败", message: "发生未知错误" });
      }
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting || deleteBusy) return;
    const targetPool = entryPoolId(deleting);
    if (!targetPool) return;
    const fullPath = entryPath(deleting);
    setDeleteBusy(true);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "file.delete",
        target: `${targetPool}:${fullPath}`,
        actionLabel: `删除「${deleting.name}」`,
        summary: (
          <>
            池 {poolNameById(targetPool)} · /{fullPath}
          </>
        ),
        digest: { pool: targetPool, path: fullPath },
      });
      if (!authorized) return;

      await deleteFile(targetPool, fullPath);
      setNotice({
        tone: "ok",
        title: "删除请求已提交",
        message: `/${fullPath} 已移入池 ${poolNameById(targetPool)} 的回收站。`,
      });
      setDeleting(null);
      void listingQuery.refetch();
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message: "删除接口尚未提供；重新认证产生的 ticket 会按 TTL 自动失效。",
          method: "DELETE",
          path: ENDPOINTS.fileDelete(targetPool, fullPath),
        });
        setDeleting(null);
      } else if (error instanceof ApiError) {
        setNotice({
          tone: "error",
          title: "删除失败",
          message: (
            <>
              {error.message} <span className="mono">({error.code})</span>
            </>
          ),
        });
      } else {
        setNotice({ tone: "error", title: "删除失败", message: "发生未知错误" });
      }
    } finally {
      setDeleteBusy(false);
    }
  };

  const openTransfer = (entry: FileEntryWithPool, operation: "copy" | "move") => {
    const targetPool = entryPoolId(entry);
    if (!targetPool) return;
    const parent = poolId ? currentPath : "";
    const defaultName =
      operation === "move"
        ? entry.name
        : entry.name.endsWith("-copy")
          ? `${entry.name}-2`
          : `${entry.name}-copy`;
    setTransferTarget(entry);
    setTransferPoolId(targetPool);
    setTransferOperation(operation);
    setTransferDest(joinPath(parent, defaultName));
    setTransferOverwrite(false);
    setNotice(null);
  };

  const handleTransfer = async () => {
    const targetPool = transferPoolId || poolId || "";
    if (!targetPool || !transferTarget || transferBusy) return;
    const source = joinPath(poolId ? currentPath : "", transferTarget.name);
    const destination = normalizePath(transferDest.trim());
    if (!destination) {
      setNotice({ tone: "error", title: "目标路径不能为空", message: "请输入池内目标路径。" });
      return;
    }
    if (destination === source || destination.startsWith(`${source}/`)) {
      setNotice({
        tone: "error",
        title: "目标路径不合法",
        message: "目标不能是源路径本身或位于源目录内部。",
      });
      return;
    }
    setTransferBusy(true);
    setNotice(null);
    try {
      const reference = await createFileTask(targetPool, {
        operation: transferOperation,
        source,
        destination,
        overwrite: transferOverwrite,
      });
      const nextTaskId = taskIdOf(reference);
      setTransferTarget(null);
      if (nextTaskId) {
        setTransferTaskId(nextTaskId);
        setNotice({
          tone: "ok",
          title: "后台任务已提交",
          message: `${transferOperation === "move" ? "移动" : "复制"} ${poolNameById(targetPool)}:/${source} → /${destination}`,
        });
      } else {
        setNotice({
          tone: "ok",
          title: "后台任务已提交",
          message: "Core 未返回 task_id，请稍后刷新目录确认结果。",
        });
      }
    } catch (error) {
      if (error instanceof ApiError) {
        setNotice({ tone: "error", title: "提交失败", message: `${error.message}（${error.code}）` });
      } else {
        setNotice({ tone: "error", title: "提交失败", message: "请求失败，请稍后重试。" });
      }
    } finally {
      setTransferBusy(false);
    }
  };

  const segments = currentPath.split("/").filter(Boolean);
  const canBrowse = Boolean(poolId ? selectedPool : poolsAvailable);

  const openFolderModal = () => {
    setFolderName("");
    setFolderPoolId(poolId ?? pools[0]?.id ?? "");
    setFolderOpen(true);
  };

  const triggerUpload = () => {
    if (poolId) {
      uploadInput.current?.click();
      return;
    }
    setUploadPoolId(pools[0]?.id ?? "");
    setUploadOpen(true);
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="文件管理"
        title="文件浏览器"
        lead="统一展示所有存储池中的文件夹；进入文件夹后按池内路径访问。所有文件操作经 Helper 以目标 UID/GID 执行，删除进入回收站。"
        actions={
          <button
            type="button"
            className="button button--outline"
            onClick={refresh}
            disabled={listingQuery.isFetching}
          >
            <Icon name="refresh" size={16} />
            {listingQuery.isFetching ? "刷新中…" : "刷新"}
          </button>
        }
      />

      <section className="card">
        <div className="card__head card__head--wrap">
          <div>
            <h2 className="card__title">目录</h2>
            <p className="card__hint">
              {selectedPool
                ? `${selectedPool.name} · /${currentPath}`
                : `所有存储池 · ${pools.length} 个池`}
            </p>
          </div>
          <div className="toolbar">
            <button
              type="button"
              className="button button--outline"
              onClick={triggerUpload}
              disabled={!canBrowse || uploading}
            >
              <Icon name="upload" size={16} /> {uploading ? "上传中…" : "上传"}
            </button>
            <button
              type="button"
              className="button button--outline"
              onClick={openFolderModal}
              disabled={!canBrowse}
            >
              <Icon name="plus" size={16} /> 新建文件夹
            </button>
            <input
              ref={uploadInput}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                const targetPool = poolId ?? uploadPoolId;
                setUploadOpen(false);
                void handleUpload(files, targetPool);
              }}
            />
          </div>
        </div>

        {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

        {transferTaskId ? (
          <div className="stack" style={{ marginBottom: 16 }}>
            <div className="card__head">
              <div>
                <h2 className="card__title">后台文件任务</h2>
                <p className="card__hint">任务在 Core 后台执行；页面刷新或关闭不影响进度。</p>
              </div>
              <button
                type="button"
                className="icon-button icon-button--sm"
                title="收起"
                onClick={() => setTransferTaskId(null)}
              >
                <Icon name="close" size={15} />
              </button>
            </div>
            <TaskProgress
              taskId={transferTaskId}
              onSettled={() => {
                void listingQuery.refetch();
              }}
            />
          </div>
        ) : null}

        {poolsQuery.isPending ? (
          <TableSkeleton rows={4} columns={4} label="正在读取存储池…" />
        ) : isEndpointMissing(poolsQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.storagePools}
            description="文件浏览器需要先拿到池列表，才能把逻辑路径映射到挂载点。"
            onRetry={() => void poolsQuery.refetch()}
          />
        ) : poolsQuery.isError ? (
          <ErrorPanel
            error={poolsQuery.error}
            title="无法读取存储池"
            onRetry={() => void poolsQuery.refetch()}
          />
        ) : !poolsAvailable ? (
          <EmptyPanel
            icon="storage"
            title="还没有可浏览的存储池"
            description="先创建或显式导入一个 ext4 / Btrfs 存储池，文件浏览器才有可用的挂载点。"
            action={
              <a className="button button--outline" href="#/storage">
                前往存储
              </a>
            }
          />
        ) : poolId && !selectedPool ? (
          <EmptyPanel
            icon="warning"
            title="找不到这个存储池"
            description="URL 里的 pool 参数可能已失效，请返回所有文件夹重新进入。"
            action={
              <a className="button button--outline" href={filesHash(null, "")}>
                查看所有文件夹
              </a>
            }
          />
        ) : (
          <>
            <nav className="breadcrumb" aria-label="路径">
              <a href={filesHash(null, "")} className="breadcrumb__item">
                <Icon name="folder" size={14} />
                所有文件夹
              </a>
              {poolId && selectedPool ? (
                <>
                  <Icon name="chevron-right" size={12} className="breadcrumb__sep" />
                  <a href={filesHash(poolId, "")} className="breadcrumb__item">
                    {selectedPool.name}
                  </a>
                  {segments.map((segment, index) => {
                    const target = segments.slice(0, index + 1).join("/");
                    const isLast = index === segments.length - 1;
                    return (
                      <span className="breadcrumb__group" key={target}>
                        <Icon name="chevron-right" size={12} className="breadcrumb__sep" />
                        {isLast ? (
                          <span className="breadcrumb__item breadcrumb__item--current">
                            {segment}
                          </span>
                        ) : (
                          <a href={filesHash(poolId, target)} className="breadcrumb__item">
                            {segment}
                          </a>
                        )}
                      </span>
                    );
                  })}
                </>
              ) : null}
            </nav>

            {listingQuery.isPending ? (
              <TableSkeleton rows={6} columns={5} label="正在读取目录…" />
            ) : isEndpointMissing(listingQuery.error) ? (
              <PendingPanel
                method="GET"
                path={ENDPOINTS.files(poolId ?? pools[0]?.id ?? "", poolId ? currentPath : "")}
                description="需要返回名称、类型、大小、修改时间与权限；上传 / 新建 / 删除分别走独立端点。"
                onRetry={() => void listingQuery.refetch()}
              />
            ) : listingQuery.isError ? (
              <ErrorPanel
                error={listingQuery.error}
                title="无法读取目录"
                hint="检查该用户是否有池访问权限，以及路径是否越界。"
                onRetry={() => void listingQuery.refetch()}
              />
            ) : entries.length === 0 ? (
              <EmptyPanel
                icon="folder"
                title={atRoot ? "还没有文件夹" : "目录为空"}
                description={
                  atRoot
                    ? "新建文件夹时选择存储池，即可在同一处统一管理所有池的文件夹。"
                    : "可以上传文件或新建子目录；所有写入都会以当前用户的 UID/GID 落盘。"
                }
                action={
                  <button
                    type="button"
                    className="button button--outline"
                    onClick={openFolderModal}
                  >
                    <Icon name="plus" size={16} /> 新建文件夹
                  </button>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th className="num">大小</th>
                      <th>修改时间</th>
                      <th>权限</th>
                      <th className="actions-col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {poolId && currentPath ? (
                      <tr>
                        <td colSpan={5}>
                          <a
                            className="row-parent"
                            href={filesHash(poolId, parentPath(currentPath))}
                          >
                            <Icon name="arrow-left" size={14} /> 上一级
                          </a>
                        </td>
                      </tr>
                    ) : null}
                    {entries.map((entry) => {
                      const name = entry.name;
                      const isDir = entry.kind === "directory";
                      const targetPool = entryPoolId(entry);
                      const fullPath = entryPath(entry);
                      return (
                        <tr key={`${targetPool}:${entry.kind}:${name}`}>
                          <td>
                            <div className="file-cell">
                              <span
                                className={
                                  isDir
                                    ? "file-cell__icon file-cell__icon--dir"
                                    : "file-cell__icon"
                                }
                              >
                                <Icon
                                  name={
                                    isDir
                                      ? "folder"
                                      : entry.kind === "symlink"
                                        ? "external"
                                        : "file"
                                  }
                                  size={16}
                                />
                              </span>
                              {isDir ? (
                                <a
                                  className="cell-link"
                                  href={filesHash(targetPool, fullPath)}
                                >
                                  {name}
                                </a>
                              ) : (
                                <span className="cell-main">{name}</span>
                              )}
                              {atRoot ? (
                                <span className="tag">{poolNameById(targetPool)}</span>
                              ) : null}
                              {entry.kind === "symlink" ? (
                                <span className="tag">链接</span>
                              ) : null}
                            </div>
                            {entry.target ? (
                              <div className="cell-sub mono">→ {entry.target}</div>
                            ) : null}
                          </td>
                          <td className="num">
                            {isDir ? "—" : formatBytes(entry.size_bytes)}
                          </td>
                          <td className="nowrap">{formatDateTime(entry.modified_at)}</td>
                          <td>
                            <span className="mono">
                              {entry.permissions ?? entry.mode ?? "—"}
                            </span>
                            {entry.uid !== null && entry.uid !== undefined ? (
                              <div className="cell-sub">
                                uid {entry.uid}
                                {entry.gid !== null && entry.gid !== undefined
                                  ? ` · gid ${entry.gid}`
                                  : ""}
                              </div>
                            ) : null}
                          </td>
                          <td className="actions-col">
                            {!isDir ? (
                              <a
                                className="icon-button icon-button--sm"
                                title="下载"
                                aria-label={`下载 ${name}`}
                                href={`/api/v1${ENDPOINTS.fileContent(targetPool, fullPath)}`}
                              >
                                <Icon name="download" size={15} />
                              </a>
                            ) : null}
                            <button
                              type="button"
                              className="icon-button icon-button--sm"
                              title="后台复制/移动"
                              aria-label={`后台复制或移动 ${name}`}
                              onClick={() => openTransfer(entry, "copy")}
                            >
                              <Icon name="layers" size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-button icon-button--sm"
                              title="删除（需要重新认证）"
                              aria-label={`删除 ${name}`}
                              onClick={() => {
                                setNotice(null);
                                setDeleting(entry);
                              }}
                            >
                              <Icon name="trash" size={15} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <Modal
        open={uploadOpen}
        onClose={uploading ? () => undefined : () => setUploadOpen(false)}
        title="上传文件"
        subtitle="选择要上传到哪个存储池的根目录"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setUploadOpen(false)}
              disabled={uploading}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => uploadInput.current?.click()}
              disabled={uploading || !uploadPoolId}
            >
              {uploading ? "上传中…" : "选择文件"}
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="field">
            <span>存储池</span>
            <Select
              value={uploadPoolId}
              options={pools.map((pool) => ({
                value: pool.id,
                label: `${pool.name}（${pool.filesystem}）`,
                description: pool.mount_path,
              }))}
              onChange={setUploadPoolId}
              ariaLabel="上传目标存储池"
              placeholder="请选择存储池"
            />
          </div>
          <p className="muted">文件将上传到所选存储池的根目录。</p>
        </div>
      </Modal>

      <Modal
        open={folderOpen}
        onClose={creatingFolder ? () => undefined : () => setFolderOpen(false)}
        title="新建文件夹"
        subtitle={
          poolId && selectedPool
            ? `${selectedPool.name} / ${currentPath || "根目录"}`
            : "选择要创建到哪个存储池"
        }
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setFolderOpen(false)}
              disabled={creatingFolder}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleCreateFolder()}
              disabled={
                creatingFolder ||
                folderName.trim().length === 0 ||
                (!poolId && !folderPoolId)
              }
            >
              {creatingFolder ? "创建中…" : "创建"}
            </button>
          </>
        }
      >
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreateFolder();
          }}
        >
          {!poolId ? (
            <div className="field">
              <span>创建到存储池</span>
              <Select
                value={folderPoolId}
                options={pools.map((pool) => ({
                  value: pool.id,
                  label: `${pool.name}（${pool.filesystem}）`,
                  description: pool.mount_path,
                }))}
                onChange={setFolderPoolId}
                ariaLabel="目标存储池"
                placeholder="请选择存储池"
              />
            </div>
          ) : null}
          <label className="field">
            <span>文件夹名称</span>
            <input
              value={folderName}
              onChange={(event) => setFolderName(event.target.value)}
              placeholder="media"
              autoComplete="off"
              autoFocus
            />
          </label>
          <p className="muted">名称不能包含 /，也不能是 . 或 ..；不会自动创建上级目录。</p>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title="删除文件"
        danger
        busy={deleteBusy}
        confirmLabel="重新认证并删除"
        onCancel={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        onConfirm={() => void handleDelete()}
      >
        {deleting ? (
          <>
            <p>
              将删除 <code>/{entryPath(deleting)}</code>
              {poolId ? "" : `（存储池 ${poolNameById(entryPoolId(deleting))}）`}
              {deleting.kind === "directory" ? "（目录会递归进入回收站）" : ""}。
            </p>
            <p className="muted">
              删除先移入该池的 <code>.ovonas-trash</code> 回收站。
            </p>
          </>
        ) : null}
      </ConfirmDialog>

      <Modal
        open={transferTarget !== null}
        onClose={transferBusy ? () => undefined : () => setTransferTarget(null)}
        title="后台复制 / 移动"
        subtitle="操作在 Core 后台任务中执行，不阻塞页面；完成后可在任务进度中查看结果"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setTransferTarget(null)}
              disabled={transferBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleTransfer()}
              disabled={transferBusy}
            >
              {transferBusy
                ? "提交中…"
                : transferOperation === "move"
                  ? "提交移动任务"
                  : "提交复制任务"}
            </button>
          </>
        }
      >
        {transferTarget ? (
          <div className="stack">
            <dl className="kv kv--compact">
              <div>
                <dt>源路径</dt>
                <dd className="mono cell-wrap">
                  {poolNameById(transferPoolId)}:/{joinPath(poolId ? currentPath : "", transferTarget.name)}
                </dd>
              </div>
              <div>
                <dt>类型</dt>
                <dd>{transferTarget.kind === "directory" ? "目录（递归）" : "文件"}</dd>
              </div>
            </dl>
            <div className="field">
              <span>操作</span>
              <Select
                value={transferOperation}
                options={[
                  {
                    value: "copy",
                    label: "复制（保留源）",
                    description: "保留源文件，在目标位置生成副本",
                  },
                  {
                    value: "move",
                    label: "移动（复制完成后源移入回收站）",
                    description: "复制成功后把源移入回收站",
                  },
                ]}
                onChange={(next) => setTransferOperation(next as "copy" | "move")}
                ariaLabel="后台操作类型"
              />
            </div>
            <label className="field">
              <span>目标路径（相对同一存储池根目录）</span>
              <input
                value={transferDest}
                onChange={(event) => setTransferDest(event.target.value)}
                placeholder="media/copy"
                autoComplete="off"
                className="mono"
              />
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={transferOverwrite}
                onChange={(event) => setTransferOverwrite(event.target.checked)}
              />
              <span>目标已存在时允许覆盖/合并</span>
            </label>
            <p className="muted">
              后台复制目前仅在同一个存储池内进行，遇到符号链接会失败关闭。
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
