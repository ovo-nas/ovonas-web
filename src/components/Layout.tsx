import type { ReactNode } from "react";

import type { SessionUser } from "../api/types";
import { roleLabel } from "../lib/format";

interface LayoutProps {
  user: SessionUser;
  onLogout: () => void;
  loggingOut?: boolean;
  children: ReactNode;
}

/** 应用外壳：顶栏（品牌 + 用户 + 退出）与内容区。 */
export function Layout({ user, onLogout, loggingOut = false, children }: LayoutProps) {
  const initial = user.username.trim().charAt(0).toUpperCase() || "?";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="28" height="28">
              <circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" strokeWidth="2.5" />
              <circle
                cx="16"
                cy="16"
                r="10"
                fill="none"
                stroke="var(--accent-2)"
                strokeWidth="2.5"
                strokeDasharray="14 49"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className="brand__name">ovoNAS</span>
          <span className="brand__tag">管理控制台</span>
        </div>

        <div className="topbar__right">
          <span className="user-chip" title={`${user.username}（${roleLabel(user.role)}）`}>
            <span className="user-chip__avatar" aria-hidden="true">
              {initial}
            </span>
            <span className="user-chip__name">{user.username}</span>
            <span className="user-chip__role">{roleLabel(user.role)}</span>
          </span>
          <button
            type="button"
            className="button button--ghost"
            onClick={onLogout}
            disabled={loggingOut}
          >
            {loggingOut ? "退出中…" : "退出登录"}
          </button>
        </div>
      </header>

      <main className="content">{children}</main>

      <footer className="footer">
        <span>ovoNAS · Linux NAS Management</span>
        <span className="footer__hint">所有请求均记录审计事件</span>
      </footer>
    </div>
  );
}
