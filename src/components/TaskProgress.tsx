import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";

import { errorCode, getTask, isApiError, isEndpointMissing } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import type { Task } from "../api/types";
import { formatDateTime } from "../lib/format";
import { isTerminalTask, taskStatusLabel, taskStatusTone } from "../lib/status";
import { Icon } from "./Icon";
import { ErrorPanel, PendingPanel } from "./PageState";
import { StatusBadge } from "./StatusBadge";

interface TaskProgressProps {
  taskId: string;
  /** 任务类型说明，例如"创建存储池"；缺省用任务自身的 kind。 */
  label?: string;
  /** 终态时回调一次（成功或失败都会调用）。 */
  onSettled?: (task: Task) => void;
  /** 提供时右上角显示关闭按钮。 */
  onDismiss?: () => void;
  /** 紧凑模式，仅显示状态、说明与进度条（用于右下角折叠面板）。 */
  compact?: boolean;
}

const TASK_KIND_LABELS: Record<string, string> = {
  "storage.pool.create": "创建存储池",
  "storage.pool.import": "导入存储池",
  "storage.pool.destroy": "删除存储池",
  "storage.mount": "挂载存储池",
  "storage.unmount": "卸载存储池",
  "storage.filesystem.check": "校验文件系统",
  "storage.disk.wipe": "擦除磁盘",
  "storage.disk.partition": "创建分区",
  "file.copy": "复制文件",
  "file.move": "移动文件",
  "runtime.install": "安装运行时",
  "app.install": "安装应用",
  "app.update": "更新应用",
  "app.uninstall": "卸载应用",
};

function taskDisplayLabel(kind: string): string {
  return TASK_KIND_LABELS[kind] ?? kind;
}

const POLL_INTERVAL_MS = 1_500;

function clampPercent(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, value));
}

/** 失败/中断/取消时的补充说明；不改写后端返回的错误码。 */
function statusHint(task: Task): string | null {
  switch (task.status) {
    case "failed":
      return "任务执行失败；请按错误码排查，必要时重新发起操作。";
    case "interrupted":
      return "Core 重启导致任务中断，操作可能已部分执行；请先检查当前状态再重试。";
    case "cancelled":
      return "任务已取消；未执行的步骤不会继续。";
    default:
      return null;
  }
}

/**
 * 任务进度（可复用）。
 *
 * - 轮询 `GET /tasks/{id}`，终态后停止；
 * - 页面刷新后只要还拿到同一个 task_id 就能继续查看；
 * - 404 且不是 `task.not_found` 时按"后端未实现"展示方法与路径。
 */
