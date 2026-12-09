import type { PoolMember, StoragePool, StoragePoolDetail } from "../api/endpoints";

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
