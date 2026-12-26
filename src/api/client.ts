/**
 * Core API 客户端。
 *
 * 约定（§16 / ADR-0007）：
 * - 同源部署，会话用 HttpOnly Cookie；所有请求 `credentials: "include"`。
 * - 写请求必须带 `X-CSRF-Token`；token 来自登录响应，只存在内存中，刷新即失效。
 * - 高危操作重新认证成功后，一次性 ticket 只存内存，并自动放进
 *   `X-Ovonas-Ticket` 头（TTL 约 120 秒，消费后失效）。
 * - 错误体是 `application/problem+json`，带稳定机器码；统一抛 [`ApiError`]。
 * - 任意接口返回 401 时广播 [`UNAUTHORIZED_EVENT`]，由 App 统一退回登录页。
 *   `/auth/*` 自己处理 401（登录密码错误、二次认证失败），不广播。
 */

import {
  ENDPOINTS,
  type AppDetail,
  type AuditEvent,
  type CatalogApp,
  type ContainerInfo,
  type ContainerLogs,
  type RuntimeActionOutcome,
  type RuntimeContainerAction,
  type RuntimeImageInfo,
  type ImageRemoveOutcome,
  type CreateContainerRequest,
  type RuntimeContainerCreated,
  type ImagePullOutcome,
  type ComposeAction,
  type ComposeProject,
  type ComposeOutcome,
  type RuntimeNetwork,
  type NetworkOutcome,
  type RuntimePreferences,
  type RuntimeProxyInput,
  type RegistrySearchResult,
  type CreateGroupRequest,
  type CreatePoolRequest,
  type CreateShareRequest,
  type CreateUserRequest,
  type DependenciesResult,
  type DestroyPoolRequest,
  type FileEntry,
  type FileListing,
  type FileTaskRequest,
  type TrashItem,
  type FileListResponse,
  type ListResponse,
  type NasGroup,
  type NasUser,
  type NextHostIds,
  type PlanIssue,
  type PoolAction,
  type PartitionDeviceRequest,
  type PoolPlanRequest,
  type PoolPlanResponse,
  type ReauthRequest,
  type ReauthResponse,
  type RuntimeInstallRequest,
  type SetupAdminRequest,
  type SetupStatus,
  type Share,
  type ShareList,
  type UpdateShareRequest,
  type UpdateUserRequest,
  type RuntimeStatus,
  type StorageDevice,
  type StoragePool,
  type StoragePoolDetail,
  type TaskReference,
  type StorageAlert,
  type StorageExpandRequest,
  type WipeDeviceRequest,
  type AuditArchiveList,
  type AuditArchivePolicyData,
  type AuditArchivePolicyUpdate,
  type NetworkConfig,
  type NetworkConfigureResult,
  type NetworkConfirmResult,
  type NetworkInfo,
  type NetworkRollbackResult,
  type ServiceStatusList,
  type SettingsView,
  type UpdateSettingsRequest,
} from "./endpoints";
import { describeProblem } from "./messages";
import type {
  Health,
  LoginResponse,
  Problem,
  SessionResponse,
  SystemInfo,
  Task,
} from "./types";

const API_BASE = "/api/v1";
const REQUEST_TIMEOUT_MS = 15_000;
const TICKET_FALLBACK_TTL_MS = 120_000;

/** 会话失效事件名；`detail` 为可选的 `Problem`。 */
export const UNAUTHORIZED_EVENT = "ovonas:unauthorized";

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

/* ------------------------------------------------------------------ *
 * 一次性授权 ticket
 * ------------------------------------------------------------------ */

export interface StoredTicket {
  token: string;
  op: string;
  target: string;
  /** Unix 毫秒。 */
  expiresAt: number;
}

let reauthTicket: StoredTicket | null = null;

/** 保存重新认证返回的 ticket；只在内存里，不写 localStorage。 */
export function setReauthTicket(response: ReauthResponse): StoredTicket {
  const parsed = Date.parse(response.expires_at);
  const expiresAt = Number.isFinite(parsed) ? parsed : Date.now() + TICKET_FALLBACK_TTL_MS;
  const ticket: StoredTicket = {
    token: response.token,
    op: response.op,
    target: response.target,
    expiresAt,
  };
  reauthTicket = ticket;
  return ticket;
}

/** 读取当前 ticket；过期即丢弃。 */
export function getReauthTicket(): StoredTicket | null {
  if (!reauthTicket) return null;
  if (reauthTicket.expiresAt <= Date.now() + 1_000) {
    reauthTicket = null;
    return null;
  }
  return reauthTicket;
}

export function clearReauthTicket(): void {
  reauthTicket = null;
}

/* ------------------------------------------------------------------ *
 * 错误
 * ------------------------------------------------------------------ */

