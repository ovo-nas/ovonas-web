/**
 * 与 Rust `ovonas_common::rpc::operation_digest` 完全一致的摘要实现。
 *
 * 规则：`sha256_hex(op + 0x1f + target + 0x1f + canonical_json(plan))`
 * - 对象键递归排序，数组保序；
 * - 本文件的 plan 只包含字符串字段，因此数字格式差异不会出现；
 * - 输出小写十六进制。
 *
 * 任何一端改规则，都必须同时改 Rust 与这里，否则 Helper 会以
 * `rpc.ticket_target_mismatch` 拒绝票据。
 */

export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return "null";
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function operationDigest(
  op: string,
  target: string,
  plan: unknown,
): Promise<string> {
  const text = `${op}\u001f${target}\u001f${canonicalJson(plan)}`;
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return toHex(hash);
}

/* ---------------- 与 Rust helper 对应的计划构造 ---------------- */

export function poolActionPlan(action: string, poolId: string): Record<string, string> {
  return { action, pool_id: poolId };
}

export function poolDestroyPlan(poolId: string, name: string): Record<string, string> {
  return { action: "storage.pool.destroy", name, pool_id: poolId };
}

export function poolDeletePlan(poolId: string): Record<string, string> {
  return { action: "storage.pool.delete", pool_id: poolId };
}

export function wipePlan(stableId: string, level: string): Record<string, string> {
  return { level, stable_id: stableId };
}


export function partitionPlan(stableId: string): Record<string, string> {
  return { kind: "partition_disk", device: stableId };
}

export function appDeployPlan(
  action: "install" | "update",
  appId: string,
  version: string | null | undefined,
  repository: string | null | undefined,
  commit: string | null | undefined,
  composeSha256: string,
): Record<string, string> {
  return {
    action,
    app_id: appId,
    version: version ?? "",
    repository: repository ?? "",
    commit: commit ?? "",
    compose_sha256: composeSha256,
  };
}

export function appUninstallPlan(appId: string, project: string): Record<string, string> {
  return { action: "uninstall", app_id: appId, project };
}
