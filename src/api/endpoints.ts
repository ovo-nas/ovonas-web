/**
 * Core API 端点与响应类型的单一事实来源。
 *
 * 目的：前端与后端（`crates/ovonas-core/src/api`）对齐时只需要看这一个文件。
 * 每个路径都显式标注方法、查询参数与响应形状；后端尚未实现的端点也先在这里
 * 声明，界面据此显示"后端未实现"空状态，而不是伪造数据。
 *
 * 约定：
 * - 所有路径都相对于 `/api/v1`（见 `client.ts` 的 `API_BASE`）；
 * - 路径参数一律 `encodeURIComponent`；
 * - 列表响应允许 `items` / 领域名（如 `devices`）两种外层键，客户端做归一化；
 * - 时间均为 RFC 3339 字符串。
 */

import type { Role } from "./types";

export type { Role };

/* ------------------------------------------------------------------ *
 * 通用
 * ------------------------------------------------------------------ */

/** 列表响应的推荐形状；客户端同时兼容裸数组与旧键名。 */
export interface ListResponse<T> {
  items: T[];
  total?: number;
}

/** `POST` 类操作返回的异步任务引用（Task Manager）。 */
export interface TaskReference {
  task_id?: string;
  /** 早期实现可能直接内联任务对象。 */
  task?: { id: string; kind: string; status: string };
}

/** 统一问题体，与 `crates/ovonas-common/src/error.rs` 对齐。 */
export interface ApiProblem {
  code: string;
  message: string;
  detail?: string;
  trace_id?: string;
}

/* ------------------------------------------------------------------ *
 * 存储（§4 / §21.3）
 * ------------------------------------------------------------------ */

export type SmartHealth = "passed" | "failed" | "unknown";

export interface SmartSummary {
  health: SmartHealth;
  temperature_celsius?: number | null;
  power_on_hours?: number | null;
  message?: string | null;
}

export type DeviceKind = "disk" | "partition" | "virtual" | "loop" | "optical" | "unknown";

export type StableIdKind = "by_id" | "partuuid" | "uuid";

/** `GET /api/v1/storage/devices` 的条目。 */
export interface StorageDevice {
  /** 稳定标识（优先 by-id）；不允许把 `/dev/sdX` 当作授权目标。 */
  id: string;
  /** 展示用路径，例如 `/dev/disk/by-id/ata-...`。 */
  path?: string | null;
  /** 内核名，仅用于排障展示。 */
  name?: string | null;
  model?: string | null;
  serial?: string | null;
  vendor?: string | null;
  /** 容量，字节。 */
  size_bytes?: number | null;
  kind?: DeviceKind;
  transport?: string | null;
  stable_id?: string | null;
  stable_id_kind?: StableIdKind | null;
  smart?: SmartSummary | null;
  /** 是否是系统盘（根 / boot / efi / swap 所在设备）。 */
  system_disk?: boolean;
  /** 是否被锁定（系统盘或用途无法判定）。 */
  locked?: boolean;
  /** 锁定原因，例如"根文件系统所在磁盘"。 */
  lock_reason?: string | null;
  mounted?: boolean;
  filesystem?: string | null;
  /** 设备或分区上现有文件系统的 UUID（未挂载也可能存在）。 */
  filesystem_uuid?: string | null;
  /** 被哪个存储池占用（名称或 id）。 */
  in_use_by?: string | null;
}

export type PoolStatus = "online" | "degraded" | "missing" | "unmounted";
export type PoolOrigin = "created" | "imported";
export type FilesystemKind = "ext4" | "btrfs";

export interface BtrfsProfiles {
  data: string;
  metadata: string;
}

export interface PoolCapacity {
  total_bytes?: number | null;
  used_bytes?: number | null;
  free_bytes?: number | null;
}

/** 池成员；列表接口可能只返回稳定标识字符串。 */
export interface PoolMember {
  id: string;
  path?: string | null;
  model?: string | null;
  serial?: string | null;
  size_bytes?: number | null;
  state?: "present" | "missing" | "unknown";
  smart?: SmartSummary | null;
}