/** 结构化 API 错误；`code` 为稳定机器码，`message` 已本地化。 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: string;
  readonly traceId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    detail?: string,
    traceId?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.traceId = traceId;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/**
 * 端点是否尚未实现。
 *
 * 404 / 405 都可能来自"路由还没挂载"；页面据此展示带路径的空状态。
 * 注意：资源本身的 404 也长这样，调用方在语义明确时应先查列表再判定。
 */
export function isEndpointMissing(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.status === 405);
}

/** 错误里可展示的稳定机器码。 */
export function errorCode(error: unknown): string | undefined {
  return isApiError(error) ? error.code : undefined;
}

/* ------------------------------------------------------------------ *
 * 请求内核
 * ------------------------------------------------------------------ */

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** 额外请求头（例如上传时的 Content-Type）。 */
  headers?: Record<string, string>;
  /** 跳过 401 广播（登录/会话探测自身使用）。 */
  silentUnauthorized?: boolean;
  /** 覆盖默认 15 秒请求超时（拉取镜像、创建容器、Compose 等长操作）。 */
  timeoutMs?: number;
}

function isProblem(value: unknown): value is Problem {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.code === "string" && typeof candidate.message === "string";
}

async function readProblem(response: Response): Promise<Problem | null> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) return null;
  try {
    const body: unknown = await response.json();
    return isProblem(body) ? body : null;
  } catch {
    return null;
  }
}

function apiPath(path: string): string {
  return path.startsWith(API_BASE) ? path : `${API_BASE}${path}`;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers({ Accept: "application/json" });

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body instanceof Blob) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }

  if (options.headers) {
    for (const [name, value] of Object.entries(options.headers)) {
      headers.set(name, value);
    }
  }

  if (method !== "GET" && method !== "HEAD") {
    if (csrfToken) headers.set("X-CSRF-Token", csrfToken);
    const ticket = getReauthTicket();
    if (ticket) headers.set("X-Ovonas-Ticket", ticket.token);
  }

  const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;
  const url = apiPath(path);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      signal,
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "same-origin",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new ApiError(0, "service.timeout", "请求 Core 超时");
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      0,
      "network.unreachable",
      "无法连接 Core，请确认服务已启动且网络可达",
    );
  }

  if (response.status === 204 || response.status === 205) {
    return undefined as unknown as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  // RFC 9457 错误体是 application/problem+json，同样需要按 JSON 解析，
  // 否则后端返回的稳定机器码、说明与 detail 会被通用 "http.400" 覆盖。
  const isJson =
    contentType.includes("application/json") ||
    contentType.includes("application/problem+json");

  if (!response.ok) {
    const problem = isJson ? await readProblem(response) : null;
    const apiError = new ApiError(
      response.status,
      problem?.code ?? `http.${response.status}`,
      describeProblem(problem, response.status),
      problem?.detail,
      problem?.trace_id,
    );

    if (response.status === 401) {
      setCsrfToken(null);
      clearReauthTicket();
      if (!options.silentUnauthorized && !path.startsWith("/auth/")) {
        window.dispatchEvent(
          new CustomEvent<Problem | null>(UNAUTHORIZED_EVENT, { detail: problem }),
        );
      }
    }

    throw apiError;
  }

  if (!isJson) {
    throw new ApiError(
      response.status,
      "response.invalid",
      "Core 返回了非 JSON 响应（可能被代理或登录页拦截）",
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, "response.invalid", "Core 返回的 JSON 无法解析");
  }
}

/** 列表归一化：裸数组、`items`、领域键名都接受。 */
function itemsFrom<T>(payload: unknown, keys: readonly string[]): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (typeof payload === "object" && payload !== null) {
    const record = payload as Record<string, unknown>;
    for (const key of keys) {
      const value = record[key];
      if (Array.isArray(value)) return value as T[];
    }
  }
  return [];
}

/* ------------------------------------------------------------------ *
 * 认证
 * ------------------------------------------------------------------ */

/** 首次安装状态；仅在尚未创建任何账号时返回 `needs_setup: true`。 */
export async function getSetupStatus(signal?: AbortSignal): Promise<SetupStatus> {
  return request<SetupStatus>(ENDPOINTS.setupStatus, { signal, silentUnauthorized: true });
}

/** 创建第一个管理员；成功后 Core 直接建立会话并返回登录响应。 */
export async function setupAdmin(payload: SetupAdminRequest): Promise<LoginResponse> {
  const result = await request<LoginResponse>(ENDPOINTS.setupAdmin, {
    method: "POST",
    body: payload,
    silentUnauthorized: true,
  });
  setCsrfToken(result.csrf_token);
  return result;
}

/** 登录；成功后 CSRF token 只写入内存。 */
export async function login(username: string, password: string): Promise<LoginResponse> {
  const result = await request<LoginResponse>(ENDPOINTS.login, {
    method: "POST",
    body: { username, password },
    silentUnauthorized: true,
  });
  setCsrfToken(result.csrf_token);
  return result;
}

