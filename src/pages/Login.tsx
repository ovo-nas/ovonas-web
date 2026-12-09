import { useState } from "react";
import type { FormEvent } from "react";

import { ApiError, login } from "../api/client";
import type { SessionUser } from "../api/types";

interface LoginProps {
  onSuccess: (user: SessionUser) => void;
  /** 会话过期等场景带入的提示。 */
  notice?: string | null;
}

interface LoginError {
  code: string;
  message: string;
  detail?: string;
}

export function Login({ onSuccess, notice }: LoginProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const name = username.trim();
    if (!name || !password) {
      setError({ code: "request.validation_failed", message: "请输入用户名和密码" });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await login(name, password);
      setPassword("");
      onSuccess(result.user);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError({ code: caught.code, message: caught.message, detail: caught.detail });
      } else {
        setError({ code: "internal.error", message: "登录失败，请稍后重试" });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand__mark brand__mark--large" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="40" height="40">
              <circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" strokeWidth="2.5" />
              <circle
                cx="16"
                cy="16"
                r="10"
                fill="none"
                stroke="var(--accent-2)"
                strokeWidth="2.5"
                strokeDasharray="16 47"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <div>
            <h1 className="auth-brand__name">ovoNAS</h1>
            <p className="auth-brand__tag">Linux NAS Management</p>
          </div>
        </div>

        <p className="auth-lead">使用 ovoNAS 管理员账号登录。</p>

        {notice ? <div className="notice notice--info">{notice}</div> : null}

        {error ? (
          <div className="notice notice--error" role="alert">
            <span className="notice__code">{error.code}</span>
            <span>{error.message}</span>
            {error.detail ? <span className="notice__detail">{error.detail}</span> : null}
          </div>
        ) : null}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <label className="field">
            <span className="field__label">用户名</span>
            <input
              className="field__input"
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={submitting}
              placeholder="管理员用户名"
            />
          </label>

          <label className="field">
            <span className="field__label">密码</span>
            <input
              className="field__input"
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={submitting}
              placeholder="登录密码"
            />
          </label>

          <button className="button button--primary button--block" type="submit" disabled={submitting}>
            {submitting ? "正在验证…" : "登录"}
          </button>
        </form>

        <p className="auth-footnote">
          会话 Cookie 为 HttpOnly + Secure + SameSite=Lax；创建存储池、挂载、应用安装等
          高危操作还需再次输入 sudo 密码。
        </p>
      </div>
    </div>
  );
}