/** `GET /api/v1/storage/pools` 的条目。 */
export interface StoragePool {
  id: string;
  name: string;
  /** 底层文件系统 UUID，稳定标识，与名称分离。 */
  fs_uuid: string;
  mount_path: string;
  filesystem: FilesystemKind;
  /** 列表接口可能是 `string[]`，详情接口可能是对象数组。 */
  members: Array<string | PoolMember>;
  profiles?: BtrfsProfiles | null;
  status: PoolStatus;
  origin?: PoolOrigin;
  capacity?: PoolCapacity | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** `GET /api/v1/storage/pools/{id}`。 */
export interface StorageAlert {
  id: string;
  pool_id: string;
  device: string;
  message: string;
  created_at: string;
  dismissed_at?: string | null;
}

export interface StoragePoolDetail extends Omit<StoragePool, "members"> {
  members: Array<string | PoolMember>;
  /** 成员设备详情（推荐键）。 */
  member_devices?: PoolMember[] | null;
}

/** 池操作。 */
export type PoolAction = "mount" | "unmount" | "scrub";

/* ------------------------------------------------------------------ *
 * 存储池创建计划与危险操作（与后端固定契约）
 *
 * POST /storage/pools/plan  body 见 [`PoolPlanRequest`]
 *   → { plan, target, operation_digest, warnings, blockers }
 * POST /storage/pools       body 见 [`CreatePoolRequest`] → { task_id }
 * POST /storage/pools/{id}/destroy → { task_id }
 * DELETE /storage/pools/{id}       → 只删除 ovoNAS 管理记录，不动数据
 * POST /storage/devices/{stable_id}/wipe body 见 [`WipeDeviceRequest`]
 * ------------------------------------------------------------------ */

/** `POST /storage/pools/plan` 请求体。 */
export interface PoolPlanRequest {
  name: string;
  filesystem: FilesystemKind;
  /** 设备稳定标识；禁止 `/dev/sdX`。 */
  devices: string[];
  mount_path: string;
  /** Btrfs Data profile：single / raid0 / raid1 / raid1c3 / raid1c4 / raid10。 */
  data_profile?: string;
  /** Btrfs Metadata profile；可选值同 Data。 */
  metadata_profile?: string;
}

/** 计划里的告警 / 阻断项；后端可能只给字符串，客户端统一归一化。 */
export interface PlanIssue {
  code?: string;
  message: string;
  detail?: string | null;
  /** 相关设备稳定标识（若后端提供）。 */
  device?: string | null;
}

/** 计划步骤；字段名未完全定稿，界面按 title/command/description 兼容读取。 */
export interface PlanStep {
  title?: string | null;
  label?: string | null;
  command?: string | null;
  description?: string | null;
  detail?: string | null;
}

/** `POST /storage/pools/plan` 响应。`plan` 形状由后端定义，界面做兼容渲染。 */
export interface PoolPlanResponse {
  plan: unknown;
  /** 重新认证使用的稳定目标（由后端给出，不能用前端拼的路径）。 */
  target: string;
  /** 计划摘要；创建请求必须原样回传，防止"授权 A 执行 B"。 */
  operation_digest: string;
  warnings: PlanIssue[];
  blockers: PlanIssue[];
}

/** `POST /storage/pools` 请求体：计划参数 + 授权票据。 */
export interface CreatePoolRequest extends PoolPlanRequest {
  ticket: string;
  operation_digest: string;
}

/** `POST /storage/pools/{id}/destroy` 请求体。 */
export interface DestroyPoolRequest {
  ticket: string;
  /** 与重新认证时提交的摘要一致。 */
  operation_digest?: string;
}

export interface StorageExpandRequest {
  /** 新加入 Btrfs 池的空闲磁盘稳定标识。 */
  device: string;
  ticket?: string;
  operation_digest?: string;
}

/** 磁盘擦除级别：只擦签名，或整盘写零。 */
export type WipeLevel = "signatures" | "full_zero";

/** `POST /storage/devices/{stable_id}/wipe` 请求体。 */
export interface WipeDeviceRequest {
  level: WipeLevel;
  ticket: string;
  operation_digest: string;
}

/** `POST /storage/devices/{stable_id}/partition` 请求体。 */
export interface PartitionDeviceRequest {
  ticket: string;
  operation_digest: string;
}

/* ------------------------------------------------------------------ *
 * 文件（§5 / §21.2）
 * ------------------------------------------------------------------ */

export type FileKind = "file" | "directory" | "symlink" | "other";

/** `POST /storage/pools/{id}/files/tasks`：后台复制/移动。 */
export interface TrashItem {
  trashed_name: string;
  original_path: string;
  trashed_to: string;
  deleted_at?: string | null;
  size_bytes: number;
  kind: FileKind;
  mode: number;
}

export interface FileTaskRequest {
  operation: "copy" | "move";
  source: string;
  destination: string;
  /** 目标存储池；缺省与源存储池相同。 */
  destination_pool_id?: string;
  overwrite?: boolean;
}

export interface FileEntry {
  name: string;
  kind: FileKind;
  size_bytes?: number | null;
  /** RFC 3339。 */
  modified_at?: string | null;
  /** 权限字符串，例如 `rw-r--r--` 或 `0755`。 */
  permissions?: string | null;
  mode?: string | null;
  uid?: number | null;
  gid?: number | null;
  /** 符号链接目标（仅用于展示，不跟随）。 */
  target?: string | null;
  etag?: string | null;
}

/** `GET /api/v1/files?pool=…&path=…`。 */
export interface FileListing {
  pool: string;
  path: string;
  entries: FileEntry[];
  parent?: string | null;
  etag?: string | null;
}

export interface FileListResponse {
  pool?: string;
  path?: string;
  entries?: FileEntry[];
  items?: FileEntry[];
  parent?: string | null;
  etag?: string | null;
}

/* ------------------------------------------------------------------ *
 * 运行时 / 用户态 Podman（§7）
 * ------------------------------------------------------------------ */

export interface ComposeStatus {
  installed: boolean;
  version?: string | null;
}

/** `GET /api/v1/runtime`。 */
export interface RuntimeStatus {
  /** 固定为 `podman`；未安装时为 `null`。 */
  runtime?: string | null;
  installed: boolean;
  running?: boolean;
  /** `rootless`（用户态）。 */
  mode?: string | null;
  /** 当前登录用户映射的宿主机 Linux 用户名。 */
  user?: string | null;
  uid?: number | null;
  version?: string | null;
  compose?: ComposeStatus | null;
  socket_path?: string | null;
  /** 当前用户的 rootless 存储目录。 */
  storage_path?: string | null;
  message?: string | null;
  checked_at?: string | null;
}

/** `GET /api/v1/runtime/containers`。 */
export interface ContainerStats {
  cpu_percent: number;
  memory_bytes: number;
  memory_limit_bytes: number;
  net_rx_bytes: number;
  net_tx_bytes: number;
}

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  /** `running` / `exited` / `created` / … */
  state: string;
  status?: string | null;
  ports?: string[] | null;
  app_id?: string | null;
  /** 带 `ovonas.managed=true` 标签的 ovoNAS 托管容器。 */
  managed?: boolean;
  project?: string | null;
  service?: string | null;
  image_id?: string | null;
  autostart?: boolean;
  stats?: ContainerStats | null;
  created_at?: string | null;
}

