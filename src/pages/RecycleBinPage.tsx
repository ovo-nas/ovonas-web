import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  deleteFile,
  emptyTrash,
  isEndpointMissing,
  listStoragePools,
  listTrash,
  purgeTrash,
  restoreTrash,
} from "../api/client";
import { ENDPOINTS, type TrashItem } from "../api/endpoints";
import { ContextMenu, type ContextMenuItem } from "../components/ContextMenu";
import { Icon } from "../components/Icon";
import { Notice, type ActionNotice } from "../components/Notice";
import { FileWorkspace } from "../components/FileWorkspace";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { useUndo } from "../components/UndoProvider";
import { formatBytes, formatDateTime } from "../lib/format";
import { filesHash } from "../routes";

type TrashRow = TrashItem & { poolId: string; poolName: string };

function originalDisplayName(item: TrashItem): string {
  const segments = item.original_path.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  return last ?? item.trashed_name;
}

function kindLabel(kind: TrashItem["kind"]): string {
  if (kind === "directory") return "目录";
  if (kind === "file") return "文件";
  if (kind === "symlink") return "符号链接";
  return "其他";
}

export function RecycleBinPage() {
  const { requestReauth } = useReauth();
  const { pushUndo } = useUndo();
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: TrashRow | null;
  } | null>(null);

  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const pools = poolsQuery.data ?? [];
  const poolsKey = pools.map((pool) => pool.id).join(",");

  const trashQuery = useQuery({
    queryKey: ["trash", poolsKey],
    queryFn: async ({ signal }) => {
      const rows: TrashRow[] = [];
      await Promise.all(
        pools.map(async (pool) => {
          try {
            const items = await listTrash(pool.id, signal);
            for (const item of items) {
              rows.push({ ...item, poolId: pool.id, poolName: pool.name });
            }
          } catch (error) {
            if (signal.aborted) throw error;
            // 单个池不可用时仍展示其他池的回收站。
          }
        }),
      );
      return rows.sort((left, right) => {
        const leftTime = left.deleted_at ?? "";
        const rightTime = right.deleted_at ?? "";
        if (leftTime !== rightTime) return rightTime.localeCompare(leftTime);
        return left.original_path.localeCompare(right.original_path, "zh-CN");
      });
    },
    enabled: Boolean(poolsQuery.data),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const rows = trashQuery.data ?? [];
  const refresh = () => {
    void trashQuery.refetch();
    void poolsQuery.refetch();
  };

  const formatError = (error: unknown): string => {
    if (error instanceof ApiError) return `${error.message}（${error.code}）`;
    return "请求失败，请稍后重试。";
  };

  const handleRestore = async (row: TrashRow) => {
    if (busyKey) return;
    setBusyKey(`restore:${row.poolId}:${row.trashed_name}`);
    setNotice(null);
    try {
      await restoreTrash(row.poolId, row.trashed_name);
      const originalPath = row.original_path;
      if (originalPath) {
        pushUndo({
          label: `恢复「${originalDisplayName(row)}」`,
          run: async () => {
            await deleteFile(row.poolId, originalPath);
          },
        });
      }
      setNotice({
        tone: "ok",
        title: "已恢复到原路径",
        message: `${row.poolName} · /${row.original_path}`,
      });
      void trashQuery.refetch();
    } catch (error) {
      setNotice({ tone: "error", title: "恢复失败", message: formatError(error) });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePurge = async (row: TrashRow) => {
    if (busyKey) return;
    setBusyKey(`purge:${row.poolId}:${row.trashed_name}`);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "file.purge",
        target: `${row.poolId}:trash:${row.trashed_name}`,
        actionLabel: `永久删除「${originalDisplayName(row)}」`,
        summary: (
          <>
            池 {row.poolName} · 原路径 /{row.original_path || "（未知）"}
            <br />
            永久删除不会进入回收站，无法恢复。
          </>
        ),
        digest: { pool: row.poolId, trashed_name: row.trashed_name },
      });
      if (!authorized) return;
      await purgeTrash(row.poolId, row.trashed_name);
      setNotice({
        tone: "ok",
        title: "已永久删除",
        message: `${row.poolName} · ${originalDisplayName(row)}`,
      });
      void trashQuery.refetch();
    } catch (error) {
      setNotice({ tone: "error", title: "永久删除失败", message: formatError(error) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleEmptyPool = async (poolId: string, poolName: string, count: number) => {
    if (busyKey) return;
    setBusyKey(`empty:${poolId}`);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "file.purge",
        target: `${poolId}:trash`,
        actionLabel: `清空「${poolName}」的回收站`,
        summary: (
          <>
            将永久删除你在存储池 {poolName} 回收站中的 {count} 个项目，无法恢复。
          </>
        ),
        digest: { pool: poolId },
      });
      if (!authorized) return;
      const removed = await emptyTrash(poolId);
      setNotice({
        tone: "ok",
        title: "回收站已清空",
        message: `${poolName} · 已永久删除 ${removed || count} 项`,
      });
      void trashQuery.refetch();
    } catch (error) {
      setNotice({ tone: "error", title: "清空回收站失败", message: formatError(error) });
    } finally {
      setBusyKey(null);
    }
  };

  const contextMenuItems: ContextMenuItem[] = (() => {
    if (!contextMenu) return [];
    if (!contextMenu.row) {
      return [
        {
          key: "refresh",
          label: "刷新",
          icon: "refresh",
          onSelect: refresh,
        },
      ];
    }
    const row = contextMenu.row;
    const busy = busyKey !== null;
    return [
      {
        key: "restore",
        label: "恢复到原位置",
        icon: "arrow-left",
        disabled: busy,
        onSelect: () => void handleRestore(row),
      },
      {
        key: "copy-path",
        label: "复制原路径",
        icon: "info",
        onSelect: () => {
          const text = `${row.poolName}:/${row.original_path}`;
          void navigator.clipboard
            .writeText(text)
            .then(() => setNotice({ tone: "ok", title: "路径已复制", message: text }))
            .catch(() => setNotice({ tone: "error", title: "复制路径失败", message: text }));
        },
      },
      {
        key: "purge",
        label: "永久删除",
        icon: "trash",
        danger: true,
        separator: true,
        disabled: busy,
        onSelect: () => void handlePurge(row),
      },
    ];
  })();

  return (
    <FileWorkspace activeKey="trash">
      <section
        className="file-pane card"
        onContextMenu={(event) => {
          event.preventDefault();
          setContextMenu({ x: event.clientX, y: event.clientY, row: null });
        }}
      >
        <div className="file-toolbar">
          <span className="file-toolbar__count">共 {rows.length} 项</span>
          <div className="toolbar">
            <button
              type="button"
              className="button button--outline"
              onClick={refresh}
              disabled={trashQuery.isFetching}
            >
              <Icon name="refresh" size={16} />
              {trashQuery.isFetching ? "刷新中…" : "刷新"}
            </button>
          </div>
        </div>

        {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

        {pools.length > 0 && rows.length > 0 ? (
          <div className="selection-bar">
            <span className="selection-bar__count">按存储池清空</span>
            <div className="toolbar">
              {pools.map((pool) => {
                const count = rows.filter((row) => row.poolId === pool.id).length;
                if (count === 0) return null;
                return (
                  <button
                    key={pool.id}
                    type="button"
                    className="button button--outline button--sm"
                    onClick={() => void handleEmptyPool(pool.id, pool.name, count)}
                    disabled={busyKey !== null}
                  >
                    清空 {pool.name}（{count}）
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {poolsQuery.isPending || trashQuery.isPending ? (
          <TableSkeleton rows={5} columns={6} label="正在读取回收站…" />
        ) : isEndpointMissing(poolsQuery.error) || isEndpointMissing(trashQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.trash(pools[0]?.id ?? "<pool-id>")}
            description="回收站接口尚未实现，或当前部署的 Helper 版本过旧。"
            onRetry={refresh}
          />
        ) : poolsQuery.isError ? (
          <ErrorPanel
            error={poolsQuery.error}
            title="无法读取存储池"
            onRetry={() => void poolsQuery.refetch()}
          />
        ) : trashQuery.isError ? (
          <ErrorPanel
            error={trashQuery.error}
            title="无法读取回收站"
            onRetry={() => void trashQuery.refetch()}
          />
        ) : pools.length === 0 ? (
          <EmptyPanel
            icon="storage"
            title="还没有存储池"
            description="创建存储池后，删除的文件才会进入各自存储池的回收站。"
            action={
              <a className="button button--outline" href="#/settings/storage">
                前往存储
              </a>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyPanel
            icon="trash"
            title="回收站是空的"
            description="在文件管理中按 Delete 删除的文件会出现在这里，可恢复或永久删除。"
            action={
              <a className="button button--outline" href={filesHash(null, "")}>
                前往文件管理
              </a>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>原路径</th>
                  <th>存储池</th>
                  <th>删除时间</th>
                  <th className="num">大小</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const name = originalDisplayName(row);
                  const rowBusy =
                    busyKey === `restore:${row.poolId}:${row.trashed_name}` ||
                    busyKey === `purge:${row.poolId}:${row.trashed_name}`;
                  return (
                    <tr
                      key={`${row.poolId}:${row.trashed_name}`}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setContextMenu({ x: event.clientX, y: event.clientY, row });
                      }}
                    >
                      <td>
                        <div className="file-cell">
                          <span
                            className={
                              row.kind === "directory"
                                ? "file-cell__icon file-cell__icon--dir"
                                : "file-cell__icon"
                            }
                          >
                            <Icon
                              name={row.kind === "directory" ? "folder" : "file"}
                              size={16}
                            />
                          </span>
                          <span className="cell-main">{name}</span>
                          <span className="tag">{kindLabel(row.kind)}</span>
                        </div>
                      </td>
                      <td className="cell-wrap mono">
                        /{row.original_path || "（原路径未知）"}
                      </td>
                      <td>{row.poolName}</td>
                      <td className="nowrap">
                        {row.deleted_at ? formatDateTime(row.deleted_at) : "—"}
                      </td>
                      <td className="num">
                        {row.kind === "directory" ? "—" : formatBytes(row.size_bytes)}
                      </td>
                      <td className="actions-col">
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={() => void handleRestore(row)}
                          disabled={busyKey !== null}
                        >
                          恢复
                        </button>
                        <button
                          type="button"
                          className="button button--danger button--sm"
                          onClick={() => void handlePurge(row)}
                          disabled={busyKey !== null}
                          title="永久删除（需要重新认证）"
                        >
                          {rowBusy && busyKey?.startsWith("purge:") ? "删除中…" : "永久删除"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />
    </FileWorkspace>
  );
}
