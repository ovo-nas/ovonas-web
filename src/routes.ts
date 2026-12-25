import type { IconName } from "./components/Icon";

/** 已登录后的页面标识。 */
export type PageKey =
  | "home"
  | "files"
  | "recycle"
  | "shares"
  | "containers"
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
  { key: "shares", label: "文件共享", icon: "layers", hash: "#/shares" },
  { key: "containers", label: "容器管理", icon: "containers", hash: "#/containers" },
  { key: "store", label: "应用商店", icon: "store", hash: "#/store" },
];

export const SETTINGS_ITEM: NavItem = {
  key: "settings",
  label: "设置",
  icon: "settings",
  hash: "#/settings/about",
};

export const PAGE_TITLES: Record<PageKey, string> = {
  home: "主页",
  files: "文件管理",
  recycle: "回收站",
  shares: "文件共享",
  containers: "容器管理",
  store: "应用商店",
  storage: "存储",
  users: "用户",
  settings: "设置",
};

export type SettingsSection = "about" | "system" | "logs" | "users" | "storage";

export type ContainerTab =
  | "overview"
  | "containers"
  | "compose"
  | "images"
  | "registry"
  | "networks";

export const CONTAINER_TABS: ContainerTab[] = [
  "overview",
  "containers",
  "compose",
  "images",
  "registry",
  "networks",
];

export function containersHash(tab: ContainerTab = "overview"): string {
  return `#/containers/${tab}`;
}

/* ------------------------------------------------------------------ *
 * 路由
 *
 * hash 形如：
 *   #/settings/about
 *   #/settings/logs
 *   #/settings/users
 *   #/settings/storage
 *   #/settings/storage/<pool-id>?task=<task-id>
 *   #/settings/storage/new?task=<task-id>
 *   #/files?pool=<pool-id>&path=<相对路径>
 *   #/store/<app-id>
 * 查询参数放在 hash 内，刷新与服务端 SPA 回退都不会丢状态。
 * 旧地址 #/storage、#/users 继续解析到设置对应子页。
 * ------------------------------------------------------------------ */

export type AppRoute =
  | { name: "login" }
  | { name: "home" }
  | { name: "files"; poolId: string | null; path: string }
  | { name: "recycle" }
  | { name: "shares" }
  | { name: "containers"; tab: ContainerTab }
  | { name: "store"; appId: string | null }
  | {
      name: "settings";
      section: SettingsSection;
      poolId: string | null;
      taskId: string | null;
      storageNew: boolean;
    }
  | { name: "not-found"; path: string };

function settingsRoute(
  section: SettingsSection,
  options: {
    poolId?: string | null;
    taskId?: string | null;
    storageNew?: boolean;
  } = {},
): AppRoute {
  return {
    name: "settings",
    section,
    poolId: options.poolId ?? null,
    taskId: options.taskId ?? null,
    storageNew: options.storageNew ?? false,
  };
}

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
    case "files": {
      const path = query.get("path") ?? "";
      // 统一文件根只展示文件夹；不允许把存储池根目录作为独立挂载页打开。
      return {
        name: "files",
        poolId: path ? query.get("pool") || null : null,
        path,
      };
    }
    case "recycle":
      return { name: "recycle" };
    case "shares":
      return { name: "shares" };
    case "containers":
    case "docker": { // 兼容旧书签：#/docker → #/containers/overview
      const candidate = segments[1] as ContainerTab | undefined;
      const tab = candidate && CONTAINER_TABS.includes(candidate) ? candidate : "overview";
      return { name: "containers", tab };
    }
    case "store":
      return { name: "store", appId: segments[1] ?? null };
    case "storage": {
      const taskId = query.get("task") || null;
      if (segments[1] === "new") {
        return settingsRoute("storage", { taskId, storageNew: true });
      }
      return settingsRoute("storage", { poolId: segments[1] ?? null, taskId });
    }
    case "users":
      return settingsRoute("users");
    case "settings": {
      const sub = segments[1] ?? "about";
      if (sub === "about") return settingsRoute("about");
      if (sub === "system") return settingsRoute("system");
      if (sub === "logs") return settingsRoute("logs");
      if (sub === "users") return settingsRoute("users");
      if (sub === "storage") {
        const taskId = query.get("task") || null;
        if (segments[2] === "new") {
          return settingsRoute("storage", { taskId, storageNew: true });
        }
        return settingsRoute("storage", {
          poolId: segments[2] ?? null,
          taskId,
        });
      }
      return { name: "not-found", path: pathname };
    }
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
    case "recycle":
      return "files";
    case "shares":
      return "shares";
    case "containers":
      return "containers";
    case "store":
      return "store";
    case "settings":
      return "settings";
    default:
      return null;
  }
}

/** 顶栏标题；商店详情给出更具体的一层。 */
export function titleOfRoute(route: AppRoute): string {
  switch (route.name) {
    case "recycle":
      return "回收站";
    case "store":
      return route.appId ? "应用详情" : PAGE_TITLES.store;
    case "settings":
      return "设置";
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

/** 设置子页 URL。 */
export function settingsHash(section: SettingsSection): string {
  return `#/settings/${section}`;
}

export function storageHash(poolId?: string | null, taskId?: string | null): string {
  const base = poolId
    ? `#/settings/storage/${encodeURIComponent(poolId)}`
    : "#/settings/storage";
  return taskId ? `${base}?task=${encodeURIComponent(taskId)}` : base;
}

/** 创建向导。 */
export function storageNewHash(taskId?: string | null): string {
  return taskId
    ? `#/settings/storage/new?task=${encodeURIComponent(taskId)}`
    : "#/settings/storage/new";
}

export function storeHash(appId?: string | null): string {
  return appId ? `#/store/${encodeURIComponent(appId)}` : "#/store";
}

export function navigate(hash: string): void {
  if (window.location.hash === hash) return;
  window.location.hash = hash;
}