export interface CreateContainerRequest {
  name: string;
  image: string;
  ports: string[];
  env: string[];
  volumes: string[];
  command: string[];
  restart: string;
  autostart: boolean;
}

export interface RuntimeContainerCreated {
  id: string;
  name: string;
  message?: string | null;
}

export interface ImagePullOutcome {
  image: string;
  message?: string | null;
}

export type ComposeAction = "up" | "start" | "stop" | "restart" | "down" | "remove";
export interface ComposeProject {
  name: string;
  status: string;
  containers_total: number;
  containers_running: number;
  created_at?: string | null;
}
export interface ComposeOutcome {
  project: string;
  action: ComposeAction;
  message?: string | null;
}

export interface RuntimeNetwork {
  id: string;
  name: string;
  driver: string;
  subnets: string[];
}
export interface NetworkOutcome {
  name: string;
  action: "create" | "remove";
  message?: string | null;
}

export interface RuntimeProxyView {
  enabled: boolean;
  server: string;
  username: string;
  has_password: boolean;
  no_proxy: string[];
}
export interface RuntimeProxyInput {
  enabled: boolean;
  server: string;
  username: string;
  password?: string;
  no_proxy: string[];
}
export interface RuntimePreferences {
  mirrors: string[];
  proxy: RuntimeProxyView;
  service_enabled: boolean;
  auto_start: boolean;
  /** 选中的存储池 UUID；null 表示系统默认位置。 */
  storage_pool_id?: string | null;
  /** 当前用户态 Podman 实际数据存储路径。 */
  storage_path?: string | null;
}

