import type { Role } from "../api/types";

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
