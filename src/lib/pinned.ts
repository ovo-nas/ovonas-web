import { useEffect, useState } from "react";

const STORAGE_KEY = "ovonas.pinnedFolders.v1";
const CHANGE_EVENT = "ovonas-pinned-folders-change";

export interface PinnedFolder {
  poolId: string;
  poolName: string;
  path: string;
  name: string;
  addedAt: number;
}

export function pinnedFolderKey(folder: Pick<PinnedFolder, "poolId" | "path">): string {
  return `${folder.poolId}:${folder.path}`;
}

function normalize(list: unknown): PinnedFolder[] {
  if (!Array.isArray(list)) return [];
  const result: PinnedFolder[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Partial<PinnedFolder>;
    if (
      typeof item.poolId !== "string" ||
      typeof item.path !== "string" ||
      typeof item.name !== "string"
    ) {
      continue;
    }
    const key = pinnedFolderKey({ poolId: item.poolId, path: item.path });
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      poolId: item.poolId,
      poolName: typeof item.poolName === "string" ? item.poolName : "存储池",
      path: item.path,
      name: item.name,
      addedAt: typeof item.addedAt === "number" ? item.addedAt : 0,
    });
  }
  return result;
}

export function readPinnedFolders(): PinnedFolder[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function writePinnedFolders(list: PinnedFolder[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 存储不可用时仍然尝试通知当前页面刷新。
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function pinFolder(folder: Omit<PinnedFolder, "addedAt">): void {
  const list = readPinnedFolders();
  const key = pinnedFolderKey(folder);
  const existing = list.find((item) => pinnedFolderKey(item) === key);
  if (existing) {
    existing.poolName = folder.poolName;
    existing.name = folder.name;
  } else {
    list.push({ ...folder, addedAt: Date.now() });
  }
  writePinnedFolders(list);
}

export function reorderPinnedFolders(
  draggedKey: string,
  targetKey: string,
  placeAfter: boolean,
): void {
  if (draggedKey === targetKey) return;
  const list = readPinnedFolders();
  const fromIndex = list.findIndex((item) => pinnedFolderKey(item) === draggedKey);
  if (fromIndex < 0) return;
  const [moved] = list.splice(fromIndex, 1);
  if (!moved) return;
  const targetIndex = list.findIndex((item) => pinnedFolderKey(item) === targetKey);
  if (targetIndex < 0) {
    list.push(moved);
  } else {
    list.splice(placeAfter ? targetIndex + 1 : targetIndex, 0, moved);
  }
  writePinnedFolders(list);
}

export function unpinFolder(key: string): void {
  writePinnedFolders(readPinnedFolders().filter((item) => pinnedFolderKey(item) !== key));
}

export function usePinnedFolders() {
  const [items, setItems] = useState<PinnedFolder[]>(() =>
    typeof window === "undefined" ? [] : readPinnedFolders(),
  );

  useEffect(() => {
    const update = () => setItems(readPinnedFolders());
    window.addEventListener(CHANGE_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(CHANGE_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);

  return {
    items,
    pin: pinFolder,
    unpin: unpinFolder,
  };
}