/** 登出；无论服务端结果如何都清空本地 token。 */
export async function logout(): Promise<void> {
  try {
    await request<void>(ENDPOINTS.logout, { method: "POST", silentUnauthorized: true });
  } finally {
    setCsrfToken(null);
    clearReauthTicket();
  }
}

/**
 * 用现有 Cookie 恢复会话（页面刷新后 CSRF token 丢失，需要重新取回）。
 * 未登录返回 `null`，其他错误照常抛出。
 */
export async function restoreSession(): Promise<SessionResponse | null> {
  try {
    const result = await request<SessionResponse>(ENDPOINTS.session, {
      silentUnauthorized: true,
    });
    setCsrfToken(result.csrf_token);
    return result;
  } catch (error) {
    // 401 = 未登录；404/405 = Core 尚未实现 session 探测，都按未登录处理。
    if (
      isApiError(error) &&
      (error.status === 401 || error.status === 404 || error.status === 405)
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * 重新认证：把宿主机用户名 + sudo 密码交给 Core，换一次性 ticket。
 * 成功后 ticket 存内存，后续写请求自动带 `X-Ovonas-Ticket`。
 */
export async function reauth(payload: ReauthRequest): Promise<ReauthResponse> {
  const result = await request<ReauthResponse>(ENDPOINTS.reauth, {
    method: "POST",
    body: payload,
    // 401 = 密码错误，不是会话过期，绝不能触发全局登出。
    silentUnauthorized: true,
  });
  setReauthTicket(result);
  return result;
}

/* ------------------------------------------------------------------ *
 * 文件共享
 * ------------------------------------------------------------------ */

export async function listShares(signal?: AbortSignal): Promise<ShareList> {
  const result = await request<ShareList>(ENDPOINTS.shares, { signal });
  return {
    items: Array.isArray(result.items) ? result.items : [],
    services: Array.isArray(result.services) ? result.services : [],
  };
}

export function createShare(payload: CreateShareRequest): Promise<Share> {
  return request<Share>(ENDPOINTS.shares, { method: "POST", body: payload });
}

export function updateShare(id: string, payload: UpdateShareRequest): Promise<Share> {
  return request<Share>(ENDPOINTS.share(id), { method: "PATCH", body: payload });
}

export function deleteShare(id: string): Promise<void> {
  return request<void>(ENDPOINTS.share(id), { method: "DELETE" });
}

/* ------------------------------------------------------------------ *
 * 系统信息 / 任务
 * ------------------------------------------------------------------ */

export function getHealth(signal?: AbortSignal): Promise<Health> {
  return request<Health>(ENDPOINTS.health, { signal });
}

export function getSystemInfo(signal?: AbortSignal): Promise<SystemInfo> {
  return request<SystemInfo>(ENDPOINTS.systemInfo, { signal });
}

/** 任务列表；兼容 Core 直接返回数组的早期实现。 */
type TaskListOrArray = Task[] | { items?: Task[]; tasks?: Task[] };

function normalizeTaskList(result: TaskListOrArray): Task[] {
  if (Array.isArray(result)) return result;
  return result.items ?? result.tasks ?? [];
}

export async function listTasks(signal?: AbortSignal): Promise<Task[]> {
  const result = await request<TaskListOrArray>(ENDPOINTS.tasks, { signal });
  return normalizeTaskList(result);
}

/** 查询所有仍未结束的任务（queued + running），用于页面加载后恢复右下角提示。 */
export async function listActiveTasks(signal?: AbortSignal): Promise<Task[]> {
  const [running, queued] = await Promise.all([
    request<TaskListOrArray>(`${ENDPOINTS.tasks}?status=running&limit=200`, { signal }),
    request<TaskListOrArray>(`${ENDPOINTS.tasks}?status=queued&limit=200`, { signal }),
  ]);
  const seen = new Set<string>();
  const tasks: Task[] = [];
  for (const task of [...normalizeTaskList(running), ...normalizeTaskList(queued)]) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    tasks.push(task);
  }
  return tasks;
}

/** `GET /tasks/{id}`；兼容裸任务对象与 `{ task }` 包装。 */
export async function getTask(id: string, signal?: AbortSignal): Promise<Task> {
  const result = await request<Task | { task: Task }>(ENDPOINTS.task(id), { signal });
  if (typeof result === "object" && result !== null && "task" in result) {
    const wrapped = (result as { task?: Task }).task;
    if (wrapped) return wrapped;
  }
  return result as Task;
}

/** 任务引用归一化：`task_id` 优先，兼容内联的 `task.id`。 */
export function taskIdOf(reference: TaskReference | null | undefined): string | null {
  if (!reference) return null;
  if (typeof reference.task_id === "string" && reference.task_id.length > 0) {
    return reference.task_id;
  }
  const inline = reference.task?.id;
  return typeof inline === "string" && inline.length > 0 ? inline : null;
}

/* ------------------------------------------------------------------ *
 * 存储
 * ------------------------------------------------------------------ */

export async function listStorageDevices(signal?: AbortSignal): Promise<StorageDevice[]> {
  const result = await request<unknown>(ENDPOINTS.storageDevices, { signal });
  return itemsFrom<StorageDevice>(result, ["items", "devices"]);
}

/** 后端早期实现可能缺 `members`；界面不因字段缺失而崩溃。 */
function poolMembers(value: unknown): StoragePool["members"] {
  return Array.isArray(value) ? (value as StoragePool["members"]) : [];
}

export async function listStoragePools(signal?: AbortSignal): Promise<StoragePool[]> {
  const result = await request<unknown>(ENDPOINTS.storagePools, { signal });
  return itemsFrom<StoragePool>(result, ["items", "pools"]).map((pool) => ({
    ...pool,
    members: poolMembers(pool.members),
  }));
}

export async function getStoragePool(
  id: string,
  signal?: AbortSignal,
): Promise<StoragePoolDetail> {
  const result = await request<StoragePoolDetail | { pool: StoragePoolDetail }>(
    ENDPOINTS.storagePool(id),
    { signal },
  );
  const pool =
    typeof result === "object" && result !== null && "pool" in result ? result.pool : result;
  return { ...pool, members: poolMembers(pool.members) };
}

/** 挂载 / 卸载 / Scrub 都走 Task Manager，返回任务引用。 */
export function runPoolAction(
  id: string,
  action: PoolAction,
  signal?: AbortSignal,
  body?: unknown,
): Promise<TaskReference> {
  const path =
    action === "mount"
      ? ENDPOINTS.storagePoolMount(id)
      : action === "unmount"
        ? ENDPOINTS.storagePoolUnmount(id)
        : ENDPOINTS.storagePoolScrub(id);
  return request<TaskReference>(path, { method: "POST", body, signal });
}

/* ------------------------------------------------------------------ *
 * 存储池创建计划 / 销毁 / 设备擦除
 * ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

/**
 * 计划告警/阻断项归一化。
 *
 * 后端可能给 `string[]`，也可能给 `{ code, message, detail }[]`；
 * 界面只关心一句话和一个可选机器码。
 */
function normalizePlanIssues(value: unknown): PlanIssue[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (typeof item === "string") return { message: item };
    const record = asRecord(item);
    if (!record) return { message: String(item) };
    const code = typeof record.code === "string" ? record.code : undefined;
    const message =
      typeof record.message === "string"
        ? record.message
        : typeof record.detail === "string"
          ? record.detail
          : code ?? "未提供说明";
    return {
      code,
      message,
      detail: typeof record.detail === "string" ? record.detail : undefined,
      device: typeof record.device === "string" ? record.device : undefined,
    };
  });
}

