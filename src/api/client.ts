/**
 * Core API 客户端。
 *
 * 约定（§16 / ADR-0007）：
 * - 同源部署，会话用 HttpOnly Cookie；所有请求 `credentials: "include"`。
 * - 写请求必须带 `X-CSRF-Token`；token 来自登录响应，只存在内存中，刷新即失效。
 * - 错误体是 `application/problem+json`，带稳定机器码；统一抛 [`ApiError`]。
 * - 任意接口返回 401 时广播 [`UNAUTHORIZED_EVENT`]，由 App 统一退回登录页。
 */

import { describeProblem } from "./messages";
import type {
  Health,
  LoginResponse,
  Problem,
  SessionResponse,
  SystemInfo,
  Task,
  TaskListResponse,
} from "./types";

const API_BASE = "/api/v1";
const REQUEST_TIMEOUT_MS = 15_000;

/** 会话失效事件名；`detail` 为可选的 `Problem`。 */
export const UNAUTHORIZED_EVENT = "ovonas:unauthorized";

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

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

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** 跳过 401 广播（登录/会话探测自身使用）。 */
  silentUnauthorized?: boolean;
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

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers({ Accept: "application/json" });

  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }

  if (method !== "GET" && method !== "HEAD" && csrfToken) {
    headers.set("X-CSRF-Token", csrfToken);
  }

  const signal =
    options.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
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
  const isJson = contentType.includes("application/json");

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

/** 登录；成功后 CSRF token 只写入内存。 */
export async function login(username: string, password: string): Promise<LoginResponse> {
  const result = await request<LoginResponse>("/auth/login", {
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
    await request<void>("/auth/logout", { method: "POST", silentUnauthorized: true });
  } finally {
    setCsrfToken(null);
  }
}

/**
 * 用现有 Cookie 恢复会话（页面刷新后 CSRF token 丢失，需要重新取回）。
 * 未登录返回 `null`，其他错误照常抛出。
 */
export async function restoreSession(): Promise<SessionResponse | null> {
  try {
    const result = await request<SessionResponse>("/auth/session", {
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

export function getHealth(signal?: AbortSignal): Promise<Health> {
  return request<Health>("/health", { signal });
}

export function getSystemInfo(signal?: AbortSignal): Promise<SystemInfo> {
  return request<SystemInfo>("/system/info", { signal });
}

/** 任务列表；兼容 Core 直接返回数组的早期实现。 */
export async function listTasks(signal?: AbortSignal): Promise<Task[]> {
  const result = await request<TaskListResponse | Task[]>("/tasks", { signal });
  return Array.isArray(result) ? result : result.tasks;
}
