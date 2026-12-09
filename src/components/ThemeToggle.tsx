import { useEffect, useState } from "react";

import { currentTheme, prefersDark, toggleTheme, type Theme } from "../lib/theme";
import { Icon } from "./Icon";

/**
 * 深色 / 浅色切换。
 *
 * 初始值来自 `index.html` 的内联脚本（避免首帧闪白），这里只负责切换与图标状态。
 * 用户手动切换后写入 localStorage；之后不再跟随系统变化。
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => currentTheme());

  useEffect(() => {
    // 没有手动选择过时，跟随系统主题变化。
    let stored: string | null = null;
    try {
      stored = localStorage.getItem("ovonas-theme");
    } catch {
      stored = null;
    }
    if (stored) return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const next: Theme = prefersDark() ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const next = theme === "dark" ? "浅色" : "深色";

  return (
    <button
      type="button"
      className="icon-button"
      title={`切换到${next}模式`}
      aria-label={`切换到${next}模式`}
      onClick={() => setTheme(toggleTheme())}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
    </button>
  );
}
