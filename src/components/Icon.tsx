import type { ReactNode } from "react";

export type IconName =
  | "home"
  | "files"
  | "containers"
  | "image"
  | "network"
  | "store"
  | "storage"
  | "users"
  | "settings"
  | "refresh"
  | "logout"
  | "sun"
  | "moon"
  | "plus"
  | "upload"
  | "trash"
  | "folder"
  | "file"
  | "search"
  | "close"
  | "chevron-right"
  | "chevron-down"
  | "arrow-left"
  | "external"
  | "lock"
  | "warning"
  | "check"
  | "database"
  | "server"
  | "layers"
  | "key"
  | "download"
  | "play"
  | "stop"
  | "info"
  | "edit";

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
  containers: (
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
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="9.5" r="1.5" />
      <path d="m4.5 17 5-4.5 3.5 3 2.5-2 4 3.5" />
    </>
  ),
  network: (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="18" r="2" />
      <circle cx="19" cy="18" r="2" />
      <path d="M12 7v4M12 11 6 16M12 11l6 5" />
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
  plus: <path d="M12 5v14M5 12h14" />,
  upload: (
    <>
      <path d="M12 16V4.5M7.5 9 12 4.5 16.5 9" />
      <path d="M4.5 14.5v4.5h15v-4.5" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.5h5V7" />
      <path d="M6.5 7l1 13h9l1-13" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
  folder: <path d="M3.5 6.5h6l2 2h9v10.5h-17z" />,
  file: (
    <>
      <path d="M6 3.5h8l4 4v13H6z" />
      <path d="M14 3.5v4h4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="5.5" />
      <path d="m15 15 4.5 4.5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  "chevron-right": <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
  "chevron-down": <path d="m5.5 9.5 6.5 6.5 6.5-6.5" />,
  "arrow-left": <path d="M19 12H5M10 6.5 4.5 12l5.5 5.5" />,
  external: (
    <>
      <path d="M13 4.5h6.5V11" />
      <path d="M19.5 4.5 11 13" />
      <path d="M17 14v5.5H4.5V7H10" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="10" width="13" height="10" rx="2" />
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4 2.8 20h18.4z" />
      <path d="M12 9.5V14M12 17v.1" />
    </>
  ),
  check: <path d="m4.5 12.5 5 5 10-11" />,
  database: (
    <>
      <ellipse cx="12" cy="6" rx="6.5" ry="2.5" />
      <path d="M5.5 6v12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5V6" />
      <path d="M5.5 12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5" />
    </>
  ),
  server: (
    <>
      <rect x="4" y="4" width="16" height="6" rx="1.5" />
      <rect x="4" y="14" width="16" height="6" rx="1.5" />
      <path d="M7.5 7h.1M7.5 17h.1M11 7h5M11 17h5" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.5 8 4-8 4-8-4z" />
      <path d="m4 12 8 4 8-4" />
      <path d="m4 16.5 8 4 8-4" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="12" r="3.5" />
      <path d="M11.5 12H21M18 12v3.5M15 12v2.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 4.5V16M7.5 11.5 12 16l4.5-4.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  play: <path d="M8 5.5v13l10-6.5z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  edit: (
    <>
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" />
      <path d="M13.5 6.5l3 3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 8v.1" />
    </>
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
