import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";

import {
  ApiError,
  clearReauthTicket,
  getReauthTicket,
  reauth,
  type StoredTicket,
} from "../api/client";
import type { ReauthOperation, ReauthResponse } from "../api/endpoints";
import { formatTime } from "../lib/format";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

export interface ReauthOptions {
  op: ReauthOperation | string;
  /** 稳定目标标识；禁止 `/dev/sdX`。 */
  target: string;
  /** 操作名称，例如"挂载存储池"。 */
  actionLabel: string;
  /** 展示给用户的操作摘要。 */
  summary: ReactNode;
  /** 参与摘要计算的数据，调用方传入即可（不会上传原文）。 */
  digest?: unknown;
  /**
   * 已有的操作摘要（例如 `POST /storage/pools/plan` 返回的 `operation_digest`）。
   * 提供时原样发送，调用方的业务请求必须回传同一个值。
   */
  operationDigest?: string;
}

interface PendingReauth {
  options: ReauthOptions;
  resolve: (result: ReauthResponse | null) => void;
}

interface ReauthContextValue {
  requestReauth: (options: ReauthOptions) => Promise<ReauthResponse | null>;
  ticket: StoredTicket | null;
  clearTicket: () => void;
}

const ReauthContext = createContext<ReauthContextValue | null>(null);

interface ReauthProviderProps {
  /** 宿主机管理员用户名默认值（通常是当前登录名）。 */
  defaultHostUser: string;
  children: ReactNode;
}

interface DialogError {
  code: string;
  message: string;
  detail?: string;
}

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** SHA-256；非安全上下文（极少数开发场景）回退到确定性 FNV 拼接。 */
async function hashText(text: string): Promise<string> {
  try {
    const bytes = new TextEncoder().encode(text);
    const buffer = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buffer))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    let digest = "";
    for (let index = 0; index < 8; index += 1) {
      digest += fnv1a(text, 0x811c9dc5 + index * 0x9e3779b9);
    }
    return digest;
  }
}

/**
 * 计算重新认证摘要。
 *
 * 重新认证弹窗与调用方必须用同一个函数，否则 ticket 绑定的摘要与业务请求
 * 回传的 `operation_digest` 不一致（后端会拒绝）。
 */
export function reauthDigest(op: string, target: string, detail: unknown): Promise<string> {
  return hashText(JSON.stringify({ op, target, detail }));
}

/**
 * 全局重新认证流程。
 *
 * 任何一个高危按钮先 `await requestReauth(...)`：
 * - 返回 `null` 表示用户取消；
 * - 返回 ticket 表示密码已通过，接下来调用真正的业务接口即可，
 *   `client.ts` 会自动带上 `X-Ovonas-Ticket`。
 */
