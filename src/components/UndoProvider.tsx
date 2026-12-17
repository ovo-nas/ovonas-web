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
import { useQueryClient } from "@tanstack/react-query";

import { ApiError } from "../api/client";
import { Icon } from "./Icon";

export interface UndoEntry {
  /** 展示给用户的操作描述，例如“删除 2 项”。 */
  label: string;
  /** 执行撤销；抛错表示撤销失败。 */
  run: () => Promise<void>;
}

interface UndoContextValue {
  pushUndo: (entry: UndoEntry) => void;
  undoLast: () => Promise<void>;
  canUndo: boolean;
  undoBusy: boolean;
}

const UndoContext = createContext<UndoContextValue | null>(null);

export function useUndo(): UndoContextValue {
  const context = useContext(UndoContext);
  if (!context) {
    throw new Error("useUndo 必须在 UndoProvider 内使用");
  }
  return context;
}

interface ToastBanner {
  id: number;
  tone: "action" | "ok" | "error";
  text: string;
  showUndo?: boolean;
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [stack, setStack] = useState<UndoEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<ToastBanner | null>(null);
  const sequence = useRef(0);
  const toastRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!banner || busy) return;
    const currentId = banner.id;
    const timer = window.setTimeout(() => {
      setBanner((current) => (current?.id === currentId ? null : current));
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [banner, busy]);

  const pushUndo = useCallback((entry: UndoEntry) => {
    setStack((previous) => [...previous.slice(-49), entry]);
    setBanner({
      id: sequence.current + 1,
      tone: "action",
      text: entry.label,
      showUndo: true,
    });
    sequence.current += 1;
  }, []);

  const undoLast = useCallback(async () => {
    if (busy) return;
    const entry = stack[stack.length - 1];
    if (!entry) return;
    setBusy(true);
    setBanner(null);
    try {
      await entry.run();
      setStack((previous) => previous.slice(0, -1));
      setBanner({
        id: sequence.current + 1,
        tone: "ok",
        text: `已撤销：${entry.label}`,
      });
      sequence.current += 1;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["files"] }),
        queryClient.invalidateQueries({ queryKey: ["trash"] }),
        queryClient.invalidateQueries({ queryKey: ["task"] }),
      ]);
    } catch (error) {
      const message =
        error instanceof ApiError
          ? `${error.message}（${error.code}）`
          : "撤销失败，请稍后重试";
      setBanner({
        id: sequence.current + 1,
        tone: "error",
        text: message,
      });
      sequence.current += 1;
    } finally {
      setBusy(false);
    }
  }, [busy, queryClient, stack]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey) return;
      if (event.key.toLowerCase() !== "z") return;
      if (stack.length === 0 || busy) return;
      const target = event.target as HTMLElement | null;
      const isCheckboxOrButton =
        target instanceof HTMLInputElement &&
        ["checkbox", "radio", "button", "submit", "file"].includes(target.type);
      if (
        target &&
        !isCheckboxOrButton &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector(".modal-overlay")) return;
      event.preventDefault();
      void undoLast();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stack.length, busy, undoLast]);

  const value = useMemo(
    () => ({
      pushUndo,
      undoLast,
      canUndo: stack.length > 0,
      undoBusy: busy,
    }),
    [pushUndo, undoLast, stack.length, busy],
  );

  const showToast = Boolean(busy || banner);

  useEffect(() => {
    const toast = toastRef.current;
    if (!showToast || !toast) {
      document.body.style.removeProperty("--undo-toast-stack");
      return;
    }
    const updateHeight = () => {
      document.body.style.setProperty(
        "--undo-toast-stack",
        `${toast.offsetHeight + 10}px`,
      );
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(toast);
    return () => {
      observer.disconnect();
      document.body.style.removeProperty("--undo-toast-stack");
    };
  }, [showToast]);

  return (
    <UndoContext.Provider value={value}>
      {children}
      {showToast ? (
        <div
          ref={toastRef}
          className={
            banner?.tone === "error"
              ? "undo-toast undo-toast--error"
              : "undo-toast"
          }
          role="status"
        >
          {busy ? (
            <span className="undo-toast__text">正在撤销…</span>
          ) : banner ? (
            <>
              <span className="undo-toast__text">{banner.text}</span>
              {banner.showUndo && stack.length > 0 ? (
                <button
                  type="button"
                  className="undo-toast__button"
                  onClick={() => void undoLast()}
                >
                  <Icon name="refresh" size={14} />
                  撤销
                  <kbd>Ctrl+Z</kbd>
                </button>
              ) : null}
            </>
          ) : null}
          {!busy && banner ? (
            <span key={banner.id} className="undo-toast__progress" aria-hidden="true" />
          ) : null}
        </div>
      ) : null}
    </UndoContext.Provider>
  );
}
