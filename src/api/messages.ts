import type { Problem } from "./types";

/**
 * 机器码 → 中文提示。
 *
 * 机器码是稳定契约（`crates/common/src/error.rs`），文案可以随时调整；
 * 未收录的码回退到 Core 返回的 `message`，再回退到通用文案。
 */
const CODE_MESSAGES: Record<string, string> = {
  // 认证与授权
  "auth.unauthenticated": "用户名或密码不正确",
  "auth.forbidden": "当前账号无权执行该操作",
  "auth.reauth_required": "该操作需要重新验证密码",
  "auth.reauth_failed": "密码不正确，请输入当前登录账号自己的密码",
  "auth.setup_token_invalid": "初始化令牌无效，请检查宿主机 /var/lib/ovonas/setup-token",
  "auth.account_locked": "登录失败次数过多，账号已临时锁定，请稍后再试",
  "auth.csrf_invalid": "会话校验失败，请刷新页面后重新登录",

  // 通用
  "request.validation_failed": "请求参数不合法",
  "resource.not_found": "请求的资源不存在",
  "resource.conflict": "资源状态冲突，请刷新后重试",
  "service.unavailable": "服务暂时不可用",
  "service.timeout": "请求超时",
  "internal.error": "Core 内部错误",

  // RPC / Helper
  "rpc.peer_rejected": "Helper 拒绝了 Core 的连接（检查 helper.core_uid 与 socket 权限）",
  "rpc.protocol_mismatch": "Core 与 Helper 协议版本不一致",
  "rpc.unknown_method": "Helper 拒绝未知的 RPC 方法",
  "rpc.frame_too_large": "RPC 请求过大",
  "rpc.ticket_invalid": "一次性授权无效",
  "rpc.ticket_expired": "一次性授权已过期，请重新验证密码",
  "rpc.ticket_consumed": "一次性授权已被使用",
  "rpc.ticket_target_mismatch": "授权目标与操作目标不一致",

  // 存储
  "storage.device_busy": "设备正被其他任务占用",
  "storage.device_protected": "设备受系统盘保护，已拒绝操作",
  "storage.device_unknown": "设备状态无法确认，已默认锁定",

  // 任务
  // 运行时 / 容器
  "runtime.not_installed": "未检测到 Podman，请先在宿主机安装 podman、uidmap 与 crun",
  "runtime.unavailable": "用户态 Podman 暂不可用，请查看运行时提示",
  "runtime.command_failed": "Podman 命令执行失败",
  "runtime.container_not_found": "容器不存在，请刷新容器列表",
  "runtime.image_not_found": "镜像不存在，请刷新镜像列表",
  "runtime.service_disabled": "容器管理服务已停用，请先在概览页启用",
  "runtime.compose_not_found": "Compose 项目不存在或缺少 compose.yaml",
  "runtime.network_not_found": "Podman 网络不存在",
  "runtime.registry_unavailable": "镜像仓库不可达，请检查网络、加速源或代理设置",
  "runtime.container_unmanaged": "该容器不是 ovoNAS 托管的容器，不能在此操作",
  "runtime.rootless_setup": "用户态 Podman 环境准备失败（目录或从属 UID/GID 配置异常）",
  "runtime.install_unsupported": "当前版本不支持自动安装运行时，请用系统包管理器安装 Podman",

  // 任务
  "task.not_found": "任务不存在",
  "task.interrupted": "任务因 Core 重启被中断，请手动重试",

  // 前端本地
  "network.unreachable": "无法连接 Core，请确认服务已启动且网络可达",
  "response.invalid": "Core 返回了无法解析的响应",
};

function httpFallback(status: number): string {
  if (status === 400) return "请求不合法";
  if (status === 401) return "登录状态已失效，请重新登录";
  if (status === 403) return "没有权限";
  if (status === 404) return "接口不存在（Core 版本可能不匹配）";
  if (status === 409) return "资源状态冲突";
  if (status === 429) return "请求过于频繁";
  if (status >= 500) return "服务端错误";
  return `请求失败（HTTP ${status}）`;
}

/** 把任意错误整理成一句可展示的文案。 */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "发生未知错误";
}

/** 根据 problem 生成文案（优先机器码词典，其次服务端 message）。 */
export function describeProblem(problem: Problem | null | undefined, status: number): string {
  if (!problem) return httpFallback(status);
  const localized = CODE_MESSAGES[problem.code];
  if (localized) return localized;
  if (problem.message) return problem.message;
  return httpFallback(status);
}

export type { Problem };
