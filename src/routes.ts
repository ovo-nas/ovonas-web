import type { IconName } from "./components/Icon";

/** 已登录后的页面标识。 */
export type PageKey = "home" | "files" | "docker" | "store" | "storage" | "users" | "settings";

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
  docker: "Docker 管理",
  store: "应用商店",
  storage: "存储",
  users: "用户",
  settings: "设置",
};