export interface RegistryImage {
  name: string;
  description: string;
  pull_count: number;
  star_count: number;
  official: boolean;
  pull_ref: string;
}
export interface RegistrySearchResult {
  total: number;
  page: number;
  page_size: number;
  items: RegistryImage[];
}

export type RuntimeContainerAction = "start" | "stop" | "restart" | "remove";

/** `GET /api/v1/runtime/containers/{id}/logs`。 */
export interface ContainerLogs {
  container_id: string;
  logs: string;
  truncated: boolean;
}

/** 容器生命周期操作结果。 */
export interface RuntimeActionOutcome {
  container_id: string;
  action: RuntimeContainerAction;
  message?: string | null;
}

/** 用户态 Podman 镜像条目。 */
export interface RuntimeImageInfo {
  id: string;
  tags: string[];
  size_bytes?: number | null;
  created_at?: string | null;
}

export interface RuntimeImageList {
  items: RuntimeImageInfo[];
}

export interface ImageRemoveOutcome {
  image_id: string;
  message?: string | null;
}

export interface RuntimeInstallRequest {
  runtime: string;
}

/* ------------------------------------------------------------------ *
 * 应用商店（§8）
 * ------------------------------------------------------------------ */

export interface AppMetadata {
  website?: string | null;
  documentation?: string | null;
  repository?: string | null;
  source?: string | null;
}

export interface AppRequirements {
  runtime?: string | null;
  architecture?: string | null;
}

export interface AppMaintainer {
  name?: string | null;
  email?: string | null;
}

/** Catalog 条目；字段对应 §8.2。 */
export interface CatalogApp {
  id: string;
  name: string;
  description?: string | null;
  version?: string | null;
  category?: string | null;
  icon?: string | null;
  metadata?: AppMetadata | null;
  requirements?: AppRequirements | null;
  maintainer?: AppMaintainer | null;
  installed?: boolean;
  installed_version?: string | null;
  status?: string | null;
  repository?: string | null;
  commit?: string | null;
  updated_at?: string | null;
  /** 商店安装使用的固定 Compose 项目名。 */
  project?: string | null;
  /** 当前 catalog 中 compose.yaml 的 SHA-256（部署摘要绑定）。 */
  compose_sha256?: string | null;
}

/** `GET /api/v1/apps/{id}` 的扩展详情。 */
export interface AppDetail extends CatalogApp {
  compose?: string | null;
  readme?: string | null;
  env?: Array<{ key: string; label?: string | null; required?: boolean }> | null;
  risks?: string[] | null;
}

/* ------------------------------------------------------------------ *
 * 用户与用户组（§3）
 * ------------------------------------------------------------------ */

/** 与 `GET /api/v1/users` 的 `ManagedUserView` 对齐（不含 password_hash）。 */
export interface NasUser {
  id: number;
  username: string;
  display_name?: string | null;
  role: Role | string;
  host_uid?: number | null;
  host_gid?: number | null;
  disabled: boolean;
  /** 首次安装创建的受保护超级管理员：不可禁用、删除或降级。 */
  is_super_admin: boolean;
  created_at: string;
  updated_at: string;
  /** 仅单用户详情返回：删除所需的票据参数。 */
  deletion_hint?: {
    op: string;
    target: string;
    operation_digest: string;
  } | null;
}

