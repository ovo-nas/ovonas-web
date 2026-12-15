import { useState } from "react";
import type { FormEvent } from "react";

import { ApiError, setupAdmin } from "../api/client";
import type { SessionUser } from "../api/types";
import { ThemeToggle } from "../components/ThemeToggle";

interface SetupPageProps {
  onSuccess: (user: SessionUser) => void;
}

interface SetupError {
  code: string;
  message: string;
  detail?: string;
}

/** 首次安装引导：没有账号时引导创建第一个管理员。 */
export function SetupPage({ onSuccess }: SetupPageProps) {
  const [username, setUsername] = useState("admin");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [hostUid, setHostUid] = useState("1000");
  const [hostGid, setHostGid] = useState("1000");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SetupError | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const name = username.trim();
    const uid = Number(hostUid);
    const gid = Number(hostGid);
    if (!name) {
      setError({ code: "request.validation_failed", message: "请输入管理员用户名" });
      return;
    }
    if (password.length < 8) {
      setError({ code: "request.validation_failed", message: "密码至少需要 8 个字符" });
      return;
    }
    if (password !== confirm) {
      setError({ code: "request.validation_failed", message: "两次输入的密码不一致" });
      return;
    }
    if (!Number.isInteger(uid) || uid < 1000 || uid > 60000) {
      setError({ code: "request.validation_failed", message: "宿主机 UID 必须在 1000–60000 之间" });
      return;
    }
    if (!Number.isInteger(gid) || gid < 1000 || gid > 60000) {
      setError({ code: "request.validation_failed", message: "宿主机 GID 必须在 1000–60000 之间" });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await setupAdmin({
        username: name,
        display_name: displayName.trim() || undefined,
        password,
        host_uid: uid,
        host_gid: gid,
      });
      setPassword("");
      setConfirm("");
      onSuccess(result.user);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError({ code: caught.code, message: caught.message, detail: caught.detail });
      } else {
        setError({ code: "internal.error", message: "初始化失败，请稍后重试" });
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

      <form className="auth__card auth__card--setup" onSubmit={handleSubmit}>
        <div className="auth__brand">
          <span className="rail__logo" aria-hidden="true">
            ovo
          </span>
          <div>
            <p className="auth__name">ovoNAS</p>
            <p className="auth__tag">首次安装引导</p>
          </div>
        </div>

        <p className="auth__lead">
          还没有管理员账号。创建第一个管理员后即可登录管理存储、文件与共享。
        </p>

        {error ? (
          <div className="alert alert--error" role="alert">
            <strong>{error.message}</strong>
            <p className="mono">{error.code}</p>
            {error.detail ? <p className="muted">{error.detail}</p> : null}
          </div>
        ) : null}

        <label className="field">
          <span>管理员用户名</span>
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
          <span>显示名称（可选）</span>
          <input
            name="display_name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="管理员"
          />
        </label>

        <label className="field">
          <span>密码（至少 8 个字符）</span>
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
          />
        </label>

        <label className="field">
          <span>确认密码</span>
          <input
            name="confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            placeholder="••••••••"
          />
        </label>

        <div className="auth__grid">
          <label className="field">
            <span>宿主机 UID</span>
            <input
              name="host_uid"
              type="number"
              min={1000}
              max={60000}
              value={hostUid}
              onChange={(event) => setHostUid(event.target.value)}
            />
          </label>
          <label className="field">
            <span>宿主机 GID</span>
            <input
              name="host_gid"
              type="number"
              min={1000}
              max={60000}
              value={hostGid}
              onChange={(event) => setHostGid(event.target.value)}
            />
          </label>
        </div>
        <p className="auth__hint muted">
          UID/GID 用于映射文件权限，通常填写 NAS 上已有用户（如 1000）；之后可在用户页调整。
        </p>

        <button type="submit" className="button button--solid button--block" disabled={submitting}>
          {submitting ? "创建中…" : "创建管理员并进入 ovoNAS"}
        </button>

        <p className="auth__foot">
          此页面只在尚无任何账号时可用；创建完成后会自动关闭并记录审计日志。
        </p>
      </form>
    </div>
  );
}