export function TaskProgress({
  taskId,
  label,
  onSettled,
  onDismiss,
  compact = false,
}: TaskProgressProps) {
  const query = useQuery({
    queryKey: ["task", taskId],
    queryFn: ({ signal }) => getTask(taskId, signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 2,
    refetchInterval: (current) => {
      // 接口缺失或持续失败时不要每 1.5 秒重试，交给用户显式刷新。
      if (current.state.status === "error") return false;
      const task = current.state.data;
      if (task && isTerminalTask(task.status)) return false;
      return POLL_INTERVAL_MS;
    },
  });

  const task = query.data;
  const settledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!task || !isTerminalTask(task.status)) return;
    if (settledRef.current === task.id) return;
    settledRef.current = task.id;
    onSettled?.(task);
  }, [task, onSettled]);

  if (query.isPending) {
    return (
      <div className="loading-panel" role="status" aria-live="polite">
        <span className="boot__dot" aria-hidden="true" />
        正在读取任务进度…
      </div>
    );
  }

  const error = query.error;
  const missing =
    isEndpointMissing(error) && errorCode(error) !== "task.not_found";

  if (missing) {
    return (
      <PendingPanel
        method="GET"
        path={ENDPOINTS.task(taskId)}
        title="任务进度接口未实现"
        description="操作可能已提交，但当前 Core 还不能按 task_id 查询进度。"
        onRetry={() => void query.refetch()}
      />
    );
  }

  if (error || !task) {
    if (isApiError(error) && error.code === "task.not_found") {
      return (
        <div className="alert alert--error" role="alert">
          <strong>任务不存在</strong>
          <p>
            任务 <code>{taskId}</code> 可能已被清理，或提交时返回的 task_id 与 Core 不一致。
          </p>
        </div>
      );
    }
    return (
      <ErrorPanel
        error={error ?? new Error("任务响应为空")}
        title="无法读取任务进度"
        hint="任务仍在后台执行。"
        onRetry={() => void query.refetch()}
      />
    );
  }

  const terminal = isTerminalTask(task.status);
  const succeeded = task.status === "succeeded";
  const percent = succeeded ? 100 : clampPercent(task.progress?.percent, 0);
  const hint = statusHint(task);

  return (
    <div className={compact ? "task-progress task-progress--compact" : "task-progress"}>
      <div className="task-progress__head">
        <div>
          <div className="task-progress__title">
            <StatusBadge
              tone={taskStatusTone(task.status)}
              pulse={task.status === "running" || task.status === "queued"}
            >
              {taskStatusLabel(task.status)}
            </StatusBadge>
            <span className="muted">{label ?? taskDisplayLabel(task.kind)}</span>
          </div>
          {compact ? (
            <p className="cell-sub">
              {task.progress?.message ?? (terminal ? "已结束" : "准备中")}
            </p>
          ) : (
            <p className="cell-sub mono">
              {task.kind} · {task.id}
            </p>
          )}
        </div>
        <div className="button-row">
          <span className="num task-progress__percent">{Math.round(percent)}%</span>
          <button
            type="button"
            className="icon-button icon-button--sm"
            title="刷新任务进度"
            aria-label="刷新任务进度"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <Icon name="refresh" size={15} />
          </button>
          {onDismiss ? (
            <button
              type="button"
              className="icon-button icon-button--sm"
              title="收起任务进度"
              aria-label="收起任务进度"
              onClick={onDismiss}
            >
              <Icon name="close" size={15} />
            </button>
          ) : null}
        </div>
      </div>

      <div
        className="meter"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-label="任务进度"
      >
        <span
          className={
            task.status === "failed" || task.status === "interrupted"
              ? "meter__fill meter__fill--high"
              : "meter__fill"
          }
          style={{ width: `${percent}%` }}
        />
      </div>

      {compact ? null : (
        <dl className="kv kv--compact">
          <div>
            <dt>阶段</dt>
            <dd>{task.progress?.stage ?? (terminal ? "已结束" : "准备中")}</dd>
          </div>
          <div>
            <dt>说明</dt>
            <dd className="cell-wrap">{task.progress?.message ?? "—"}</dd>
          </div>
          <div>
            <dt>目标</dt>
            <dd className="mono cell-wrap">{task.target ?? "—"}</dd>
          </div>
          <div>
            <dt>创建 / 更新</dt>
            <dd className="num">
              {formatDateTime(task.created_at)} → {formatDateTime(task.updated_at)}
            </dd>
          </div>
        </dl>
      )}

      {task.error ? (
        <div className="alert alert--error" role="alert">
          <strong>{task.error.message}</strong>
          <p className="mono">{task.error.code}</p>
          {task.error.detail ? <p className="muted">{task.error.detail}</p> : null}
          {hint ? <p className="muted">{hint}</p> : null}
        </div>
      ) : hint ? (
        <div className="alert alert--warn" role="status">
          <strong>{taskStatusLabel(task.status)}</strong>
          <p>{hint}</p>
        </div>
      ) : null}

    </div>
  );
}

/** 从任务结果里尽力取存储池 id，用于任务完成后的跳转。 */
export function poolIdFromTask(task: Task): string | null {
  const result = task.result;
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    for (const key of ["pool_id", "pool", "id", "poolId"]) {
      const value = record[key];
      if (typeof value === "string" && value.length > 0) return value;
    }
  }
  return null;
}
