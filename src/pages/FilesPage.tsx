import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  createDirectory,
  createFileTask,
  deleteFile,
  getTask,
  isEndpointMissing,
  listFiles,
  listStoragePools,
  purgeFile,
  purgeFiles,
  renameFile,
  restoreTrash,
  taskIdOf,
  uploadFiles,
} from "../api/client";
import { ENDPOINTS, type FileEntry } from "../api/endpoints";
import { ContextMenu, type ContextMenuItem } from "../components/ContextMenu";
import { Modal } from "../components/Modal";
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
import { Select } from "../components/Select";
import { useTaskTips } from "../components/TaskTipsProvider";
import { useUndo } from "../components/UndoProvider";
import {
  clearDraggedEntries,
  getDraggedEntries,
  hasDraggedFiles,
  setDraggedEntries,
  type DraggedEntry,
} from "../lib/fileDrag";
import { formatBytes, formatDateTime } from "../lib/format";
import {
  pinnedFolderKey,
  usePinnedFolders,
} from "../lib/pinned";
import { filesHash, storageHash } from "../routes";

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

function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const ac = a[index]?.codePointAt(0);
    const bc = b[index]?.codePointAt(0);
    if (ac === undefined && bc === undefined) return 0;
    if (ac === undefined) return -1;
    if (bc === undefined) return 1;
    if (ac !== bc) return ac - bc;
  }
  return 0;
}

const TERMINAL_TASK_STATUS = new Set(["succeeded", "failed", "cancelled", "interrupted"]);

async function waitForTaskTerminal(taskId: string): Promise<string> {
  // 最多等待 10 分钟；瞬时网络错误最多重试 3 次，避免撤销半途失败。
  const deadline = Date.now() + 10 * 60 * 1000;
  for (;;) {
    let task = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        task = await getTask(taskId);
        break;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => window.setTimeout(resolve, 400));
      }
    }
    if (!task) throw lastError ?? new ApiError(0, "network.unreachable", "无法读取任务状态");
    if (TERMINAL_TASK_STATUS.has(task.status)) return task.status;
    if (Date.now() >= deadline) {
      throw new ApiError(0, "task.timeout", "等待后台任务超时，请检查任务状态");
    }
    await new Promise((resolve) => window.setTimeout(resolve, 500));
  }
}