export interface NasGroupMember {
  id: number;
  username: string;
  display_name?: string | null;
}

/** 与 `GET /api/v1/groups` 的 `GroupView` 对齐。 */
export interface NasGroup {
  id: number;
  name: string;
  gid: number;
  created_at: string;
  members: NasGroupMember[];
}

export interface CreateUserRequest {
  username: string;
  display_name?: string;
  role?: Role;
  host_uid?: number;
  host_gid?: number;
  password: string;
  disabled?: boolean;
}

export interface NextHostIds {
  host_uid: number;
  host_gid: number;
}

export interface UpdateUserRequest {
  username?: string;
  display_name?: string;
  role?: Role;
  host_uid?: number;
  host_gid?: number;
  password?: string;
  disabled?: boolean;
}

export interface CreateGroupRequest {
  name: string;
  gid?: number;
}

/* ------------------------------------------------------------------ *
 * 审计归档
 * ------------------------------------------------------------------ */

export interface AuditArchiveRecord {
  id: string;
  created_at: string;
  file_name: string;
  from_at?: string | null;
  to_at: string;
  rows_count: number;
  bytes: number;
  sha256: string;
  trigger: "manual" | "age" | "size" | string;
}

export interface AuditArchivePolicyData {
  enabled: boolean;
  by_size: boolean;
  size_threshold_mb: number;
  by_age: boolean;
  age_threshold_days: number;
  keep_archives: number;
  updated_at?: string | null;
  archive_dir: string;
  last_archive?: AuditArchiveRecord | null;
}

export interface AuditArchivePolicyUpdate {
  enabled: boolean;
  by_size: boolean;
  size_threshold_mb: number;
  by_age: boolean;
  age_threshold_days: number;
  keep_archives: number;
  ticket?: string;
  operation_digest?: string;
}

export interface AuditArchiveList {
  items: AuditArchiveRecord[];
  total: number;
}

/* ------------------------------------------------------------------ *
 * 系统设置 / 网络 / 服务
 * ------------------------------------------------------------------ */

export interface SettingsAuthView {
  session_absolute_hours: number;
  session_idle_minutes: number;
  login_max_failures: number;
  lockout_minutes: number;
  pam_service: string;
}

export interface SettingsStorageView {
  pool_root: string;
  strict_pool_root: boolean;
}

export interface SettingsView {
  bind: string;
  http_bind?: string | null;
  hostname: string;
  storage: SettingsStorageView;
  auth: SettingsAuthView;
  version: string;
  restart_required: boolean;
}

export interface UpdateSettingsRequest {
  hostname?: string;
  session_idle_minutes?: number;
  storage?: { strict_pool_root?: boolean };
}

export interface NetworkInterfaceAddress {
  address: string;
  prefix_len: number;
  family: string;
}

export interface NetworkInterface {
  name: string;
  mac?: string | null;
  up: boolean;
  loopback: boolean;
  addresses: NetworkInterfaceAddress[];
  mtu?: number | null;
  speed_mbps?: number | null;
  duplex?: string | null;
  oper_state: string;
  carrier?: boolean | null;
}

export interface NetworkGateway {
  interface: string;
  family: "ipv4" | "ipv6" | string;
  gateway: string;
  metric: number;
}

export interface NetworkInterfaceConfig {
  name: string;
  mtu: number;
  ipv4_mode: "dhcp" | "static" | "disabled" | string;
  ipv4_addresses: string[];
  ipv6_mode: "dhcp" | "static" | "disabled" | string;
  ipv6_addresses: string[];
}

export interface NetworkDnsConfig {
  mode: "auto" | "manual" | string;
  servers: string[];
  search_domains: string[];
  encryption: "none" | "dot" | "doh" | string;
  tls_hostname: string;
  doh_provider: string;
}

export interface NetworkConfig {
  interfaces: NetworkInterfaceConfig[];
  gateways: NetworkGateway[];
  dns: NetworkDnsConfig;
  performance_mode: "balanced" | "throughput" | "low_latency" | string;
}

