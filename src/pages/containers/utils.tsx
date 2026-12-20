import { ApiError } from "../../api/client";
import type { ActionNotice } from "../../components/Notice";

export function shortId(id: string): string {
  return id.length > 12 ? id.slice(0, 12) : id;
}

export function noticeError(title: string, error: unknown): ActionNotice {
  if (error instanceof ApiError) {
    return {
      tone: "error",
      title,
      message: (
        <>
          {error.message} <span className="mono">({error.code})</span>
          {error.detail ? <span className="muted"> · {error.detail}</span> : null}
        </>
      ),
    };
  }
  return { tone: "error", title, message: error instanceof Error ? error.message : "发生未知错误" };
}

export function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** 将空白分隔的命令行拆为 argv，支持单双引号与反斜杠转义。 */
export function splitArgs(text: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  for (const ch of text.trim()) {
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) args.push(current);
  return args;
}

export function compactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function randomContainerName(prefix = "app"): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

export function parseCpu(text: string): number {
  const value = Number.parseFloat(text.replace("%", ""));
  return Number.isFinite(value) ? value : 0;
}