function trashedNameFrom(trashedTo: string): string {
  const parts = trashedTo.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

interface TransferUndoRecord {
  taskId: string;
  mode: "copy" | "move";
  sourcePoolId: string;
  sourcePath: string;
  destinationPoolId: string;
  destination: string;
}

export function FilesPage({ poolId, path }: FilesPageProps) {
  const { requestReauth } = useReauth();
  const { pushUndo } = useUndo();
  const { trackTask } = useTaskTips();
  const { items: pinnedFolders, pin: pinFolderItem, unpin: unpinFolderItem } = usePinnedFolders();
  const currentPath = normalizePath(path);
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [uploading, setUploading] = useState(false);

  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderPoolId, setFolderPoolId] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const lastClickedIndex = useRef<number | null>(null);
  const [clipboard, setClipboard] = useState<{
    mode: "copy" | "move";
    items: { poolId: string; sourcePath: string; name: string }[];
  } | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entry: FileEntryWithPool | null;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<FileEntryWithPool | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);

  const [transferTarget, setTransferTarget] = useState<FileEntryWithPool | null>(null);
  const [transferPoolId, setTransferPoolId] = useState("");
  const [transferOperation, setTransferOperation] = useState<"copy" | "move">("copy");
  const [transferDest, setTransferDest] = useState("");
  const [transferOverwrite, setTransferOverwrite] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);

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
              // 统一根目录只展示文件夹；文件必须放进文件夹内管理。
              if (entry.kind !== "directory") continue;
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

  const entryKey = (entry: FileEntryWithPool): string =>
    `${entryPoolId(entry)}:${entryPath(entry)}`;

  const selectedEntries = entries.filter((entry) => selected.has(entryKey(entry)));
  const allSelected =
    entries.length > 0 && entries.every((entry) => selected.has(entryKey(entry)));

  useEffect(() => {
    setSelected(new Set());
    lastClickedIndex.current = null;
    setNotice(null);
  }, [poolId, currentPath]);

  const toggleSelect = (entry: FileEntryWithPool) => {
    const key = entryKey(entry);
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(entries.map(entryKey)));
    }
  };

  const handleRowClick = (
    event: ReactMouseEvent<HTMLTableRowElement>,
    entry: FileEntryWithPool,
    index: number,
  ) => {
    const target = event.target as HTMLElement;
    const interactive = Boolean(target.closest("a, button, input, label"));
    const modified = event.ctrlKey || event.metaKey || event.shiftKey;
    if (interactive && !modified) return;
    if (interactive) event.preventDefault();

    const key = entryKey(entry);
    if (event.shiftKey && lastClickedIndex.current !== null) {
      const start = Math.min(lastClickedIndex.current, index);
      const end = Math.max(lastClickedIndex.current, index);
      setSelected(new Set(entries.slice(start, end + 1).map(entryKey)));
    } else if (event.ctrlKey || event.metaKey) {
      toggleSelect(entry);
    } else {
      setSelected(new Set([key]));
    }
    lastClickedIndex.current = index;
  };

  const handleUpload = async (files: File[]) => {
    const targetPool = poolId ?? "";
    if (!targetPool || files.length === 0) return;
    const targetPath = currentPath;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploading(true);
    setNotice(null);
    const uploadedNames: string[] = [];
    const registerUploadUndo = () => {
      if (uploadedNames.length === 0) return;
      const names = [...uploadedNames];
      uploadedNames.length = 0;
      pushUndo({
        label: `上传 ${names.length} 个文件`,
        run: async () => {
          for (const name of names) {
            await deleteFile(targetPool, joinPath(targetPath, name));
          }
        },
      });
    };
    try {
      // 逐个上传，避免一次并发把 Helper 的 I/O 队列打满。
      for (const file of files) {
        if (controller.signal.aborted) break;
        await uploadFiles(targetPool, targetPath, [file], controller.signal);
        uploadedNames.push(file.name);
      }
      if (controller.signal.aborted) {
        const hadUploaded = uploadedNames.length > 0;
        registerUploadUndo();
        if (hadUploaded) void listingQuery.refetch();
        setNotice({ tone: "info", title: "上传已取消", message: "已上传的部分文件保留，可通过撤销移除。" });
        return;
      }
      registerUploadUndo();
      setNotice({
        tone: "ok",
        title: `已上传 ${files.length} 个文件`,
        message: `${poolNameById(targetPool)} · ${files.map((file) => file.name).join("、")}`,
      });
      void listingQuery.refetch();
    } catch (error) {
      const hadUploaded = uploadedNames.length > 0;
      registerUploadUndo();
      if (hadUploaded || controller.signal.aborted) {
        void listingQuery.refetch();
      }
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        setNotice({ tone: "info", title: "上传已取消", message: "已上传的部分文件保留，可通过撤销移除。" });
      } else if (isEndpointMissing(error)) {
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
      uploadAbortRef.current = null;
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
      const parent = poolId ? currentPath : "";
      const createdPath = joinPath(parent, name);
      await createDirectory(targetPool, parent, name);
      pushUndo({
        label: `新建文件夹「${name}」`,
        run: async () => {
          await deleteFile(targetPool, createdPath);
        },
      });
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

  const formatFileError = (error: unknown): string => {
    if (error instanceof ApiError) return `${error.message}（${error.code}）`;
    return "请求失败，请稍后重试。";
  };

  const copyEntries = (targets: FileEntryWithPool[], mode: "copy" | "move") => {
    if (targets.length === 0) return;
    const items = targets.map((entry) => ({
      poolId: entryPoolId(entry),
      sourcePath: entryPath(entry),
      name: entry.name,
    }));
    setClipboard({ mode, items });
    if (mode === "move") {
      setSelected(new Set());
      lastClickedIndex.current = null;
    }
  };

  const copySelected = (mode: "copy" | "move") => {
    copyEntries(selectedEntries, mode);
  };

  const deleteEntries = async (targets: FileEntryWithPool[]) => {
    if (targets.length === 0 || batchBusy) return;
    const active = targets.filter((entry) => Boolean(entryPoolId(entry)));
    if (active.length === 0) return;
    setBatchBusy(true);
    setNotice(null);
    let deleted = 0;
    let firstError: unknown = null;
    const restoreItems: { poolId: string; trashedName: string }[] = [];
    for (const entry of active) {
      const targetPool = entryPoolId(entry);
      const fullPath = entryPath(entry);
      try {
        const result = await deleteFile(targetPool, fullPath);
        const trashedName = trashedNameFrom(result.trashed_to);
        if (trashedName) restoreItems.push({ poolId: targetPool, trashedName });
        deleted += 1;
      } catch (error) {
        if (firstError === null) firstError = error;
      }
    }
    if (restoreItems.length > 0) {
      pushUndo({
        label: `删除 ${restoreItems.length} 项`,
        run: async () => {
          for (const item of restoreItems) {
            await restoreTrash(item.poolId, item.trashedName);
          }
        },
      });
    }
    setSelected((previous) => {
      const next = new Set(previous);
      for (const entry of active) next.delete(entryKey(entry));
      return next;
    });
    void listingQuery.refetch();
    if (firstError !== null && deleted === 0) {
      setNotice({ tone: "error", title: "删除失败", message: formatFileError(firstError) });
    } else if (firstError !== null) {
      setNotice({
        tone: "warn",
        title: `已删除 ${deleted} 项，部分失败`,
        message: formatFileError(firstError),
      });
    } else {
      setNotice({
        tone: "ok",
        title: "已移入回收站",
        message: `${deleted} 项已删除，可在「回收站」中恢复或永久删除。`,
      });
    }
    setBatchBusy(false);
  };

  const permanentDeleteEntry = async (entry: FileEntryWithPool) => {
    const targetPool = entryPoolId(entry);
    if (!targetPool || batchBusy) return;
    const fullPath = entryPath(entry);
    setBatchBusy(true);
    setNotice(null);
    try {
      const authorized = await requestReauth({
        op: "file.purge",
        target: `${targetPool}:${fullPath}`,
        actionLabel: `永久删除「${entry.name}」`,
        summary: (
          <>
            池 {poolNameById(targetPool)} · /{fullPath}
            <br />
            删除后无法恢复。
          </>
        ),
        digest: { pool: targetPool, path: fullPath },
      });
      if (!authorized) return;
      await purgeFile(targetPool, fullPath);
      setSelected((previous) => {
        const next = new Set(previous);
        next.delete(entryKey(entry));
        return next;
      });
      setNotice({
        tone: "ok",
        title: "已永久删除",
        message: `/${fullPath} 已直接删除，未进入回收站。`,
      });
      void listingQuery.refetch();
    } catch (error) {
      setNotice({
        tone: "error",
        title: "永久删除失败",
        message: formatFileError(error),
      });
    } finally {
      setBatchBusy(false);
    }
  };

  const permanentDeleteTargets = async (targets: FileEntryWithPool[]) => {
    if (targets.length === 0 || batchBusy) return;
    if (targets.length === 1) {
      const [only] = targets;
      if (only) await permanentDeleteEntry(only);
      return;
    }
    const items = targets
      .map((entry) => ({ poolId: entryPoolId(entry), path: entryPath(entry) }))
      .filter((item) => Boolean(item.poolId && item.path));
    if (items.length === 0) return;
    setBatchBusy(true);
    setNotice(null);
    try {
      const sorted = [...items].sort(
        (left, right) =>
          compareCodePoints(left.poolId, right.poolId) ||
          compareCodePoints(left.path, right.path),
      );
      const plan = {
        items: sorted.map((item) => ({ pool: item.poolId, path: item.path })),
      };
      const authorized = await requestReauth({
        op: "file.purge",
        target: "batch:file.purge",
        actionLabel: `永久删除 ${items.length} 项`,
        summary: "删除后无法恢复。",
        digest: plan,
      });
      if (!authorized) return;
      await purgeFiles(items);
      setSelected((previous) => {
        const next = new Set(previous);
        for (const entry of targets) next.delete(entryKey(entry));
        return next;
      });
      setNotice({
        tone: "ok",
        title: "已永久删除",
        message: `${items.length} 项已直接删除，未进入回收站。`,
      });
      void listingQuery.refetch();
    } catch (error) {
      setNotice({
        tone: "error",
        title: "永久删除失败",
        message: formatFileError(error),
      });
    } finally {
      setBatchBusy(false);
    }
  };

  const permanentDeleteSelected = async () => {
    await permanentDeleteTargets(selectedEntries);
  };

  const registerTransferUndo = (
    records: TransferUndoRecord[],
    mode: "copy" | "move",
    labelPrefix?: string,
  ) => {
    if (records.length === 0) return;
    pushUndo({
      label: `${labelPrefix ?? (mode === "move" ? "剪切" : "复制")} ${records.length} 项`,
      run: async () => {
        for (const record of records) {
          const originalStatus = await waitForTaskTerminal(record.taskId);
          if (originalStatus !== "succeeded") continue;
          if (record.mode === "copy") {
            try {
              await deleteFile(record.destinationPoolId, record.destination);
            } catch (error) {
              // 重试撤销时目标可能已被上一次成功删除，跳过即可。
              if (
                error instanceof ApiError &&
                (error.code === "file.not_found" || error.code === "resource.not_found")
              ) {
                continue;
              }
              throw error;
            }
          } else {
            const reference = await createFileTask(record.destinationPoolId, {
              operation: "move",
              source: record.destination,
              destination: record.sourcePath,
              destination_pool_id: record.sourcePoolId,
              overwrite: false,
            });
            const inverseTaskId = taskIdOf(reference);
            if (inverseTaskId) {
              const inverseStatus = await waitForTaskTerminal(inverseTaskId);
              if (inverseStatus !== "succeeded") {
                // 若源文件已不存在，说明该条移动在上一次失败前已经撤销成功。
                const failedTask = await getTask(inverseTaskId);
                if (failedTask.error?.code === "file.not_found") continue;
                throw new ApiError(
                  0,
                  "undo.failed",
                  `撤销移动失败（${inverseStatus}）`,
                );
              }
            }
          }
        }
      },
    });
  };

  const moveDraggedEntries = async (
    dragged: DraggedEntry[],
    targetPoolId: string,
    targetDir: string,
  ) => {
    if (dragged.length === 0 || batchBusy) return;
    setBatchBusy(true);
    setNotice(null);
    const normalizedTarget = normalizePath(targetDir);
    const records: TransferUndoRecord[] = [];
    let moved = 0;
    let firstError: unknown = null;
    for (const item of dragged) {
      if (!item.poolId) continue;
      const destination = joinPath(normalizedTarget, item.name);
      if (item.poolId === targetPoolId && destination === item.path) continue;
      if (
        item.kind === "directory" &&
        item.poolId === targetPoolId &&
        (normalizedTarget === item.path ||
          normalizedTarget.startsWith(`${item.path}/`))
      ) {
        if (firstError === null) {
          firstError = new ApiError(
            0,
            "validation.failed",
            "不能把文件夹移动到它自己内部",
          );
        }
        continue;
      }
      try {
        const reference = await createFileTask(item.poolId, {
          operation: "move",
          source: item.path,
          destination,
          destination_pool_id: targetPoolId,
          overwrite: false,
        });
        const taskId = taskIdOf(reference);
        if (taskId) {
          trackTask(taskId);
          records.push({
            taskId,
            mode: "move",
            sourcePoolId: item.poolId,
            sourcePath: item.path,
            destinationPoolId: targetPoolId,
            destination,
          });
        }
        moved += 1;
      } catch (error) {
        if (firstError === null) firstError = error;
      }
    }
    if (records.length > 0) registerTransferUndo(records, "move", "移动");
    if (firstError !== null && moved === 0) {
      setNotice({ tone: "error", title: "移动失败", message: formatFileError(firstError) });
    } else if (firstError !== null) {
      setNotice({
        tone: "warn",
        title: `已提交 ${moved} 个移动任务，部分失败`,
        message: formatFileError(firstError),
      });
    } else if (moved > 0) {
      setSelected(new Set());
      void listingQuery.refetch();
    }
    setBatchBusy(false);
  };

  const pasteClipboard = async () => {
    if (!clipboard || batchBusy) return;
    if (!poolId) {
      setNotice({
        tone: "info",
        title: "请先进入文件夹",
        message: "进入目标文件夹后再按 Ctrl+V 粘贴。",
      });
      return;
    }
    setBatchBusy(true);
    setNotice(null);
    let submitted = 0;
    let firstError: unknown = null;
    let firstTask: string | null = null;
    const undoRecords: TransferUndoRecord[] = [];
    for (const item of clipboard.items) {
      const destination = joinPath(currentPath, item.name);
      if (item.poolId === poolId && destination === item.sourcePath) {
        setNotice({
          tone: "warn",
          title: "已在目标位置",
          message: `/${destination} 与源路径相同，已跳过。`,
        });
        continue;
      }
      try {
        const reference = await createFileTask(item.poolId, {
          operation: clipboard.mode,
          source: item.sourcePath,
          destination,
          destination_pool_id: poolId,
          overwrite: false,
        });
        const taskId = taskIdOf(reference);
        if (taskId) {
          if (!firstTask) firstTask = taskId;
          undoRecords.push({
            taskId,
            mode: clipboard.mode,
            sourcePoolId: item.poolId,
            sourcePath: item.sourcePath,
            destinationPoolId: poolId,
            destination,
          });
        }
        submitted += 1;
      } catch (error) {
        if (firstError === null) firstError = error;
      }
    }
    if (firstTask) trackTask(firstTask);
    if (undoRecords.length > 0) registerTransferUndo(undoRecords, clipboard.mode);
    if (firstError !== null && submitted === 0) {
      setNotice({ tone: "error", title: "粘贴失败", message: formatFileError(firstError) });
    } else if (firstError !== null) {
      setNotice({
        tone: "warn",
        title: `已提交 ${submitted} 个任务，部分失败`,
        message: formatFileError(firstError),
      });
    } else if (submitted > 0) {
      if (clipboard.mode === "move") setClipboard(null);
      void listingQuery.refetch();
    }
    setBatchBusy(false);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isCheckboxOrButton =
        target instanceof HTMLInputElement &&
        ["checkbox", "radio", "button", "submit", "file"].includes(target.type);
      if (
        target &&
        !isCheckboxOrButton &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector(".modal-overlay")) return;
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (modifier && key === "a") {
        event.preventDefault();
        setSelected(new Set(entries.map(entryKey)));
        return;
      }
      if (modifier && key === "c") {
        if (selectedEntries.length === 0) return;
        event.preventDefault();
        copySelected("copy");
        return;
      }
      if (modifier && key === "x") {
        if (selectedEntries.length === 0) return;
        event.preventDefault();
        copySelected("move");
        return;
      }
      if (modifier && key === "v") {
        if (!clipboard) return;
        event.preventDefault();
        void pasteClipboard();
        return;
      }
      if (event.key === "Delete") {
        if (selectedEntries.length === 0) return;
        event.preventDefault();
        if (event.shiftKey) {
          void permanentDeleteSelected();
        } else {
          void deleteEntries(selectedEntries);
        }
        return;
      }
      if (event.key === "Escape") {
        setSelected(new Set());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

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
      if (nextTaskId) {
        registerTransferUndo(
          [
            {
              taskId: nextTaskId,
              mode: transferOperation,
              sourcePoolId: targetPool,
              sourcePath: source,
              destinationPoolId: targetPool,
              destination,
            },
          ],
          transferOperation,
        );
      }
      setTransferTarget(null);
      if (nextTaskId) {
        trackTask(nextTaskId);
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
    if (!poolId) {
      setNotice({
        tone: "info",
        title: "请先进入文件夹",
        message: "文件只能上传到文件夹内，根目录只展示文件夹。",
      });
      return;
    }
    uploadInput.current?.click();
  };

  const downloadEntry = (entry: FileEntryWithPool) => {
    const targetPool = entryPoolId(entry);
    if (!targetPool) return;
    const fullPath = entryPath(entry);
    const link = document.createElement("a");
    link.href = `/api/v1${ENDPOINTS.fileContent(targetPool, fullPath)}`;
    link.download = entry.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const openEntry = (entry: FileEntryWithPool) => {
    const targetPool = entryPoolId(entry);
    if (!targetPool) return;
    if (entry.kind === "directory") {
      window.location.hash = filesHash(targetPool, entryPath(entry));
    } else if (entry.kind === "file") {
      downloadEntry(entry);
    }
  };

  const copyEntryPath = async (entry: FileEntryWithPool) => {
    const targetPool = entryPoolId(entry);
    const text = `${poolNameById(targetPool)}:/${entryPath(entry)}`;
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ tone: "ok", title: "路径已复制", message: text });
    } catch {
      setNotice({ tone: "error", title: "复制路径失败", message: text });
    }
  };

  const openRename = (entry: FileEntryWithPool) => {
    setRenameTarget(entry);
    setRenameName(entry.name);
    setNotice(null);
  };

  const handleRename = async () => {
    if (!renameTarget || renameBusy) return;
    const targetPool = entryPoolId(renameTarget);
    if (!targetPool) return;
    const name = renameName.trim();
    if (!name || name === "." || name === ".." || name.includes("/")) {
      setNotice({ tone: "error", title: "名称不合法", message: "名称不能为空，也不能包含 /" });
      return;
    }
    const oldPath = entryPath(renameTarget);
    const destination = joinPath(parentPath(oldPath), name);
    if (destination === oldPath) {
      setRenameTarget(null);
      return;
    }
    setRenameBusy(true);
    setNotice(null);
    try {
      await renameFile(targetPool, oldPath, destination);
      pushUndo({
        label: `重命名「${renameTarget.name}」`,
        run: async () => {
          await renameFile(targetPool, destination, oldPath);
        },
      });
      setRenameTarget(null);
      setNotice({
        tone: "ok",
        title: "已重命名",
        message: `/${destination}`,
      });
      void listingQuery.refetch();
    } catch (error) {
      setNotice({
        tone: "error",
        title: "重命名失败",
        message: formatFileError(error),
      });
    } finally {
      setRenameBusy(false);
    }
  };

  const handleRowDragStart = (
    event: ReactDragEvent<HTMLTableRowElement>,
    entry: FileEntryWithPool,
    index: number,
  ) => {
    const target = event.target as HTMLElement;
    if (target.closest("button, input, label")) {
      event.preventDefault();
      return;
    }
    const key = entryKey(entry);
    let targets: FileEntryWithPool[];
    if (selected.has(key) && selectedEntries.length > 0) {
      targets = selectedEntries;
    } else {
      targets = [entry];
      setSelected(new Set([key]));
      lastClickedIndex.current = index;
    }
    setDraggedEntries(
      event,
      targets.map((item) => ({
        poolId: entryPoolId(item),
        poolName: poolNameById(entryPoolId(item)),
        path: entryPath(item),
        name: item.name,
        kind: item.kind,
      })),
    );
    const ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.textContent =
      targets.length > 1
        ? `${targets[0]?.name ?? entry.name} 等 ${targets.length} 项`
        : entry.name;
    document.body.appendChild(ghost);
    event.dataTransfer.setDragImage(ghost, 14, 14);
    window.setTimeout(() => ghost.remove(), 120);
  };

  const handleRowDragOver = (
    event: ReactDragEvent<HTMLTableRowElement>,
    entry: FileEntryWithPool,
  ) => {
    if (entry.kind !== "directory" || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setDragOverKey(entryKey(entry));
  };

  const handleRowDragLeave = (entry: FileEntryWithPool) => {
    const key = entryKey(entry);
    setDragOverKey((current) => (current === key ? null : current));
  };

  const handleRowDrop = (
    event: ReactDragEvent<HTMLTableRowElement>,
    entry: FileEntryWithPool,
  ) => {
    if (entry.kind !== "directory") return;
    event.preventDefault();
    event.stopPropagation();
    setDragOverKey(null);
    const dragged = getDraggedEntries(event);
    if (dragged.length === 0) return;
    void moveDraggedEntries(dragged, entryPoolId(entry), entryPath(entry));
  };

  const handleMarqueeStart = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("tr, thead, button, input, a, label")) return;
    const container = tableWrapRef.current;
    if (!container) return;
    event.preventDefault();
    const bounds = container.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const additive = event.ctrlKey || event.metaKey;
    document.body.classList.add("marquee-selecting");
    setMarquee({ startX, startY, currentX: startX, currentY: startY });

    const onMove = (moveEvent: MouseEvent) => {
      setMarquee({
        startX,
        startY,
        currentX: Math.min(Math.max(moveEvent.clientX, bounds.left), bounds.right),
        currentY: Math.min(Math.max(moveEvent.clientY, bounds.top), bounds.bottom),
      });
    };
    const onUp = (upEvent: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.classList.remove("marquee-selecting");
      setMarquee(null);
      const endX = Math.min(Math.max(upEvent.clientX, bounds.left), bounds.right);
      const endY = Math.min(Math.max(upEvent.clientY, bounds.top), bounds.bottom);
      const left = Math.min(startX, endX);
      const right = Math.max(startX, endX);
      const top = Math.min(startY, endY);
      const bottom = Math.max(startY, endY);
      if (right - left < 4 && bottom - top < 4) {
        if (!additive) setSelected(new Set());
        return;
      }
      const keys: string[] = [];
      container
        .querySelectorAll<HTMLTableRowElement>("tr[data-entry-key]")
        .forEach((row) => {
          const box = row.getBoundingClientRect();
          const intersects =
            box.left < right &&
            box.right > left &&
            box.top < bottom &&
            box.bottom > top;
          if (intersects && row.dataset.entryKey) keys.push(row.dataset.entryKey);
        });
      setSelected((previous) => {
        const next = additive ? new Set(previous) : new Set<string>();
        for (const key of keys) next.add(key);
        return next;
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleRowDoubleClick = (
    event: ReactMouseEvent<HTMLTableRowElement>,
    entry: FileEntryWithPool,
  ) => {
    const target = event.target as HTMLElement;
    if (target.closest("a, button, input, label")) return;
    openEntry(entry);
  };

  const handleRowContextMenu = (
    event: ReactMouseEvent<HTMLTableRowElement>,
    entry: FileEntryWithPool,
    index: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const key = entryKey(entry);
    if (!selected.has(key)) {
      setSelected(new Set([key]));
      lastClickedIndex.current = index;
    }
    setContextMenu({ x: event.clientX, y: event.clientY, entry });
  };

  const handleBackgroundContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY, entry: null });
  };

  const buildContextMenuItems = (): ContextMenuItem[] => {
    if (!contextMenu) return [];
    if (!contextMenu.entry) {
      const items: ContextMenuItem[] = [
        {
          key: "refresh",
          label: "刷新",
          icon: "refresh",
          onSelect: refresh,
        },
        {
          key: "new-folder",
          label: "新建文件夹",
          icon: "plus",
          disabled: !canBrowse,
          onSelect: openFolderModal,
        },
      ];
      if (!atRoot) {
        items.push({
          key: "upload",
          label: "上传",
          icon: "upload",
          disabled: !canBrowse || uploading,
          onSelect: triggerUpload,
        });
      }
      items.push(
        {
          key: "paste",
          label: "粘贴",
          shortcut: "Ctrl+V",
          separator: true,
          disabled: !poolId || !clipboard || batchBusy,
          onSelect: () => void pasteClipboard(),
        },
        {
          key: "select-all",
          label: "全选",
          shortcut: "Ctrl+A",
          separator: true,
          disabled: entries.length === 0,
          onSelect: () => setSelected(new Set(entries.map(entryKey))),
        },
      );
      return items;
    }
    const entry = contextMenu.entry;
    const key = entryKey(entry);
    const targets = selected.has(key) ? selectedEntries : [entry];
    const activeTargets = targets.length > 0 ? targets : [entry];
    const single = activeTargets.length === 1 ? activeTargets[0] : null;
    const items: ContextMenuItem[] = [];
    if (entry.kind === "directory") {
      items.push({
        key: "open",
        label: "打开",
        icon: "folder",
        onSelect: () => openEntry(entry),
      });
    } else if (entry.kind === "file") {
      items.push({
        key: "download",
        label: "下载",
        icon: "download",
        onSelect: () => downloadEntry(entry),
      });
    }
    items.push({
      key: "transfer",
      label: "复制/移动到…",
      icon: "layers",
      disabled: !single,
      onSelect: () => {
        if (single) openTransfer(single, "copy");
      },
    });
    items.push({
      key: "copy",
      label: "复制",
      shortcut: "Ctrl+C",
      separator: true,
      onSelect: () => copyEntries(activeTargets, "copy"),
    });
    items.push({
      key: "cut",
      label: "剪切",
      shortcut: "Ctrl+X",
      onSelect: () => copyEntries(activeTargets, "move"),
    });
    items.push({
      key: "delete",
      label: "删除",
      icon: "trash",
      shortcut: "Delete",
      separator: true,
      onSelect: () => void deleteEntries(activeTargets),
    });
    items.push({
      key: "permanent-delete",
      label: "永久删除",
      icon: "trash",
      shortcut: "Shift+Delete",
      danger: true,
      onSelect: () => void permanentDeleteTargets(activeTargets),
    });
    items.push({
      key: "rename",
      label: "重命名",
      separator: true,
      disabled: !single,
      onSelect: () => {
        if (single) openRename(single);
      },
    });
    if (entry.kind === "directory") {
      const poolIdForEntry = entryPoolId(entry);
      const pinned = pinnedFolders.some(
        (folder) => folder.poolId === poolIdForEntry && folder.path === entryPath(entry),
      );
      items.push({
        key: "pin-folder",
        label: pinned ? "取消固定" : "固定到左侧栏",
        icon: pinned ? "close" : "folder",
        separator: true,
        onSelect: () => {
          if (pinned) {
            unpinFolderItem(
              pinnedFolderKey({ poolId: poolIdForEntry, path: entryPath(entry) }),
            );
          } else {
            pinFolderItem({
              poolId: poolIdForEntry,
              poolName: poolNameById(poolIdForEntry),
              path: entryPath(entry),
              name: entry.name,
            });
          }
        },
      });
    }
    items.push({
      key: "copy-path",
      label: "复制路径",
      icon: "info",
      onSelect: () => void copyEntryPath(entry),
    });
    return items;
  };

  const contextMenuItems = buildContextMenuItems();

  const workspaceActive = !poolId ? "all" : `pool:${poolId}`;

  return (
    <FileWorkspace
      activeKey={workspaceActive}
      currentPath={poolId ? currentPath : ""}
      onMoveEntries={(dragged, targetPoolId, targetDir) =>
        void moveDraggedEntries(dragged, targetPoolId, targetDir)
      }
    >
      <section className="file-pane card" onContextMenu={handleBackgroundContextMenu}>
        <div className="file-toolbar">
            <nav className="breadcrumb" aria-label="路径">
              <a href={filesHash(null, "")} className="breadcrumb__item">
                <Icon name="folder" size={14} />
                所有文件夹
              </a>
              {poolId && selectedPool
                ? segments.map((segment, index) => {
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
                        {index === 0 ? (
                          <span className="tag" title={`所属存储池：${selectedPool.name}`}>
                            {selectedPool.name}
                          </span>
                        ) : null}
                      </span>
                    );
                  })
                : null}
            </nav>
          <div className="toolbar">
            {selectedEntries.length > 0 ? (
              <>
                <span className="selection-count">
                  已选择 {selectedEntries.length} 项{batchBusy ? " · 处理中…" : ""}
                </span>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => copySelected("copy")}
                  disabled={batchBusy}
                  title="复制（Ctrl+C）"
                >
                  复制
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => copySelected("move")}
                  disabled={batchBusy}
                  title="剪切（Ctrl+X）"
                >
                  剪切
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => void deleteEntries(selectedEntries)}
                  disabled={batchBusy}
                  title="删除（Delete）"
                >
                  删除
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => void permanentDeleteSelected()}
                  disabled={batchBusy}
                  title="永久删除（Shift+Delete）"
                >
                  永久删除
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => setSelected(new Set())}
                >
                  取消选择
                </button>
              </>
            ) : (
              <>
            <button
              type="button"
              className="button button--outline"
              onClick={refresh}
              disabled={listingQuery.isFetching}
            >
              <Icon name="refresh" size={16} />
              {listingQuery.isFetching ? "刷新中…" : "刷新"}
            </button>
            {!atRoot ? (
              uploading ? (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => uploadAbortRef.current?.abort()}
                >
                  <Icon name="close" size={16} /> 取消上传
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={triggerUpload}
                  disabled={!canBrowse || uploading}
                >
                  <Icon name="upload" size={16} /> 上传
                </button>
              )
            ) : null}
            <button
              type="button"
              className="button button--outline"
              onClick={openFolderModal}
              disabled={!canBrowse}
            >
              <Icon name="plus" size={16} /> 新建文件夹
            </button>
            <button
              type="button"
              className={
                clipboard
                  ? "button button--solid"
                  : "button button--outline"
              }
              onClick={() => void pasteClipboard()}
              disabled={!poolId || !clipboard || batchBusy}
              title={
                !poolId
                  ? "进入文件夹后再粘贴"
                  : !clipboard
                    ? "先选择项目并按 Ctrl+C / Ctrl+X"
                    : "粘贴剪贴板内容（Ctrl+V）"
              }
            >
              {clipboard?.mode === "move" ? "粘贴（移动）" : "粘贴"}
            </button>
            <input
              ref={uploadInput}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (!poolId) {
                  setNotice({
                    tone: "info",
                    title: "请先进入文件夹",
                    message: "文件只能上传到文件夹内，根目录只展示文件夹。",
                  });
                  return;
                }
                void handleUpload(files);
              }}
            />
              </>
            )}
          </div>
        </div>

        {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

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
              <a className="button button--outline" href="#/settings/storage">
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
                hint={
                  <>
                    请确认存储池已挂载；未挂载时请到{" "}
                    <a className="text-link" href={storageHash(poolId)}>
                      存储池详情
                    </a>{" "}
                    挂载后再刷新。
                  </>
                }
                onRetry={() => void listingQuery.refetch()}
              />
            ) : entries.length === 0 ? (
              <EmptyPanel
                icon="folder"
                title={atRoot ? "还没有文件夹" : "目录为空"}
                description={
                  atRoot
                    ? "根目录只展示文件夹；新建文件夹时选择所属存储池。"
                    : "可以上传文件或新建子目录。"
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
              <div
                className="table-wrap"
                ref={tableWrapRef}
                onMouseDown={handleMarqueeStart}
              >
                <table className="data">
                  <thead>
                    <tr>
                      <th className="select-col">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleSelectAll}
                          aria-label="全选当前目录"
                          title="全选（Ctrl+A）"
                        />
                      </th>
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
                        <td colSpan={6}>
                          <a
                            className="row-parent"
                            href={
                              parentPath(currentPath)
                                ? filesHash(poolId, parentPath(currentPath))
                                : filesHash(null, "")
                            }
                          >
                            <Icon name="arrow-left" size={14} /> 上一级
                          </a>
                        </td>
                      </tr>
                    ) : null}
                    {entries.map((entry, index) => {
                      const name = entry.name;
                      const isDir = entry.kind === "directory";
                      const targetPool = entryPoolId(entry);
                      const fullPath = entryPath(entry);
                      const key = entryKey(entry);
                      const isSelected = selected.has(key);
                      const isCutting =
                        clipboard?.mode === "move" &&
                        clipboard.items.some(
                          (item) =>
                            item.poolId === targetPool &&
                            item.sourcePath === fullPath,
                        );
                      return (
                        <tr
                          key={`${targetPool}:${entry.kind}:${name}`}
                          data-entry-key={key}
                          draggable
                          className={
                            [
                              isSelected ? "row--selected" : "",
                              isCutting ? "row--cutting" : "",
                              dragOverKey === key ? "row--drop-target" : "",
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                          onClick={(event) => handleRowClick(event, entry, index)}
                          onDoubleClick={(event) => handleRowDoubleClick(event, entry)}
                          onContextMenu={(event) => handleRowContextMenu(event, entry, index)}
                          onDragStart={(event) => handleRowDragStart(event, entry, index)}
                          onDragEnd={() => {
                            setDragOverKey(null);
                            clearDraggedEntries();
                          }}
                          onDragOver={(event) => handleRowDragOver(event, entry)}
                          onDragLeave={() => handleRowDragLeave(entry)}
                          onDrop={(event) => handleRowDrop(event, entry)}
                        >
                          <td className="select-col">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              aria-label={`选择 ${name}`}
                              onClick={(event) => event.stopPropagation()}
                              onChange={() => {
                                toggleSelect(entry);
                                lastClickedIndex.current = index;
                              }}
                            />
                          </td>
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
                                  draggable={false}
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
                                draggable={false}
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
                              title="删除（移入回收站）"
                              aria-label={`删除 ${name}`}
                              disabled={batchBusy}
                              onClick={(event) => {
                                event.stopPropagation();
                                void deleteEntries([entry]);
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
        open={folderOpen}
        onClose={creatingFolder ? () => undefined : () => setFolderOpen(false)}
        title="新建文件夹"
        subtitle={
          poolId && selectedPool
            ? `当前文件夹：/${currentPath}`
            : "在根目录新建文件夹并选择所属存储池"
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

      <Modal
        open={renameTarget !== null}
        onClose={renameBusy ? () => undefined : () => setRenameTarget(null)}
        title="重命名"
        subtitle={renameTarget ? `/${entryPath(renameTarget)}` : undefined}
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setRenameTarget(null)}
              disabled={renameBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void handleRename()}
              disabled={renameBusy || renameName.trim().length === 0}
            >
              {renameBusy ? "保存中…" : "保存"}
            </button>
          </>
        }
      >
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleRename();
          }}
        >
          <label className="field">
            <span>新名称</span>
            <input
              value={renameName}
              onChange={(event) => setRenameName(event.target.value)}
              autoComplete="off"
              autoFocus
            />
          </label>
        </form>
      </Modal>

      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />

      {marquee ? (
        <div
          className="marquee-box"
          style={{
            left: Math.min(marquee.startX, marquee.currentX),
            top: Math.min(marquee.startY, marquee.currentY),
            width: Math.abs(marquee.currentX - marquee.startX),
            height: Math.abs(marquee.currentY - marquee.startY),
          }}
        />
      ) : null}

      <Modal
        open={transferTarget !== null}
        onClose={transferBusy ? () => undefined : () => setTransferTarget(null)}
        title="后台复制 / 移动"
        subtitle="后台执行"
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
                    label: "移动（复制完成后清理源）",
                    description: "复制成功后直接清理源路径",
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

          </div>
        ) : null}
      </Modal>
    </FileWorkspace>
  );
}