export function ReauthProvider({ defaultHostUser, children }: ReauthProviderProps) {
  const [pending, setPending] = useState<PendingReauth | null>(null);
  const [ticket, setTicket] = useState<StoredTicket | null>(() => getReauthTicket());
  const [username, setUsername] = useState(defaultHostUser);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<DialogError | null>(null);

  useEffect(() => {
    // ticket 到期后界面不再显示"临时授权有效"。
    if (!ticket) return;
    const delay = ticket.expiresAt - Date.now();
    if (delay <= 0) {
      setTicket(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setTicket(getReauthTicket());
    }, delay + 50);
    return () => window.clearTimeout(timer);
  }, [ticket]);

  const requestReauth = useCallback(
    (options: ReauthOptions) =>
      new Promise<ReauthResponse | null>((resolve) => {
        setUsername((current) => current.trim() || defaultHostUser);
        setPassword("");
        setError(null);
        setSubmitting(false);
        setPending({ options, resolve });
      }),
    [defaultHostUser],
  );

  const close = useCallback(() => {
    setPending((current) => {
      current?.resolve(null);
      return null;
    });
    setPassword("");
    setError(null);
    setSubmitting(false);
  }, []);

  const clearTicket = useCallback(() => {
    clearReauthTicket();
    setTicket(null);
  }, []);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!pending || submitting) return;

      const hostUser = username.trim();
      if (!hostUser) {
        setError({ code: "request.validation_failed", message: "请输入宿主机用户名" });
        return;
      }
      if (!password) {
        setError({ code: "request.validation_failed", message: "请输入 sudo 密码" });
        return;
      }

      setSubmitting(true);
      setError(null);
      try {
        const digest =
          pending.options.operationDigest ??
          (await reauthDigest(pending.options.op, pending.options.target, pending.options.digest));
        const result = await reauth({
          admin_user: hostUser,
          password,
          op: pending.options.op,
          target: pending.options.target,
          operation_digest: digest,
        });
        setTicket(getReauthTicket());
        pending.resolve(result);
        setPending(null);
        setPassword("");
      } catch (caught) {
        if (caught instanceof ApiError) {
          setError({ code: caught.code, message: caught.message, detail: caught.detail });
        } else if (caught instanceof Error) {
          setError({ code: "internal.error", message: caught.message });
        } else {
          setError({ code: "internal.error", message: "重新认证失败，请稍后重试" });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [pending, password, submitting, username],
  );

  const value = useMemo<ReauthContextValue>(
    () => ({ requestReauth, ticket, clearTicket }),
    [requestReauth, ticket, clearTicket],
  );

  return (
    <ReauthContext.Provider value={value}>
      {children}

      <Modal
        open={pending !== null}
        onClose={submitting ? () => undefined : close}
        title="重新认证"
        subtitle="高危操作需要验证宿主机管理员密码"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={close}
              disabled={submitting}
            >
              取消
            </button>
            <button
              type="submit"
              form="reauth-form"
              className="button button--solid"
              disabled={submitting}
            >
              {submitting ? "验证中…" : "验证并继续"}
            </button>
          </>
        }
      >
        {pending ? (
          <form id="reauth-form" className="stack" onSubmit={(event) => void handleSubmit(event)}>
            <div className="callout">
              <div className="callout__head">
                <Icon name="lock" size={16} />
                <strong>{pending.options.actionLabel}</strong>
              </div>
              <p className="muted">此操作会写入审计日志，并且只对本次操作有效。</p>
            </div>

            <dl className="kv kv--compact">
              <div>
                <dt>操作类型</dt>
                <dd className="mono">{pending.options.op}</dd>
              </div>
              <div>
                <dt>目标</dt>
                <dd className="mono">{pending.options.target}</dd>
              </div>
              <div>
                <dt>操作摘要</dt>
                <dd>{pending.options.summary}</dd>
              </div>
            </dl>

            {error ? (
              <div className="alert alert--error" role="alert">
                <strong>{error.message}</strong>
                <p className="mono">{error.code}</p>
                {error.detail ? <p className="muted">{error.detail}</p> : null}
              </div>
            ) : null}

            <label className="field">
              <span>宿主机用户名</span>
              <input
                name="admin_user"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="admin"
              />
            </label>

            <label className="field">
              <span>sudo 密码</span>
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
              />
            </label>

            <p className="muted">
              密码只转发给 Helper 用 PAM（service <code>ovonas</code>）校验，不保存、不写日志；
              通过后生成约 120 秒的一次性授权。NOPASSWD 用户同样需要输入密码。
            </p>
          </form>
        ) : null}
      </Modal>
    </ReauthContext.Provider>
  );
}

export function useReauth(): ReauthContextValue {
  const context = useContext(ReauthContext);
  if (!context) throw new Error("useReauth 必须在 <ReauthProvider> 内使用");
  return context;
}

/** 临时授权剩余时间（展示用）。 */
export function ticketRemainingLabel(ticket: StoredTicket): string {
  const seconds = Math.max(0, Math.round((ticket.expiresAt - Date.now()) / 1000));
  return `${seconds} 秒（至 ${formatTime(ticket.expiresAt)}）`;
}