export interface NetworkPendingChange {
  change_id: string;
  created_at: string;
  expires_at: string;
  config: NetworkConfig;
}

export interface NetworkConfigureResult {
  change_id: string;
  created_at: string;
  expires_at: string;
  config: NetworkConfig;
  changed_interfaces: string[];
}

export interface NetworkConfirmResult {
  change_id: string;
  confirmed: boolean;
}

export interface NetworkRollbackResult {
  change_id?: string | null;
  rolled_back: boolean;
}

export interface NetworkInfo {
  hostname: string;
  interfaces: NetworkInterface[];
  default_gateway?: string | null;
  gateway_interface?: string | null;
  dns_servers: string[];
  search_domains: string[];
  gateways: NetworkGateway[];
  dns_over_tls: boolean;
  dns_encryption: string;
  performance_mode: string;
  config: NetworkConfig;
  pending_change?: NetworkPendingChange | null;
}

export interface ServiceStatusItem {
  unit: string;
  description?: string | null;
  load_state: string;
  active_state: string;
  sub_state?: string | null;
  unit_file_state?: string | null;
  present: boolean;
}

export interface ServiceStatusList {
  services: ServiceStatusItem[];
}

/* ------------------------------------------------------------------ *
 * 依赖检查与审计（§10 / §13）
 * ------------------------------------------------------------------ */

export type DependencyStatus = "ok" | "missing" | "degraded" | "unknown" | "unsupported";

/** 与 `DependencyItemView` 对齐：能力、程序、等级与是否可用。 */
export interface DependencyItem {
  capability: string;
  program: string;
  /** `required` / `optional` / `recommended` / `conflict`。 */
  class: string;
  present: boolean;
  version?: string | null;
  path?: string | null;
  note?: string | null;
}

export interface DependenciesResult {
  distro?: {
    id: string;
    id_like: string[];
    pretty_name: string;
  } | null;
  items: DependencyItem[];
  missing_required?: string[];
  missing_optional?: string[];
  install_packages?: string[];
  install_command?: string | null;
  checked_at?: string | null;
}

export interface AuditActor {
  kind: string;
  name: string;
  uid?: number | null;
}

export interface AuditEvent {
  id: string;
  at: string;
  source: string;
  actor: AuditActor;
  action: string;
  target?: string | null;
  outcome: string;
  request_id?: string | null;
  detail?: unknown;
}

/* ------------------------------------------------------------------ *
 * 重新认证（§21.1）
 * ------------------------------------------------------------------ */

/** 已确认的高危操作类型；新增时需同步 Helper 的 OperationKind。 */
export type ReauthOperation =
  | "storage.pool.create"
  | "storage.pool.delete"
  | "storage.pool.destroy"
  | "storage.pool.unmount"
  | "storage.disk.wipe"
  | "storage.filesystem.check"
  | "storage.btrfs.device_add"
  | "storage.btrfs.device_remove"
  | "storage.mount"
  | "storage.unmount"
  | "app.install"
  | "app.update"
  | "app.uninstall"
  | "container.start"
  | "container.stop"
  | "container.restart"
  | "container.remove"
  | "container.create"
  | "image.remove"
  | "image.pull"
  | "compose.manage"
  | "network.manage"
  | "runtime.settings"
  | "config.restore"
  | "file.delete"
  | "file.purge"
  | "user.create"
  | "user.update"
  | "user.delete"
  | "audit.clear"
  | "audit.archive";

export interface ReauthRequest {
  /** 宿主机用户名；缺省时后端使用当前登录名。 */
  admin_user?: string;
  password: string;
  op: ReauthOperation | string;
  /** 稳定目标标识（禁止 `/dev/sdX`）。 */
  target: string;
  /** 操作摘要，防止"授权 A 执行 B"。 */
  operation_digest: string;
}

export interface ReauthResponse {
  token: string;
  op: string;
  target: string;
  expires_at: string;
}

/* ------------------------------------------------------------------ *
 * 文件共享（§6）
 * ------------------------------------------------------------------ */

export type ShareProtocol = "smb" | "webdav" | "ftp" | "nfs";