function mergeIssues(...groups: PlanIssue[][]): PlanIssue[] {
  const seen = new Set<string>();
  const merged: PlanIssue[] = [];
  for (const group of groups) {
    for (const issue of group) {
      // 顶层与 plan 内可能重复同一条告警；按展示文案去重即可。
      if (seen.has(issue.message)) continue;
      seen.add(issue.message);
      merged.push(issue);
    }
  }
  return merged;
}

/**
 * `POST /storage/pools/plan`：只做校验与生成命令，不落盘。
 * 响应里的 `warnings` / `blockers` 可能出现两次（顶层与 plan 内），合并去重。
 */
export async function planStoragePool(
  payload: PoolPlanRequest,
  signal?: AbortSignal,
): Promise<PoolPlanResponse> {
  const result = await request<PoolPlanResponse>(ENDPOINTS.storagePoolsPlan, {
    method: "POST",
    body: payload,
    signal,
  });
  const inner = asRecord(result.plan);
  return {
    plan: result.plan,
    target: result.target,
    operation_digest: result.operation_digest,
    warnings: mergeIssues(
      normalizePlanIssues(result.warnings),
      normalizePlanIssues(inner?.warnings),
    ),
    blockers: mergeIssues(
      normalizePlanIssues(result.blockers),
      normalizePlanIssues(inner?.blockers),
    ),
  };
}

/** 计划确认后创建存储池；`ticket` 来自重新认证，`operation_digest` 来自 plan。 */
export function createStoragePool(payload: CreatePoolRequest): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.storagePools, { method: "POST", body: payload });
}

/** 销毁存储池（文件系统与成员分区会被改写），走 Task Manager。 */
export function destroyStoragePool(
  id: string,
  payload: DestroyPoolRequest,
): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.storagePoolDestroy(id), {
    method: "POST",
    body: payload,
  });
}

/** 在线扩容已挂载的 Btrfs 存储池。 */
export function expandStoragePool(
  id: string,
  payload: StorageExpandRequest,
): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.storagePoolExpand(id), {
    method: "POST",
    body: payload,
  });
}

/** 删除 ovoNAS 的管理记录；不格式化、不卸载、不动数据。 */
export function deleteStoragePoolRecord(
  id: string,
  payload?: { ticket?: string; operation_digest?: string },
): Promise<void> {
  return request<void>(ENDPOINTS.storagePool(id), { method: "DELETE", body: payload });
}

