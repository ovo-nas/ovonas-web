import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { isEndpointMissing, listStoragePools } from "../api/client";
import { Icon } from "./Icon";
import { filesHash } from "../routes";

interface FileWorkspaceProps {
  /** "all" | "trash" | "pool:<id>" */
  activeKey: string;
  children: ReactNode;
}

/** 文件管理左侧位置栏 + 右侧内容区。 */
export function FileWorkspace({ activeKey, children }: FileWorkspaceProps) {
  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const pools = poolsQuery.data ?? [];

  const placeClass = (active: boolean) =>
    active ? "file-place file-place--active" : "file-place";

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
