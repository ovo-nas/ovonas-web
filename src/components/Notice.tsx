import type { ReactNode } from "react";

import { Icon, type IconName } from "./Icon";

export type NoticeTone = "ok" | "error" | "warn" | "pending" | "info";

export interface ActionNotice {
  tone: NoticeTone;
  title: string;
  message?: ReactNode;
  /** 后端未实现时展示的方法与路径。 */
  method?: string;
  path?: string;
}

const ICONS: Record<NoticeTone, IconName> = {
  ok: "check",
  error: "warning",
  warn: "warning",
  pending: "server",
  info: "info",
};

interface NoticeProps {
  notice: ActionNotice;
  onClose?: () => void;
}

/** 页面内的操作结果条；不使用 toast，避免操作记录一闪而过。 */
export function Notice({ notice, onClose }: NoticeProps) {
  return (
    <div
      className={`notice notice--${notice.tone}`}
      role={notice.tone === "error" ? "alert" : "status"}
    >
      <span className="notice__icon" aria-hidden="true">
        <Icon name={ICONS[notice.tone]} size={18} />
      </span>
      <div className="notice__body">
        <strong>{notice.title}</strong>
        {notice.message ? <div className="notice__message">{notice.message}</div> : null}
        {notice.path ? (
          <p className="endpoint-path">
            {notice.method ? <span className="endpoint-path__method">{notice.method}</span> : null}
            <code>{notice.path.startsWith("/api/") ? notice.path : `/api/v1${notice.path}`}</code>
          </p>
        ) : null}
      </div>
      {onClose ? (
        <button
          type="button"
          className="icon-button icon-button--plain icon-button--sm"
          onClick={onClose}
          aria-label="关闭提示"
          title="关闭"
        >
          <Icon name="close" size={16} />
        </button>
      ) : null}
    </div>
  );
}