export interface Share {
  id: string;
  name: string;
  protocol: ShareProtocol;
  pool_id: string;
  /** 仅 NFS 使用；SMB / WebDAV / FTP 恒为空（池根入口 + 系统权限隔离）。 */
  path: string;
  read_only: boolean;
  enabled: boolean;
  comment?: string;
  nfs_clients: string;
  created_at: string;
  updated_at: string;
}

export interface ShareService {
  protocol: ShareProtocol;
  enabled: boolean;
  scheme: string;
  bind?: string | null;
  endpoint?: string | null;
  tls: boolean;
  detail?: string | null;
}

export interface ShareList {
  items: Share[];
  services: ShareService[];
}

export interface CreateShareRequest {
  name: string;
  protocol: ShareProtocol;
  pool_id: string;
  path?: string;
  read_only?: boolean;
  enabled?: boolean;
  comment?: string;
  nfs_clients?: string;
}

export interface UpdateShareRequest {
  name?: string;
  path?: string;
  read_only?: boolean;
  enabled?: boolean;
  comment?: string;
  nfs_clients?: string;
}

/* ------------------------------------------------------------------ *
 * 首次安装引导
 * ------------------------------------------------------------------ */

export interface SetupStatus {
  needs_setup: boolean;
  version: string;
}

export interface SetupAdminRequest {
  username: string;
  display_name?: string;
  password: string;
  /** 宿主机 UID/GID；留空自动分配并创建 Linux 账号。 */
  host_uid?: number;
  host_gid?: number;
  /** 宿主机 /var/lib/ovonas/setup-token（root 0600）内容。 */
  setup_token: string;
}

/* ------------------------------------------------------------------ *
 * 端点表
 * ------------------------------------------------------------------ */

const enc = encodeURIComponent;

