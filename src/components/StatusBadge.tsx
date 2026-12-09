import type { ReactNode } from "react";

export type BadgeTone = "ok" | "warn" | "error" | "neutral";

interface StatusBadgeProps {
  tone: BadgeTone;
  children: ReactNode;
  /** 运行中状态显示呼吸点。 */
  pulse?: boolean;
  title?: string;
}

const TONE_LABELS: Record<BadgeTone, string> = {
  ok: "正常",
  warn: "注意",
  error: "异常",
  neutral: "未知",
};

/** 状态徽标：一个圆点 + 文案，颜色由 tone 决定。 */
export function StatusBadge({ tone, children, pulse = false, title }: StatusBadgeProps) {
  return (
    <span
      className={`badge badge--${tone}`}
      title={title ?? TONE_LABELS[tone]}
      role="status"
    >
      <span className={`badge__dot${pulse ? " badge__dot--pulse" : ""}`} aria-hidden="true" />
      <span className="badge__text">{children}</span>
    </span>
  );
}