/** 当前未关闭的存储池离线告警。 */
export async function listStorageAlerts(signal?: AbortSignal): Promise<StorageAlert[]> {
  const result = await request<StorageAlert[] | { items?: StorageAlert[] }>(
    ENDPOINTS.storageAlerts,
    { signal },
  );
  return Array.isArray(result) ? result : (result.items ?? []);
}

/** 手动关闭一条存储池离线告警。 */
export async function dismissStorageAlert(id: string): Promise<void> {
  await request<void>(ENDPOINTS.storageAlertDismiss(id), { method: "POST" });
}

/** 擦除设备签名或整盘清零，走 Task Manager。 */
export function wipeStorageDevice(
  stableId: string,
  payload: WipeDeviceRequest,
): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.storageDeviceWipe(stableId), {
    method: "POST",
    body: payload,
  });
}

/** 从零整盘创建 GPT 分区表 + 单个 Linux 数据分区（高危后台任务）。 */
export function partitionStorageDevice(
  stableId: string,
  payload: PartitionDeviceRequest,
): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.storageDevicePartition(stableId), {
    method: "POST",
    body: payload,
  });
}

/* ------------------------------------------------------------------ *
 * 文件
 * ------------------------------------------------------------------ */

export async function listFiles(
  poolId: string,
  path: string,
  signal?: AbortSignal,
): Promise<FileListing> {
  const result = await request<FileListResponse | FileEntry[]>(ENDPOINTS.files(poolId, path), {
    signal,
  });
  if (Array.isArray(result)) {
    return { pool: poolId, path, entries: result };
  }
  return {
    pool: result.pool ?? poolId,
    path: result.path ?? path,
    entries: itemsFrom<FileEntry>(result, ["entries", "items"]),
    parent: result.parent,
    etag: result.etag,
  };
}

export function createDirectory(
  poolId: string,
  parentPath: string,
  name: string,
): Promise<void> {
  return request<void>(ENDPOINTS.fileMkdir(poolId), {
    method: "POST",
    body: { path: parentPath, name },
  });
}

function joinLogicalPath(parent: string, name: string): string {
  if (!parent || parent === "/") return `/${name}`;
  return `${parent.replace(/\/+$/, "")}/${name}`;
}

/** 逐文件 PUT（octet-stream），避免 multipart 与 Helper 的 openat 抽象打架。 */
export async function uploadFiles(
  poolId: string,
  path: string,
  files: File[],
  signal?: AbortSignal,
): Promise<void> {
  for (const file of files) {
    await request<void>(ENDPOINTS.fileUpload(poolId, joinLogicalPath(path, file.name)), {
      method: "PUT",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      signal,
      // 大文件上传可能持续数分钟甚至更久，不能使用默认 15 秒超时。
      timeoutMs: 6 * 60 * 60 * 1000,
    });
  }
}

export interface FileDeleteResult {
  original_path: string;
  trashed_to: string;
}

export function deleteFile(poolId: string, path: string): Promise<FileDeleteResult> {
  return request<FileDeleteResult>(ENDPOINTS.fileDelete(poolId, path), {
    method: "DELETE",
  });
}

/** 提交后台复制/移动任务；返回任务引用，关闭页面也会继续执行。 */
export function createFileTask(
  poolId: string,
  payload: FileTaskRequest,
): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.fileTasks(poolId), {
    method: "POST",
    body: payload,
  });
}

/** 重命名或同池移动文件/目录。 */
export function renameFile(
  poolId: string,
  from: string,
  to: string,
  overwrite = false,
): Promise<FileEntry> {
  return request<FileEntry>(ENDPOINTS.fileRename(poolId), {
    method: "POST",
    body: { from, to, overwrite },
  });
}

/** 永久删除文件/目录（Shift+Delete），需要 file.purge 票据头。 */
export async function purgeFile(poolId: string, path: string): Promise<void> {
  await request<unknown>(ENDPOINTS.filePurge(poolId, path), { method: "DELETE" });
}

/** 批量永久删除（可跨存储池），需要一张绑定全部目标的 file.purge 票据头。 */
export async function purgeFiles(
  items: { poolId: string; path: string }[],
): Promise<void> {
  await request<unknown>(ENDPOINTS.filePurgeBatch, {
    method: "POST",
    body: { items: items.map((item) => ({ pool_id: item.poolId, path: item.path })) },
  });
}

/** 列出指定存储池中当前用户的回收站条目。 */
export async function listTrash(
  poolId: string,
  signal?: AbortSignal,
): Promise<TrashItem[]> {
  const result = await request<unknown>(ENDPOINTS.trash(poolId), { signal });
  return itemsFrom<TrashItem>(result, ["items"]);
}