export const ENDPOINTS = {
  /* 基础 */
  health: "/health",
  systemInfo: "/system/info",
  dependencies: "/dependencies",
  tasks: "/tasks",
  task: (id: string) => `/tasks/${enc(id)}`,

  /* 首次安装引导（仅存在账号前可用） */
  setupStatus: "/setup/status",
  setupAdmin: "/setup/admin",

  /* 认证 */
  login: "/auth/login",
  logout: "/auth/logout",
  session: "/auth/session",
  reauth: "/auth/reauth",

  /* 审计：优先 `/audit/events`，兼容需求中的 `/audit` 别名 */
  auditEvents: (limit: number) => `/audit/events?limit=${limit}`,
  auditLegacy: (limit: number) => `/audit?limit=${limit}`,
  auditQuery: (query: string) => `/audit/events?${query}`,
  auditClear: "/audit/clear",
  auditArchivePolicy: "/audit/archive/policy",
  auditArchives: "/audit/archive/archives",
  auditArchiveRun: "/audit/archive/run",

  /* 存储 */
  storageDevices: "/storage/devices",
  storagePools: "/storage/pools",
  storagePool: (id: string) => `/storage/pools/${enc(id)}`,
  storagePoolMount: (id: string) => `/storage/pools/${enc(id)}/mount`,
  storagePoolUnmount: (id: string) => `/storage/pools/${enc(id)}/unmount`,
  storageAlerts: "/storage/alerts",
  storageAlertDismiss: (id: string) => `/storage/alerts/${enc(id)}/dismiss`,
  storagePoolScrub: (id: string) => `/storage/pools/${enc(id)}/scrub`,
  storagePoolDestroy: (id: string) => `/storage/pools/${enc(id)}/destroy`,
  storagePoolExpand: (id: string) => `/storage/pools/${enc(id)}/expand`,
  storagePoolsPlan: "/storage/pools/plan",
  storageDeviceWipe: (stableId: string) => `/storage/devices/${enc(stableId)}/wipe`,
  storageDevicePartition: (stableId: string) =>
    `/storage/devices/${enc(stableId)}/partition`,

  /* 文件：以池为根，逻辑路径作为查询参数，避免把宿主机路径拼进 URL */
  files: (poolId: string, path: string) =>
    `/storage/pools/${enc(poolId)}/files?path=${encodeURIComponent(path)}`,
  fileDelete: (poolId: string, path: string) =>
    `/storage/pools/${enc(poolId)}/files?path=${encodeURIComponent(path)}`,
  fileMkdir: (poolId: string) => `/storage/pools/${enc(poolId)}/dirs`,
  fileUpload: (poolId: string, path: string) =>
    `/storage/pools/${enc(poolId)}/files?path=${encodeURIComponent(path)}`,
  fileContent: (poolId: string, path: string) =>
    `/storage/pools/${enc(poolId)}/files/content?path=${encodeURIComponent(path)}`,
  fileTasks: (poolId: string) => `/storage/pools/${enc(poolId)}/files/tasks`,
  filePurge: (poolId: string, path: string) =>
    `/storage/pools/${enc(poolId)}/files/purge?path=${encodeURIComponent(path)}`,
  filePurgeBatch: `/storage/files/purge`,
  fileRename: (poolId: string) => `/storage/pools/${enc(poolId)}/files/rename`,
  trash: (poolId: string) => `/storage/pools/${enc(poolId)}/trash`,
  trashRestore: (poolId: string) => `/storage/pools/${enc(poolId)}/trash/restore`,

  /* 运行时 */
  runtime: "/runtime",
  runtimeInstall: "/runtime/install",
  runtimeContainers: "/runtime/containers",
  runtimeContainerLogs: (id: string) => `/runtime/containers/${enc(id)}/logs`,
  runtimeContainerCreate: "/runtime/containers",
  runtimeContainerAction: (id: string, action: RuntimeContainerAction) =>
    `/runtime/containers/${enc(id)}/${action}`,
  runtimeImages: "/runtime/images",
  runtimeImagePull: "/runtime/images/pull",
  runtimeImageRemove: (id: string) => `/runtime/images/${enc(id)}/remove`,
  runtimeCompose: "/runtime/compose",
  runtimeComposeAction: (project: string, action: ComposeAction) =>
    `/runtime/compose/${enc(project)}/${enc(action)}`,
  runtimeNetworks: "/runtime/networks",
  runtimeNetwork: (name: string) => `/runtime/networks/${enc(name)}`,
  runtimePreferences: "/runtime/preferences",
  runtimePreferencesMirrors: "/runtime/preferences/mirrors",
  runtimePreferencesProxy: "/runtime/preferences/proxy",
  runtimePreferencesService: "/runtime/preferences/service",
  runtimePreferencesStorage: "/runtime/preferences/storage",
  runtimeRegistrySearch: (query: { q?: string; page?: number; page_size?: number }) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.page) params.set("page", String(query.page));
    if (query.page_size) params.set("page_size", String(query.page_size));
    const text = params.toString();
    return `/runtime/registry/search${text ? `?${text}` : ""}`;
  },

  /* 应用 */
  apps: "/apps",
  app: (id: string) => `/apps/${enc(id)}`,
  appInstall: (id: string) => `/apps/${enc(id)}/install`,
  appUpdate: (id: string) => `/apps/${enc(id)}/update`,
  appUninstall: (id: string) => `/apps/${enc(id)}/uninstall`,

  /* 系统设置 / 网络 / 服务 */
  settings: "/settings",
  network: "/network",
  networkConfig: "/network/config",
  networkConfirm: "/network/confirm",
  networkRollback: "/network/rollback",
  services: "/services",

  /* 文件共享 */
  shares: "/shares",
  share: (id: string) => `/shares/${enc(id)}`,

  /* 用户 */
  users: "/users",
  usersNextHostIds: "/users/next-host-ids",
  user: (id: number | string) => `/users/${enc(String(id))}`,
  groups: "/groups",
  group: (id: number | string) => `/groups/${enc(String(id))}`,
  groupMember: (id: number | string, userId: number | string) =>
    `/groups/${enc(String(id))}/members/${enc(String(userId))}`,
} as const;

/** 审计接口的备用路径，空状态里一并展示。 */
export const AUDIT_PATHS = ["/api/v1/audit/events?limit=", "/api/v1/audit?limit="] as const;
