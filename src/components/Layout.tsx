import type { ReactNode } from "react";

import type { SessionUser } from "../api/types";
import { roleLabel } from "../lib/format";
import { NAV_ITEMS, PAGE_TITLES, SETTINGS_ITEM, type PageKey } from "../routes";
import { Icon } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";

interface LayoutProps {
  page: PageKey;
  /** 顶栏标题；详情页可覆盖为更具体的一层。 */
  title?: string;
  user: SessionUser;
  onLogout: () => void;
  loggingOut?: boolean;
  /** 宽内容区（文件管理等全屏工作区）。 */
  wide?: boolean;
  children: ReactNode;
}

/**
 * 应用外壳：左侧导航栏 + 右侧工作区。
 *
 * 布局刻意保持"工具"感：无渐变、无玻璃效果、无装饰性动效；
 * 导航是带图标与文字的大块按钮，当前页用实心黑底标示。
 */
export function Layout({
  page,
  title,
  user,
  onLogout,
  loggingOut = false,
  wide = false,
  children,
}: LayoutProps) {
  const initial = user.username.trim().charAt(0).toUpperCase() || "?";

  const renderItem = (item: (typeof NAV_ITEMS)[number]) => {
    const active = item.key === page;
    return (
      <a
        key={item.key}
        className={active ? "nav-item nav-item--active" : "nav-item"}
        href={item.hash}
        aria-current={active ? "page" : undefined}
      >
        <Icon name={item.icon} size={20} />
        <span>{item.label}</span>
      </a>
    );
  };

  return (
    <div className="shell">
      <aside className="rail">
        <a className="rail__brand" href="#/dashboard" aria-label="ovoNAS 主页">
          <span className="rail__logo" aria-hidden="true">
            ovo
          </span>
          <span className="rail__name">ovoNAS</span>
        </a>

        <nav className="rail__nav" aria-label="主导航">
          {NAV_ITEMS.map(renderItem)}
        </nav>

        <div className="rail__foot">{renderItem(SETTINGS_ITEM)}</div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <h1 className="topbar__title">{title ?? PAGE_TITLES[page]}</h1>

          <div className="topbar__right">
            <ThemeToggle />
            <span className="user-chip" title={`${user.username}（${roleLabel(user.role)}）`}>
              <span className="user-chip__avatar" aria-hidden="true">
                {initial}
              </span>
              <span className="user-chip__text">
                <span className="user-chip__name">{user.username}</span>
                <span className="user-chip__role">{roleLabel(user.role)}</span>
              </span>
            </span>
            <button
              type="button"
              className="icon-button"
              onClick={onLogout}
              disabled={loggingOut}
              title={loggingOut ? "退出中…" : "退出登录"}
              aria-label="退出登录"
            >
              <Icon name="logout" size={18} />
            </button>
          </div>
        </header>

        <main className={wide ? "content content--wide" : "content"}>{children}</main>
      </div>
    </div>
  );
}