/** 从回收站恢复到原路径。 */
export function restoreTrash(poolId: string, trashedName: string): Promise<FileEntry> {
  return request<FileEntry>(ENDPOINTS.trashRestore(poolId), {
    method: "POST",
    body: { trashed_name: trashedName },
  });
}

/** 永久删除回收站中的单条项目（需要 file.purge 票据头）。 */
export async function purgeTrash(poolId: string, trashedName: string): Promise<void> {
  await request<unknown>(
    `${ENDPOINTS.trash(poolId)}?name=${encodeURIComponent(trashedName)}`,
    { method: "DELETE" },
  );
}

/** 清空当前用户在指定存储池的回收站（需要 file.purge 票据头）。 */
export async function emptyTrash(poolId: string): Promise<number> {
  const result = await request<{ count?: number }>(ENDPOINTS.trash(poolId), {
    method: "DELETE",
  });
  return typeof result?.count === "number" ? result.count : 0;
}

/* ------------------------------------------------------------------ *
 * 运行时
 * ------------------------------------------------------------------ */

export function getRuntimeStatus(signal?: AbortSignal): Promise<RuntimeStatus> {
  return request<RuntimeStatus>(ENDPOINTS.runtime, { signal });
}

export async function listContainers(signal?: AbortSignal): Promise<ContainerInfo[]> {
  const result = await request<unknown>(ENDPOINTS.runtimeContainers, { signal });
  return itemsFrom<ContainerInfo>(result, ["items", "containers"]);
}

export function getContainerLogs(id: string): Promise<ContainerLogs> {
  return request<ContainerLogs>(ENDPOINTS.runtimeContainerLogs(id));
}

/** 对 ovoNAS 托管容器执行生命周期操作（调用前必须持有对应一次性票据）。 */
export function runContainerAction(
  id: string,
  action: RuntimeContainerAction,
): Promise<RuntimeActionOutcome> {
  return request<RuntimeActionOutcome>(ENDPOINTS.runtimeContainerAction(id, action), {
    method: "POST",
  });
}

export async function listImages(signal?: AbortSignal): Promise<RuntimeImageInfo[]> {
  const result = await request<unknown>(ENDPOINTS.runtimeImages, { signal });
  return itemsFrom<RuntimeImageInfo>(result, ["items", "images"]);
}

/** 删除当前用户态的镜像（调用前必须持有 image.remove 一次性票据）。 */
export function removeImage(id: string): Promise<ImageRemoveOutcome> {
  return request<ImageRemoveOutcome>(ENDPOINTS.runtimeImageRemove(id), { method: "POST" });
}

const LONG_OPERATION_TIMEOUT = 900_000;

export function createContainer(payload: CreateContainerRequest): Promise<RuntimeContainerCreated> {
  return request<RuntimeContainerCreated>(ENDPOINTS.runtimeContainerCreate, {
    method: "POST",
    body: payload,
    timeoutMs: LONG_OPERATION_TIMEOUT,
  });
}

export function pullImage(image: string): Promise<ImagePullOutcome> {
  return request<ImagePullOutcome>(ENDPOINTS.runtimeImagePull, {
    method: "POST",
    body: { image },
    timeoutMs: LONG_OPERATION_TIMEOUT,
  });
}

export async function listComposeProjects(signal?: AbortSignal): Promise<ComposeProject[]> {
  const result = await request<unknown>(ENDPOINTS.runtimeCompose, { signal, timeoutMs: 60_000 });
  return itemsFrom<ComposeProject>(result, ["items", "projects"]);
}

export function composeAction(
  project: string,
  action: ComposeAction,
  compose?: string,
): Promise<ComposeOutcome> {
  return request<ComposeOutcome>(ENDPOINTS.runtimeComposeAction(project, action), {
    method: "POST",
    body: compose !== undefined ? { compose } : {},
    timeoutMs: LONG_OPERATION_TIMEOUT,
  });
}

export async function listNetworks(signal?: AbortSignal): Promise<RuntimeNetwork[]> {
  const result = await request<unknown>(ENDPOINTS.runtimeNetworks, { signal });
  return itemsFrom<RuntimeNetwork>(result, ["items", "networks"]);
}

export function createNetwork(name: string): Promise<NetworkOutcome> {
  return request<NetworkOutcome>(ENDPOINTS.runtimeNetworks, {
    method: "POST",
    body: { name },
  });
}

export function removeNetwork(name: string): Promise<NetworkOutcome> {
  return request<NetworkOutcome>(ENDPOINTS.runtimeNetwork(name), { method: "DELETE" });
}

export function getRuntimePreferences(signal?: AbortSignal): Promise<RuntimePreferences> {
  return request<RuntimePreferences>(ENDPOINTS.runtimePreferences, { signal });
}

export function setRuntimeMirrors(mirrors: string[]): Promise<RuntimePreferences> {
  return request<RuntimePreferences>(ENDPOINTS.runtimePreferencesMirrors, {
    method: "PUT",
    body: { mirrors },
  });
}

