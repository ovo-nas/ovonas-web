import type { BadgeTone } from "../components/StatusBadge";
import type {
  DependencyStatus,
  PoolStatus,
  SmartHealth,
} from "../api/endpoints";

export function poolStatusTone(status: PoolStatus): BadgeTone {
  switch (status) {
    case "online":
      return "ok";
    case "degraded":
      return "warn";
    case "missing":
      return "error";
    case "unmounted":
      return "neutral";
    default:
      return "neutral";
  }
}

export function poolStatusLabel(status: PoolStatus): string {
  switch (status) {
    case "online":
      return "在线";
    case "degraded":
      return "降级";
    case "missing":
      return "成员缺失";
    case "unmounted":
      return "未挂载";
    default:
      return String(status);
  }
}

export function smartTone(health: SmartHealth | null | undefined): BadgeTone {
  switch (health) {
    case "passed":
      return "ok";
    case "failed":
      return "error";
    default:
      return "neutral";
  }
}

export function smartLabel(health: SmartHealth | null | undefined): string {
  switch (health) {
    case "passed":
      return "SMART 通过";
    case "failed":
      return "SMART 失败";
    default:
      return "SMART 未知";
  }
}

export function dependencyTone(status: DependencyStatus): BadgeTone {
  switch (status) {
    case "ok":
      return "ok";
    case "degraded":
      return "warn";
    case "missing":
      return "error";
    default:
      return "neutral";
  }
}

export function dependencyLabel(status: DependencyStatus): string {
  switch (status) {
    case "ok":
      return "就绪";
    case "degraded":
      return "降级";
    case "missing":
      return "缺失";
    case "unsupported":
      return "不支持";
    default:
      return "未知";
  }
}

export function auditTone(outcome: string): BadgeTone {
  switch (outcome) {
    case "success":
      return "ok";
    case "denied":
      return "warn";
    case "failure":
    case "failed":
      return "error";
    default:
      return "neutral";
  }
}

export function containerTone(state: string): BadgeTone {
  switch (state.toLowerCase()) {
    case "running":
      return "ok";
    case "paused":
    case "restarting":
      return "warn";
    case "exited":
    case "dead":
      return "error";
    default:
      return "neutral";
  }
}

export function containerLabel(state: string): string {
  switch (state.toLowerCase()) {
    case "running":
      return "运行中";
    case "paused":
      return "已暂停";
    case "restarting":
      return "重启中";
    case "exited":
      return "已退出";
    case "created":
      return "已创建";
    case "dead":
      return "异常";
    default:
      return state || "未知";
  }
}
