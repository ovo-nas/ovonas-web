import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { isEndpointMissing, listActiveTasks } from "../api/client";
import type { Task } from "../api/types";
import { TaskProgress } from "./TaskProgress";

interface TrackTaskOptions {
  label?: string;
  onSettled?: (task: Task) => void;
}

interface TaskTipsContextValue {
  /** 立即把任务加入右下角提示。 */
  trackTask: (taskId: string, options?: TrackTaskOptions) => void;
}

const TaskTipsContext = createContext<TaskTipsContextValue | null>(null);

export function useTaskTips(): TaskTipsContextValue {
  const context = useContext(TaskTipsContext);
  if (!context) throw new Error("useTaskTips 必须在 TaskTipsProvider 内使用");
  return context;
}

interface TaskTipItemProps {
  taskId: string;
  label?: string;
  onSettled: (task: Task) => void;
  onClose: () => void;
  onFinished: () => void;
}

/** 单个右下角任务提示：结束后显示 2 秒读条并自动消失。 */
function TaskTipItem({
  taskId,
  label,
  onSettled,
  onClose,
  onFinished,
}: TaskTipItemProps) {
  const [settled, setSettled] = useState(false);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  useEffect(() => {
    if (!settled) return;
    const timer = window.setTimeout(() => onFinishedRef.current(), 2000);
    return () => window.clearTimeout(timer);
  }, [settled]);

  return (
    <div className="task-float">
      {settled ? <span className="task-detail-progress" aria-hidden="true" /> : null}
      <TaskProgress
        taskId={taskId}
        label={label}
        compact
        onSettled={(task) => {
          setSettled(true);
          onSettled(task);
        }}
        onDismiss={onClose}
      />
    </div>
  );
}

export function TaskTipsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const hiddenIds = useRef<Set<string>>(new Set());
  const labelsRef = useRef<Map<string, string>>(new Map());
  const callbacksRef = useRef<Map<string, (task: Task) => void>>(new Map());
  const containerRef = useRef<HTMLDivElement>(null);

  const activeQuery = useQuery({
    queryKey: ["task-tips", "active"],
    queryFn: ({ signal }) => listActiveTasks(signal),
    refetchInterval: 2000,
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  useEffect(() => {
    const active = activeQuery.data;
    if (!active || active.length === 0) return;
    setVisibleIds((previous) => {
      const next = [...previous];
      let changed = false;
      for (const task of active) {
        if (hiddenIds.current.has(task.id)) continue;
        if (!next.includes(task.id)) {
          next.push(task.id);
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [activeQuery.data]);

  const trackTask = useCallback((taskId: string, options?: TrackTaskOptions) => {
    hiddenIds.current.delete(taskId);
    if (options?.label) labelsRef.current.set(taskId, options.label);
    if (options?.onSettled) callbacksRef.current.set(taskId, options.onSettled);
    setVisibleIds((previous) => (previous.includes(taskId) ? previous : [...previous, taskId]));
  }, []);

  const handleSettled = useCallback(
    (task: Task) => {
      const callback = callbacksRef.current.get(task.id);
      if (callback) {
        callbacksRef.current.delete(task.id);
        callback(task);
      }
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const removeTip = useCallback((taskId: string, hide: boolean) => {
    if (hide) hiddenIds.current.add(taskId);
    setVisibleIds((previous) => previous.filter((id) => id !== taskId));
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (visibleIds.length === 0 || !container) {
      document.body.classList.remove("has-task-tips");
      document.body.style.removeProperty("--task-tips-height");
      return;
    }
    document.body.classList.add("has-task-tips");
    const updateHeight = () => {
      document.body.style.setProperty(
        "--task-tips-height",
        `${container.offsetHeight}px`,
      );
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(container);
    return () => {
      observer.disconnect();
      document.body.classList.remove("has-task-tips");
      document.body.style.removeProperty("--task-tips-height");
    };
  }, [visibleIds.length]);

  const value = useMemo(() => ({ trackTask }), [trackTask]);

  return (
    <TaskTipsContext.Provider value={value}>
      {children}
      {visibleIds.length > 0 ? (
        <div className="task-tips" ref={containerRef} aria-live="polite">
          {visibleIds.map((taskId) => (
            <TaskTipItem
              key={taskId}
              taskId={taskId}
              label={labelsRef.current.get(taskId)}
              onSettled={handleSettled}
              onClose={() => removeTip(taskId, true)}
              onFinished={() => removeTip(taskId, true)}
            />
          ))}
        </div>
      ) : null}
    </TaskTipsContext.Provider>
  );
}
