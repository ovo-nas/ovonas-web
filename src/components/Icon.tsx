import type { ReactNode } from "react";

export type IconName =
  | "home"
  | "files"
  | "docker"
  | "store"
  | "storage"
  | "users"
  | "settings"
  | "refresh"
  | "logout"
  | "sun"
  | "moon";

const PATHS: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M9.5 20v-5.5h5V20" />
    </>
  ),
  files: (
    <>
      <path d="M3.5 7.5h6l2 2h9v10h-15z" />
      <path d="M3.5 7.5V5h6l2 2" />
    </>
  ),
  docker: (
    <>
      <path d="M4 9.5h16v6.5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" />
      <path d="M8 9.5V6h4v3.5M13 9.5V6h4v3.5" />
      <path d="M4 13h16" />
    </>
  ),
  store: (
    <>
      <path d="M5 8h14l-1 12H6z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </>
  ),
  storage: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.5" />
      <path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" />
      <path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M15.5 14.2c2.6.2 4.5 2 4.5 4.8" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
      <circle cx="9" cy="7" r="1.8" fill="var(--panel)" />
      <circle cx="15" cy="12" r="1.8" fill="var(--panel)" />
      <circle cx="8" cy="17" r="1.8" fill="var(--panel)" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5V8h-3.5" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4.5H6.5v15H14" />
      <path d="M11 12h9M17 8.5 20.5 12 17 15.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4" />
    </>
  ),
  moon: (
    <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a7.2 7.2 0 1 0 10.2 10.2z" />
  ),
};

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

/** 单色线性图标；粗细固定 1.7，避免不同图标视觉重量不一致。 */
export function Icon({ name, size = 20, className }: IconProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
