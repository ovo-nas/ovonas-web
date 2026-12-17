import type { IconName } from "./components/Icon";

/** 已登录后的页面标识。 */
export type PageKey =
  | "home"
  | "files"
  | "recycle"
  | "shares"
  | "docker"
  | "store"
  | "storage"
  | "users"
  | "settings";

export interface NavItem {
  key: PageKey;
  label: string;
  icon: IconName;
  hash: string;
}

/** 侧栏顺序：日常使用频率从上到下，设置固定在底部。 */
export const NAV_ITEMS: NavItem[] = [
  { key: "home", label: "主页", icon: "home", hash: "#/dashboard" },
  { key: "files", label: "文件管理", icon: "files", hash: "#/files" },
  { key: "recycle", label: "回收站", icon: "trash", hash: "#/recycle" },
  { key: "shares", label: "文件共享", icon: "layers", hash: "#/shares" },
  { key: "docker", label: "Docker 管理", icon: "docker", hash: "#/docker" },
  { key: "store", label: "应用商店", icon: "store", hash: "#/store" },
  { key: "storage", label: "存储", icon: "storage", hash: "#/storage" },
  { key: "users", label: "用户", icon: "users", hash: "#/users" },
];

export const SETTINGS_ITEM: NavItem = {
  key: "settings",
  label: "设置",
  icon: "settings",
  hash: "#/settings",
};

export const PAGE_TITLES: Record<PageKey, string> = {
  home: "主页",
  files: "文件管理",
  recycle: "回收站",
  shares: "文件共享",
  docker: "Docker 管理",
  store: "应用商店",
  storage: "存储",
  users: "用户",
  settings: "设置",
};

/* ------------------------------------------------------------------ *
 * 路由
 *
 * hash 形如：
 *   #/storage
 *   #/storage/new
 *   #/storage/<pool-id>
 *   #/storage?task=<task-id>           刷新后继续查看任务
 *   #/storage/new?task=<task-id>       创建任务的进度页
 *   #/files?pool=<pool-id>&path=<相对路径>
 *   #/store/<app-id>
 * 查询参数放在 hash 内，刷新与服务端 SPA 回退都不会丢状态。
 * ------------------------------------------------------------------ */

export type AppRoute =
  | { name: "login" }
  | { name: "home" }
  | { name: "files"; poolId: string | null; path: string }
  | { name: "recycle" }
  | { name: "shares" }
  | { name: "docker" }
  | { name: "store"; appId: string | null }
  | { name: "storage"; poolId: string | null; taskId: string | null }
  | { name: "storage-new"; taskId: string | null }
  | { name: "users" }
  | { name: "settings" }
  | { name: "not-found"; path: string };

/** 解析当前 `window.location.hash`（不带 `#` 也可以）。 */
export function parseRoute(hash: string): AppRoute {
  const raw = hash.replace(/^#/, "");
  const queryIndex = raw.indexOf("?");
  const pathname = (queryIndex >= 0 ? raw.slice(0, queryIndex) : raw) || "/";
  const query = new URLSearchParams(queryIndex >= 0 ? raw.slice(queryIndex + 1) : "");

  const segments = pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  const head = segments[0];
  if (!head) return { name: "home" };

  switch (head) {
    case "login":
      return { name: "login" };
    case "dashboard":
      return { name: "home" };
    case "files":
      return {
        name: "files",
        poolId: query.get("pool") || null,
        path: query.get("path") ?? "",
      };
    case "recycle":
      return { name: "recycle" };
    case "shares":
      return { name: "shares" };
    case "docker":
      return { name: "docker" };
    case "store":
      return { name: "store", appId: segments[1] ?? null };
    case "storage": {
      const taskId = query.get("task") || null;
      if (segments[1] === "new") return { name: "storage-new", taskId };
      return { name: "storage", poolId: segments[1] ?? null, taskId };
    }
    case "users":
      return { name: "users" };
    case "settings":
      return { name: "settings" };
    default:
      return { name: "not-found", path: pathname };
  }
}

/** 路由对应的侧栏高亮项。 */
export function pageOfRoute(route: AppRoute): PageKey | null {
  switch (route.name) {
    case "home":
      return "home";
    case "files":
      return "files";
    case "recycle":
      return "recycle";
    case "shares":
      return "shares";
    case "docker":
      return "docker";
    case "store":
      return "store";
    case "storage":
      return "storage";
    case "storage-new":
      return "storage";
    case "users":
      return "users";
    case "settings":
      return "settings";
    default:
      return null;
  }
}

/** 顶栏标题；详情页给出更具体的一层。 */
export function titleOfRoute(route: AppRoute): string {
  switch (route.name) {
    case "storage":
      return route.poolId ? "存储池详情" : PAGE_TITLES.storage;
    case "storage-new":
      return "创建存储池";
    case "store":
      return route.appId ? "应用详情" : PAGE_TITLES.store;
    default: {
      const page = pageOfRoute(route);
      return page ? PAGE_TITLES[page] : "ovoNAS";
    }
  }
}

/** 文件页 URL；`path` 是相对于池根目录的逻辑路径。 */
export function filesHash(poolId?: string | null, path = ""): string {
  const params = new URLSearchParams();
  if (poolId) params.set("pool", poolId);
  const normalized = path.replace(/^\/+/, "");
  if (normalized) params.set("path", normalized);
  const query = params.toString();
  return `#/files${query ? `?${query}` : ""}`;
}

export function storageHash(poolId?: string | null, taskId?: string | null): string {
  const base = poolId ? `#/storage/${encodeURIComponent(poolId)}` : "#/storage";
  return taskId ? `${base}?task=${encodeURIComponent(taskId)}` : base;
}

/** 创建向导；带 `taskId` 时直接展示该创建任务的进度（刷新可恢复）。 */
export function storageNewHash(taskId?: string | null): string {
  return taskId ? `#/storage/new?task=${encodeURIComponent(taskId)}` : "#/storage/new";
}

export function storeHash(appId?: string | null): string {
  return appId ? `#/store/${encodeURIComponent(appId)}` : "#/store";
}

export function navigate(hash: string): void {
  if (window.location.hash === hash) return;
  window.location.hash = hash;
}
