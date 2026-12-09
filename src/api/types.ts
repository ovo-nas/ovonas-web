/**
 * 与 Core API 共享的 JSON 类型。
 *
 * 字段以 Rust 侧为准：
 * - `Problem` 对应 `crates/common/src/error.rs`（`application/problem+json`）；
 * - `SystemInfo` 对应 `crates/common/src/rpc.rs`（Helper 采集，Core 原样返回）；
 * - `Task` / `TaskStatus` / `TaskProgress` 对应 `crates/common/src/task.rs`；
 * - `Role` 对应 `crates/common/src/auth.rs`。
 *
 * 日期时间均为 RFC 3339 字符串（`DateTime<Utc>` 的 serde 默认格式）。
 * 标识（任务、审计、请求）为 UUID 字符串。
 */

/** 稳定机器码错误（HTTP 状态 + body）。 */
export interface Problem {
  code: string;
  message: string;
  detail?: string;
  trace_id?: string;
}

export type Role = "administrator" | "operator" | "user" | "readonly";

/** `/api/v1/auth/login` 请求体。 */
export interface LoginRequest {
  username: string;
  password: string;
}

/** 当前登录用户；`id` 是 ovoNAS 内部 `UserId`（i64），不是宿主机 UID。 */
export interface SessionUser {
  id: number;
  username: string;
  role: Role;
}

/**
 * 登录成功响应。
 * `csrf_token` 只保存在内存中（不写 localStorage），后续写请求放在 `X-CSRF-Token` 头。
 */
export interface LoginResponse {
  user: SessionUser;
  csrf_token: string;
  expires_at: string;
  /** 会话绝对过期时间；旧 Core 可能不返回，前端按 8 小时兜底展示。 */
  absolute_expires_at?: string;
}

/** `GET /api/v1/auth/session`：刷新页面后用 Cookie 恢复会话，并重新取回 CSRF token。 */
export type SessionResponse = LoginResponse;

/**
 * `GET /api/v1/health`。
 *
 * `status` 为 `degraded` 表示 Core 存活但某个依赖（目前是 Helper）不可用。
 * `helper` 可能缺省（早期 Core 版本），此时以 `SystemInfo.helper_privileged` 判断。
 */
export interface Health {
  status: "ok" | "degraded";
  version: string;
  uptime_secs?: number;
  helper?: HelperHealth;
}

export interface HelperHealth {
  reachable: boolean;
  /** Helper 进程 uid，正常情况下为 0。 */
  peer_uid?: number;
  /** 不可达时的简短原因，例如 "socket not found"、"peer rejected"。 */
  message?: string;
}

/** `GET /api/v1/system/info`，与 Helper 的 `SystemInfo` 完全一致。 */
export interface SystemInfo {
  hostname: string;
  os_name: string;
  os_version: string;
  kernel: string;
  arch: string;
  cpu_count: number;
  memory_total_kib: number;
  memory_available_kib: number;
  uptime_secs: number;
  /** 1/5/15 分钟平均负载。 */
  load_average: [number, number, number];
  ovonas_version: string;
  /** Helper 是否以 root 运行；false 表示特权能力未就绪。 */
  helper_privileged: boolean;
}

/** 任务状态机（ADR-0004）：terminal 状态不可再迁移。 */
export type TaskStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface TaskProgress {
  percent?: number;
  message?: string;
  stage?: string;
}

/** `GET /api/v1/tasks` 中的任务条目（P0 仅保留类型，界面后续接入）。 */
export interface Task {
  id: string;
  /** 任务类型，例如 `storage.pool.create`。 */
  kind: string;
  status: TaskStatus;
  target?: string;
  payload: unknown;
  progress?: TaskProgress;
  result?: unknown;
  error?: Problem;
  owner?: number;
  audit_id?: string;
  created_at: string;
  updated_at: string;
}

/** 任务列表响应包装；Core 若直接返回数组，客户端也做了兼容。 */
export interface TaskListResponse {
  tasks: Task[];
  total?: number;
}
