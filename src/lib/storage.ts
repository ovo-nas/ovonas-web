import type {
  PoolMember,
  PoolPlanRequest,
  StorageDevice,
  StoragePool,
  StoragePoolDetail,
} from "../api/endpoints";

export function memberId(member: string | PoolMember): string {
  return typeof member === "string" ? member : member.id;
}

export function memberObject(member: string | PoolMember): PoolMember | null {
  return typeof member === "string" ? null : member;
}

/** 优先使用详情的 `member_devices`；否则把列表里的对象成员原样返回。 */
export function memberDevices(pool: StoragePool | StoragePoolDetail): PoolMember[] {
  if ("member_devices" in pool && Array.isArray(pool.member_devices)) {
    return pool.member_devices;
  }
  return pool.members
    .map(memberObject)
    .filter((member): member is PoolMember => member !== null);
}

export function capacityPercent(pool: StoragePool): number {
  const total = pool.capacity?.total_bytes ?? 0;
  const used = pool.capacity?.used_bytes ?? 0;
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used)) return 0;
  return Math.min(100, Math.max(0, (used / total) * 100));
}

/* ------------------------------------------------------------------ *
 * 设备选择
 * ------------------------------------------------------------------ */

/** 设备能否作为创建/擦除目标；返回 `null` 表示可以，否则是可展示的原因。 */
export function deviceBlockReason(device: StorageDevice): string | null {
  if (!device.stable_id) {
    return "缺少稳定标识（by-id / partuuid / uuid），不能作为授权目标";
  }
  if (device.system_disk) {
    return device.lock_reason ?? "根 / boot / efi / swap 所在磁盘";
  }
  if (device.locked) {
    return device.lock_reason ?? "设备用途无法判定，默认锁定";
  }
  if (device.in_use_by) {
    return `已被存储池「${device.in_use_by}」使用`;
  }
  if (device.mounted) {
    return `已挂载${device.filesystem ? `（${device.filesystem}）` : ""}，请先卸载`;
  }
  return null;
}

/** 稳定标识；没有时回退到展示路径，仅用于展示，不用于授权。 */
export function deviceLabel(device: StorageDevice): string {
  return device.stable_id ?? device.path ?? device.id;
}

/* ------------------------------------------------------------------ *
 * Btrfs profile
 * ------------------------------------------------------------------ */

export interface BtrfsProfileOption {
  value: string;
  label: string;
  /** 该 profile 最少需要多少块设备。 */
  minDevices: number;
  note: string;
}

/**
 * 第一阶段允许的 Btrfs profile。
 * RAID5/6 因写洞问题不出现（即使后端支持也不在界面提供）。
 */
export const BTRFS_PROFILES: BtrfsProfileOption[] = [
  { value: "single", label: "Single", minDevices: 1, note: "不做冗余；容量等于所有盘之和" },
  { value: "raid0", label: "RAID0", minDevices: 2, note: "条带；速度快、容量大，但无冗余" },
  { value: "raid1", label: "RAID1", minDevices: 2, note: "两副本；可用容量约为一半" },
  { value: "raid1c3", label: "RAID1C3", minDevices: 3, note: "三副本；至少 3 块盘" },
  { value: "raid1c4", label: "RAID1C4", minDevices: 4, note: "四副本；至少 4 块盘" },
  { value: "raid10", label: "RAID10", minDevices: 4, note: "条带 + 镜像；至少 4 块盘" },
];

export function profileOption(value: string): BtrfsProfileOption | undefined {
  return BTRFS_PROFILES.find((option) => option.value === value);
}

export function profileLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return profileOption(value)?.label ?? value;
}

/** profile 与设备数量是否匹配；返回原因或 `null`。 */
export function profileIssue(value: string, deviceCount: number): string | null {
  const option = profileOption(value);
  if (!option) return `未知的 profile「${value}」`;
  if (deviceCount < option.minDevices) {
    return `${option.label} 至少需要 ${option.minDevices} 块设备，当前选中 ${deviceCount} 块`;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 计划渲染
 * ------------------------------------------------------------------ */

export interface PlanStepView {
  title?: string;
  command?: string;
  description?: string;
}

export interface PlanView {
  summary?: string;
  steps: PlanStepView[];
  commands: string[];
  /** 无法结构化时的原文（已格式化 JSON 或纯文本）。 */
  raw?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}

function stepFrom(value: unknown): PlanStepView | null {
  if (typeof value === "string") return value.trim() ? { command: value } : null;
  if (!isRecord(value)) return null;
  const title = pickString(value, ["title", "label", "name", "stage"]);
  const command = pickString(value, ["command", "cmd", "command_line", "shell", "script"]);
  const description = pickString(value, ["description", "detail", "note", "message", "reason"]);
  if (!title && !command && !description) return null;
  return { title, command, description };
}

/**
 * 兼容渲染 plan：后端可能返回字符串、命令数组、步骤对象或 `{ steps }` 包装。
 * 不猜测语义，只按常见字段名提取；提取不到就原样展示 JSON。
 */
export function readPlan(plan: unknown): PlanView {
  const steps: PlanStepView[] = [];
  const commands: string[] = [];
  let summary: string | undefined;
  let raw: string | undefined;

  const absorb = (value: unknown) => {
    if (value === null || value === undefined) return;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) commands.push(trimmed);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string") {
          const trimmed = item.trim();
          if (trimmed) commands.push(trimmed);
        } else {
          const step = stepFrom(item);
          if (step) steps.push(step);
        }
      }
      return;
    }
    if (!isRecord(value)) return;

    summary = summary ?? pickString(value, ["summary", "description", "message", "title"]);

    const nested = value.steps ?? value.operations ?? value.actions ?? value.items;
    if (Array.isArray(nested)) {
      for (const item of nested) {
        const step = stepFrom(item);
        if (step) steps.push(step);
      }
    }

    const commandList = value.commands ?? value.command_lines ?? value.cmd ?? value.argv;
    if (Array.isArray(commandList)) {
      for (const item of commandList) {
        if (typeof item === "string" && item.trim()) commands.push(item);
        else {
          const step = stepFrom(item);
          if (step) steps.push(step);
        }
      }
    } else if (typeof commandList === "string" && commandList.trim()) {
      commands.push(commandList);
    }

    if (!nested && !commandList) {
      const step = stepFrom(value);
      if (step) steps.push(step);
    }
  };

  absorb(plan);

  if (steps.length === 0 && commands.length === 0) {
    if (typeof plan === "string") {
      raw = plan;
    } else if (plan !== null && plan !== undefined) {
      try {
        raw = JSON.stringify(plan, null, 2);
      } catch {
        raw = String(plan);
      }
    }
  }

  // 多行字符串更像一段脚本，逐行展示没有意义；保留原文。
  if (typeof plan === "string" && plan.includes("\n")) {
    raw = plan;
    commands.length = 0;
  }

  return { summary, steps, commands, raw };
}

/** 计划请求的展示标签（筛选/摘要用）。 */
export function planRequestSummary(request: PoolPlanRequest): string {
  const profiles =
    request.filesystem === "btrfs"
      ? ` · ${profileLabel(request.data_profile)} / ${profileLabel(request.metadata_profile)}`
      : "";
  return `${request.filesystem}${profiles} · ${request.devices.length} 块设备 · ${request.mount_path}`;
}
