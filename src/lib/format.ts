import type { Role } from "../api/types";

/** 字节 → 人类可读（二进制单位，与块设备容量一致）。 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return "—";
  }
  if (bytes === 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** RFC 3339 → 本地时间；空值显示破折号。 */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/** RFC 3339 → 仅时间（用于 ticket 到期展示）。 */
export function formatTime(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("zh-CN", { hour12: false });
}

/** KiB（`/proc/meminfo` 单位）→ 人类可读。 */
export function formatKib(kib: number): string {
  if (!Number.isFinite(kib) || kib <= 0) return "—";
  const units = ["KiB", "MiB", "GiB", "TiB"] as const;
  let value = kib;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** 秒 → `3 天 4 小时 12 分`；不足一分钟显示秒。 */
export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);

  if (days > 0) return `${days} 天 ${hours} 小时 ${minutes} 分`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${total % 60} 秒`;
  return `${total} 秒`;
}

/** 平均负载保留两位小数。 */
export function formatLoad(load: readonly number[]): string {
  return load.map((value) => (Number.isFinite(value) ? value.toFixed(2) : "—")).join("  ");
}

export function formatPercent(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, (part / total) * 100));
}

const ROLE_LABELS: Record<Role, string> = {
  administrator: "管理员",
  operator: "运维",
  user: "用户",
  readonly: "只读",
};

export function roleLabel(role: Role): string {
  // 服务端可能返回未知角色；Record<Role, …> 在运行时没有该键时回退原值。
  return ROLE_LABELS[role] || role;
}

/** 服务端字段可能是 string；未知角色原样展示。 */
export function formatRole(role: string): string {
  return role in ROLE_LABELS ? ROLE_LABELS[role as Role] : role;
}

/** 审计结果 → 中文。 */
export function auditOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case "success":
      return "成功";
    case "denied":
      return "已拒绝";
    case "failure":
    case "failed":
      return "失败";
    default:
      return outcome || "未知";
  }
}