export function setRuntimeProxy(proxy: RuntimeProxyInput): Promise<RuntimePreferences> {
  return request<RuntimePreferences>(ENDPOINTS.runtimePreferencesProxy, {
    method: "PUT",
    body: { proxy },
  });
}

export function setRuntimeService(payload: {
  service_enabled: boolean;
  auto_start: boolean;
}): Promise<RuntimePreferences> {
  return request<RuntimePreferences>(ENDPOINTS.runtimePreferencesService, {
    method: "PUT",
    body: payload,
    timeoutMs: 90_000,
  });
}

export function setRuntimeStorage(storagePoolId: string | null): Promise<RuntimePreferences> {
  return request<RuntimePreferences>(ENDPOINTS.runtimePreferencesStorage, {
    method: "PUT",
    body: { storage_pool_id: storagePoolId },
    timeoutMs: LONG_OPERATION_TIMEOUT,
  });
}

export function searchRegistry(
  query: { q?: string; page?: number; page_size?: number },
  signal?: AbortSignal,
): Promise<RegistrySearchResult> {
  return request<RegistrySearchResult>(ENDPOINTS.runtimeRegistrySearch(query), {
    signal,
    timeoutMs: 20_000,
  });
}

export function installRuntime(payload: RuntimeInstallRequest): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.runtimeInstall, {
    method: "POST",
    body: payload,
  });
}

/* ------------------------------------------------------------------ *
 * 应用商店
 * ------------------------------------------------------------------ */

export async function listApps(signal?: AbortSignal): Promise<CatalogApp[]> {
  const result = await request<unknown>(ENDPOINTS.apps, { signal });
  return itemsFrom<CatalogApp>(result, ["items", "apps", "catalog"]);
}

export async function getApp(id: string, signal?: AbortSignal): Promise<AppDetail> {
  const result = await request<AppDetail | { app: AppDetail }>(ENDPOINTS.app(id), { signal });
  if (typeof result === "object" && result !== null && "app" in result) {
    return result.app;
  }
  return result;
}

export function installApp(id: string): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.appInstall(id), { method: "POST" });
}

export function updateApp(id: string): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.appUpdate(id), { method: "POST" });
}

export function uninstallApp(id: string): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.appUninstall(id), { method: "POST" });
}

/* ------------------------------------------------------------------ *
 * 用户与用户组
 * ------------------------------------------------------------------ */

export async function listUsers(signal?: AbortSignal): Promise<NasUser[]> {
  const result = await request<unknown>(ENDPOINTS.users, { signal });
  return itemsFrom<NasUser>(result, ["items", "users"]);
}

export async function listGroups(signal?: AbortSignal): Promise<NasGroup[]> {
  const result = await request<unknown>(ENDPOINTS.groups, { signal });
  return itemsFrom<NasGroup>(result, ["items", "groups"]);
}

export function getNextUserHostIds(): Promise<NextHostIds> {
  return request<NextHostIds>(ENDPOINTS.usersNextHostIds);
}

export function createUser(payload: CreateUserRequest): Promise<NasUser> {
  return request<NasUser>(ENDPOINTS.users, { method: "POST", body: payload });
}

/** 更新用户资料、角色、密码或宿主机身份映射（身份字段变更需 X-Ovonas-Ticket）。 */
export function updateUser(id: number | string, payload: UpdateUserRequest): Promise<NasUser> {
  return request<NasUser>(ENDPOINTS.user(id), { method: "PATCH", body: payload });
}

/**
 * 删除用户：票据放在请求体里（Helper 侧消费），成功后立即清掉本地 ticket。
 * `confirm_username` 必须与目标用户名完全一致，防止误删。
 */
export async function deleteUser(
  id: number | string,
  confirmUsername: string,
): Promise<void> {
  const ticket = getReauthTicket();
  if (!ticket) {
    throw new ApiError(401, "auth.reauth_required", "请先完成重新认证");
  }
  await request<void>(ENDPOINTS.user(id), {
    method: "DELETE",
    body: { ticket: ticket.token, confirm_username: confirmUsername },
  });
  clearReauthTicket();
}

export function createGroup(payload: CreateGroupRequest): Promise<NasGroup> {
  return request<NasGroup>(ENDPOINTS.groups, { method: "POST", body: payload });
}

export function addGroupMember(groupId: number | string, userId: number | string): Promise<void> {
  return request<void>(ENDPOINTS.groupMember(groupId, userId), { method: "POST" });
}

export function removeGroupMember(groupId: number | string, userId: number | string): Promise<void> {
  return request<void>(ENDPOINTS.groupMember(groupId, userId), { method: "DELETE" });
}


/* ------------------------------------------------------------------ *
 * 依赖检查 / 审计
 * ------------------------------------------------------------------ */

