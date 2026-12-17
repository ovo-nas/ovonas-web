import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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

interface FlashMessage {
  tone: "ok" | "error";
  text: string;
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [stack, setStack] = useState<UndoEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<FlashMessage | null>(null);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 4000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const pushUndo = useCallback((entry: UndoEntry) => {
    setFlash(null);
    setStack((previous) => [...previous.slice(-49), entry]);
  }, []);

  const undoLast = useCallback(async () => {
    if (busy) return;
    const entry = stack[stack.length - 1];
    if (!entry) return;
    setBusy(true);
    setFlash(null);
    try {
      await entry.run();
      setStack((previous) => previous.slice(0, -1));
      setFlash({ tone: "ok", text: `已撤销：${entry.label}` });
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
      setFlash({ tone: "error", text: message });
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

  const latest = stack[stack.length - 1];
  const showToast = Boolean(latest || flash);

  return (
    <UndoContext.Provider value={value}>
      {children}
      {showToast ? (
        <div
          className={
            flash?.tone === "error"
              ? "undo-toast undo-toast--error"
              : "undo-toast"
          }
          role="status"
        >
          {busy ? (
            <span className="undo-toast__text">正在撤销…</span>
          ) : flash ? (
            <span className="undo-toast__text">{flash.text}</span>
          ) : latest ? (
            <>
              <span className="undo-toast__text">{latest.label}</span>
              <button
                type="button"
                className="undo-toast__button"
                onClick={() => void undoLast()}
              >
                <Icon name="refresh" size={14} />
                撤销
                <kbd>Ctrl+Z</kbd>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </UndoContext.Provider>
  );
}
