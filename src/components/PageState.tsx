import type { ReactNode } from "react";

import { isApiError } from "../api/client";
import { describeError } from "../api/messages";
import { Icon, type IconName } from "./Icon";

/* ------------------------------------------------------------------ *
 * 空状态 / 错误 / 后端未实现
 * ------------------------------------------------------------------ */

interface StatePanelProps {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: "empty" | "error" | "pending";
}

export function StatePanel({
  icon = "info",
  title,
  description,
  action,
  tone = "empty",
}: StatePanelProps) {
  return (
    <div className={`state-panel state-panel--${tone}`} role={tone === "error" ? "alert" : "status"}>
      <span className="state-panel__icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <h3 className="state-panel__title">{title}</h3>
      {description ? <div className="state-panel__body">{description}</div> : null}
      {action ? <div className="state-panel__action">{action}</div> : null}
    </div>
  );
}

export interface EmptyPanelProps {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}

export function EmptyPanel({ icon, title, description, action }: EmptyPanelProps) {
  return <StatePanel icon={icon} title={title} description={description} action={action} />;
}

export interface ErrorPanelProps {
  error: unknown;
  title?: string;
  hint?: ReactNode;
  onRetry?: () => void;
}

export function ErrorPanel({ error, title = "加载失败", hint, onRetry }: ErrorPanelProps) {
  const code = isApiError(error) ? error.code : undefined;
  const detail = isApiError(error) ? error.detail : undefined;

  return (
    <StatePanel
      tone="error"
      icon="warning"
      title={title}
      description={
        <>
          <p>{describeError(error)}</p>
          {code ? (
            <p className="mono">
              {code}
              {detail ? <span className="muted"> · {detail}</span> : null}
            </p>
          ) : null}
          {hint ? <p className="muted">{hint}</p> : null}
        </>
      }
      action={
        onRetry ? (
          <button type="button" className="button button--outline" onClick={onRetry}>
            重试
          </button>
        ) : null
      }
    />
  );
}

export interface PendingPanelProps {
  /** 例如 `GET`。 */
  method: string;
  /** 相对 `/api/v1` 的路径，界面显示时补全。 */
  path: string;
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
}

/**
 * 后端尚未实现该端点。
 *
 * 必须展示方法和完整路径，方便后端按图补齐；不使用假数据填充表格。
 */
export function PendingPanel({
  method,
  path,
  title = "后端未实现",
  description,
  onRetry,
}: PendingPanelProps) {
  return (
    <StatePanel
      tone="pending"
      icon="server"
      title={title}
      description={
        <>
          <p>
            Core 尚未提供这个接口，页面没有可展示的真实数据。后端实现后刷新即可自动接入。
          </p>
          <p className="endpoint-path">
            <span className="endpoint-path__method">{method}</span>
            <code>{path.startsWith("/api/") ? path : `/api/v1${path}`}</code>
          </p>
          {description ? <p className="muted">{description}</p> : null}
        </>
      }
      action={
        onRetry ? (
          <button type="button" className="button button--outline" onClick={onRetry}>
            重新检查
          </button>
        ) : null
      }
    />
  );
}

/* ------------------------------------------------------------------ *
 * 加载态
 * ------------------------------------------------------------------ */

interface TableSkeletonProps {
  rows?: number;
  columns?: number;
  label?: string;
}

/** 列表加载骨架；结构与真实表格一致，避免加载完成时页面跳动。 */
export function TableSkeleton({ rows = 5, columns = 4, label = "正在加载…" }: TableSkeletonProps) {
  return (
    <div className="table-skeleton" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, rowIndex) => (
        <div className="table-skeleton__row" key={rowIndex} aria-hidden="true">
          {Array.from({ length: columns }, (_, columnIndex) => (
            <span
              className="table-skeleton__cell"
              key={columnIndex}
              style={{ width: `${columnIndex === 0 ? 28 : 14}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function LoadingPanel({ label = "正在加载…" }: { label?: string }) {
  return (
    <div className="loading-panel" role="status" aria-live="polite">
      <span className="boot__dot" aria-hidden="true" />
      {label}
    </div>
  );
}