export async function getDependencies(signal?: AbortSignal): Promise<DependenciesResult> {
  const result = await request<unknown>(ENDPOINTS.dependencies, { signal });
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    return {
      checked_at:
        typeof record.checked_at === "string" ? record.checked_at : undefined,
      items: itemsFrom(record, ["items", "dependencies"]),
    };
  }
  return { items: [] };
}

/**
 * 审计事件：优先 `/audit/events`（当前 Core 已实现），
 * 404/405 时回退到需求里的 `/audit?limit=` 别名。
 */
export async function listAuditEvents(
  limit: number,
  signal?: AbortSignal,
): Promise<AuditEvent[]> {
  let payload: unknown;
  try {
    payload = await request<unknown>(ENDPOINTS.auditEvents(limit), { signal });
  } catch (error) {
    if (!isEndpointMissing(error)) throw error;
    payload = await request<unknown>(ENDPOINTS.auditLegacy(limit), { signal });
  }
  return itemsFrom<AuditEvent>(payload, ["items", "events"]);
}

export interface AuditQueryParams {
  limit: number;
  offset: number;
  outcome?: string;
  module?: string;
  action?: string;
}

export interface AuditQueryResult {
  items: AuditEvent[];
  total: number;
}

export async function queryAuditEvents(
  query: AuditQueryParams,
  signal?: AbortSignal,
): Promise<AuditQueryResult> {
  const params = new URLSearchParams();
  params.set("limit", String(query.limit));
  params.set("offset", String(query.offset));
  if (query.outcome) params.set("outcome", query.outcome);
  if (query.module) params.set("module", query.module);
  if (query.action) params.set("action", query.action);
  const payload = await request<{ items?: AuditEvent[]; total?: number } | AuditEvent[]>(
    ENDPOINTS.auditQuery(params.toString()),
    { signal },
  );
  const items = itemsFrom<AuditEvent>(payload, ["items", "events"]);
  const total =
    !Array.isArray(payload) && typeof payload === "object" && payload !== null
      ? typeof payload.total === "number"
        ? payload.total
        : items.length
      : items.length;
  return { items, total };
}

export async function clearAuditLogs(payload: {
  ticket: string;
  operation_digest: string;
}): Promise<number> {
  const result = await request<{ removed?: number }>(ENDPOINTS.auditClear, {
    method: "POST",
    body: payload,
  });
  return typeof result?.removed === "number" ? result.removed : 0;
}

export function getAuditArchivePolicy(signal?: AbortSignal): Promise<AuditArchivePolicyData> {
  return request<AuditArchivePolicyData>(ENDPOINTS.auditArchivePolicy, { signal });
}

export function updateAuditArchivePolicy(
  payload: AuditArchivePolicyUpdate,
): Promise<AuditArchivePolicyData> {
  return request<AuditArchivePolicyData>(ENDPOINTS.auditArchivePolicy, {
    method: "PUT",
    body: payload,
  });
}

export function listAuditArchives(
  limit = 50,
  offset = 0,
  signal?: AbortSignal,
): Promise<AuditArchiveList> {
  return request<AuditArchiveList>(
    `${ENDPOINTS.auditArchives}?limit=${limit}&offset=${offset}`,
    { signal },
  );
}

export function runAuditArchive(payload: {
  ticket: string;
  operation_digest: string;
}): Promise<TaskReference> {
  return request<TaskReference>(ENDPOINTS.auditArchiveRun, {
    method: "POST",
    body: payload,
  });
}

/* ------------------------------------------------------------------ *
 * 系统设置 / 网络 / 服务
 * ------------------------------------------------------------------ */

export function getSettings(signal?: AbortSignal): Promise<SettingsView> {
  return request<SettingsView>(ENDPOINTS.settings, { signal });
}

export function updateSettings(payload: UpdateSettingsRequest): Promise<SettingsView> {
  return request<SettingsView>(ENDPOINTS.settings, {
    method: "PATCH",
    body: payload,
  });
}

export function getNetworkInfo(signal?: AbortSignal): Promise<NetworkInfo> {
  return request<NetworkInfo>(ENDPOINTS.network, { signal });
}

export function configureNetwork(config: NetworkConfig): Promise<NetworkConfigureResult> {
  return request<NetworkConfigureResult>(ENDPOINTS.networkConfig, {
    method: "PUT",
    body: config,
  });
}

export function confirmNetwork(changeId: string): Promise<NetworkConfirmResult> {
  return request<NetworkConfirmResult>(ENDPOINTS.networkConfirm, {
    method: "POST",
    body: { change_id: changeId },
  });
}

export function rollbackNetwork(changeId?: string): Promise<NetworkRollbackResult> {
  return request<NetworkRollbackResult>(ENDPOINTS.networkRollback, {
    method: "POST",
    body: changeId ? { change_id: changeId } : {},
  });
}

export function getServices(signal?: AbortSignal): Promise<ServiceStatusList> {
  return request<ServiceStatusList>(ENDPOINTS.services, { signal });
}

/** 暴露给界面的列表响应形状（仅类型用途）。 */
export type { ListResponse };
