import { useState } from "react";
import type { FormEvent } from "react";

import { ApiError, login } from "../api/client";
import type { SessionUser } from "../api/types";
import { ThemeToggle } from "../components/ThemeToggle";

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
    <div className="auth">
      <div className="auth__theme">
        <ThemeToggle />
      </div>

      <form className="auth__card" onSubmit={handleSubmit}>
        <div className="auth__brand">
          <span className="rail__logo" aria-hidden="true">
            ovo
          </span>
          <div>
            <p className="auth__name">ovoNAS</p>
            <p className="auth__tag">Linux NAS 管理控制台</p>
          </div>
        </div>

        <p className="auth__lead">使用管理员账号登录。</p>

        {notice ? <div className="alert alert--warn">{notice}</div> : null}
        {error ? (
          <div className="alert alert--error" role="alert">
            <strong>{error.message}</strong>
            <p className="mono">{error.code}</p>
            {error.detail ? <p className="muted">{error.detail}</p> : null}
          </div>
        ) : null}

        <label className="field">
          <span>用户名</span>
          <input
            name="username"
            autoComplete="username"
            autoFocus
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="admin"
          />
        </label>

        <label className="field">
          <span>密码</span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
          />
        </label>

        <button type="submit" className="button button--solid button--block" disabled={submitting}>
          {submitting ? "登录中…" : "登录"}
        </button>

        <p className="auth__foot">登录与所有管理操作都会写入审计日志。</p>
      </form>
    </div>
  );
}
