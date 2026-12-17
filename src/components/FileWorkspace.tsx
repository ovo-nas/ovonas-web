import { useState, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { isEndpointMissing, listStoragePools } from "../api/client";
import {
  getDraggedEntries,
  hasDraggedFiles,
  type DraggedEntry,
} from "../lib/fileDrag";
import {
  pinnedFolderKey,
  reorderPinnedFolders,
  usePinnedFolders,
  type PinnedFolder,
} from "../lib/pinned";
import { filesHash } from "../routes";
import { Icon } from "./Icon";

interface FileWorkspaceProps {
  /** "all" | "trash" | "pool:<id>" */
  activeKey: string;
  /** 当前池内路径，用于高亮固定文件夹。 */
  currentPath?: string;
  /** 拖到固定文件夹时执行移动。 */
  onMoveEntries?: (
    entries: DraggedEntry[],
    targetPoolId: string,
    targetDir: string,
  ) => void;
  children: ReactNode;
}

/** 文件管理左侧位置栏 + 右侧内容区。 */
export function FileWorkspace({
  activeKey,
  currentPath = "",
  onMoveEntries,
  children,
}: FileWorkspaceProps) {
  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const pools = poolsQuery.data ?? [];
  const { items: pinned, pin, unpin } = usePinnedFolders();
  const [pinDropActive, setPinDropActive] = useState(false);
  const [moveDropKey, setMoveDropKey] = useState<string | null>(null);
  const [draggingPinKey, setDraggingPinKey] = useState<string | null>(null);
  const [reorderDrop, setReorderDrop] = useState<{
    key: string;
    after: boolean;
  } | null>(null);
  const PIN_DRAG_MIME = "application/x-ovonas-pin";

  const placeClass = (active: boolean) =>
    active ? "file-place file-place--active" : "file-place";

  const handlePinDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setPinDropActive(true);
  };

  const handlePinDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    setPinDropActive(false);
  };

  const handlePinDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setPinDropActive(false);
    setMoveDropKey(null);
    const folders = getDraggedEntries(event).filter(
      (entry) => entry.kind === "directory",
    );
    for (const entry of folders) {
      pin({
        poolId: entry.poolId,
        poolName: entry.poolName ?? "存储池",
        path: entry.path,
        name: entry.name,
      });
    }
  };

  const handlePinnedDragStart = (
    event: ReactDragEvent<HTMLDivElement>,
    folder: PinnedFolder,
  ) => {
    const target = event.target as HTMLElement;
    if (target.closest("button")) {
      event.preventDefault();
      return;
    }
    const key = pinnedFolderKey(folder);
    event.dataTransfer.setData(PIN_DRAG_MIME, key);
    event.dataTransfer.effectAllowed = "move";
    setDraggingPinKey(key);
    setPinDropActive(false);
    const ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.textContent = folder.name;
    document.body.appendChild(ghost);
    event.dataTransfer.setDragImage(ghost, 14, 14);
    window.setTimeout(() => ghost.remove(), 120);
  };

  const handlePinnedDragEnd = () => {
    setDraggingPinKey(null);
    setReorderDrop(null);
  };

  const handlePinnedDragOver = (
    event: ReactDragEvent<HTMLDivElement>,
    folder: PinnedFolder,
  ) => {
    const key = pinnedFolderKey(folder);
    const pinDrag =
      draggingPinKey !== null ||
      Array.from(event.dataTransfer.types).includes(PIN_DRAG_MIME);
    if (pinDrag) {
      if (draggingPinKey === key) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      const rect = event.currentTarget.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      setReorderDrop({ key, after });
      setMoveDropKey(null);
      return;
    }
    if (!onMoveEntries || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setMoveDropKey(key);
    setReorderDrop(null);
  };

  const handlePinnedDragLeave = (
    event: ReactDragEvent<HTMLDivElement>,
    folder: PinnedFolder,
  ) => {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    const key = pinnedFolderKey(folder);
    setMoveDropKey((current) => (current === key ? null : current));
    setReorderDrop((current) => (current?.key === key ? null : current));
  };

  const handlePinnedDrop = (
    event: ReactDragEvent<HTMLDivElement>,
    folder: PinnedFolder,
  ) => {
    const key = pinnedFolderKey(folder);
    const pinDrag =
      draggingPinKey !== null ||
      Array.from(event.dataTransfer.types).includes(PIN_DRAG_MIME);
    if (pinDrag) {
      event.preventDefault();
      event.stopPropagation();
      const draggedKey = event.dataTransfer.getData(PIN_DRAG_MIME) || draggingPinKey;
      const rect = event.currentTarget.getBoundingClientRect();
      const after =
        reorderDrop?.key === key
          ? reorderDrop.after
          : event.clientY > rect.top + rect.height / 2;
      if (draggedKey && draggedKey !== key) {
        reorderPinnedFolders(draggedKey, key, after);
      }
      setDraggingPinKey(null);
      setReorderDrop(null);
      return;
    }
    if (!onMoveEntries || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setMoveDropKey(null);
    setPinDropActive(false);
    const entries = getDraggedEntries(event);
    if (entries.length > 0) {
      onMoveEntries(entries, folder.poolId, folder.path);
    }
  };

  return (
    <div className="file-workspace">
      <aside className="file-sidebar" aria-label="文件位置">
        <div className="file-sidebar__group">
          <p className="file-sidebar__label">常用位置</p>
          <a
            className={placeClass(activeKey === "all")}
            href={filesHash(null, "")}
            aria-current={activeKey === "all" ? "page" : undefined}
          >
            <Icon name="folder" size={16} />
            <span>所有文件夹</span>
          </a>
          <a
            className={placeClass(activeKey === "trash")}
            href="#/recycle"
            aria-current={activeKey === "trash" ? "page" : undefined}
          >
            <Icon name="trash" size={16} />
            <span>回收站</span>
          </a>
        </div>

        <div
          className={
            pinDropActive
              ? "file-sidebar__group file-sidebar__pinned file-sidebar__group--drop"
              : "file-sidebar__group file-sidebar__pinned"
          }
          onDragOver={handlePinDragOver}
          onDragLeave={handlePinDragLeave}
          onDrop={handlePinDrop}
        >
          <p className="file-sidebar__label">固定文件夹</p>
          {pinned.map((folder) => {
            const key = pinnedFolderKey(folder);
            const active =
              activeKey === `pool:${folder.poolId}` && currentPath === folder.path;
            const dropActive = moveDropKey === key;
            const reorderClass =
              reorderDrop?.key === key
                ? reorderDrop.after
                  ? " file-place-row--drop-after"
                  : " file-place-row--drop-before"
                : "";
            return (
              <div
                className={`file-place-row${reorderClass}`}
                key={key}
                draggable
                onDragStart={(event) => handlePinnedDragStart(event, folder)}
                onDragEnd={handlePinnedDragEnd}
                onDragOver={(event) => handlePinnedDragOver(event, folder)}
                onDragLeave={(event) => handlePinnedDragLeave(event, folder)}
                onDrop={(event) => handlePinnedDrop(event, folder)}
              >
                <a
                  className={`${placeClass(active)}${dropActive ? " file-place--drop" : ""}`}
                  href={filesHash(folder.poolId, folder.path)}
                  aria-current={active ? "page" : undefined}
                  title={`${folder.poolName}:/${folder.path}`}
                  draggable={false}
                >
                  <Icon name="folder" size={16} />
                  <span className="file-place__name">{folder.name}</span>
                </a>
                <button
                  type="button"
                  className="file-place__unpin"
                  title="取消固定"
                  aria-label={`取消固定 ${folder.name}`}
                  onClick={() => unpin(key)}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            );
          })}
          {pinned.length === 0 ? (
            <span className="file-sidebar__empty">拖入文件夹固定</span>
          ) : null}
        </div>

        <div className="file-sidebar__group">
          <p className="file-sidebar__label">存储池</p>
          {pools.map((pool) => {
            const active = activeKey === `pool:${pool.id}`;
            return (
              <a
                key={pool.id}
                className={placeClass(active)}
                href={filesHash(pool.id, "")}
                aria-current={active ? "page" : undefined}
                title={pool.mount_path}
              >
                <Icon name="storage" size={16} />
                <span className="file-place__name">{pool.name}</span>
              </a>
            );
          })}
          {poolsQuery.isPending ? (
            <span className="file-sidebar__empty">加载中…</span>
          ) : null}
          {!poolsQuery.isPending && pools.length === 0 ? (
            <span className="file-sidebar__empty">暂无存储池</span>
          ) : null}
        </div>
      </aside>
      <div className="file-main">{children}</div>
    </div>
  );
}
