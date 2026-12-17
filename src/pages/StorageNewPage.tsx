import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  ApiError,
  createStoragePool,
  isEndpointMissing,
  listStorageDevices,
  planStoragePool,
  taskIdOf,
} from "../api/client";
import {
  ENDPOINTS,
  type FilesystemKind,
  type PoolPlanRequest,
  type StorageDevice,
} from "../api/endpoints";
import type { Task } from "../api/types";
import { Icon } from "../components/Icon";
import { Notice, type ActionNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { Select } from "../components/Select";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../components/PageState";
import { useReauth } from "../components/ReauthProvider";
import { StatusBadge } from "../components/StatusBadge";
import { TaskProgress, poolIdFromTask } from "../components/TaskProgress";
import { formatBytes } from "../lib/format";
import { smartLabel, smartTone } from "../lib/status";
import {
  BTRFS_PROFILES,
  deviceBlockReason,
  deviceLabel,
  profileIssue,
  profileLabel,
  readPlan,
} from "../lib/storage";
import { navigate, storageHash, storageNewHash } from "../routes";

type StepKey = "basics" | "devices" | "mount" | "profiles" | "review";

interface Step {
  key: StepKey;
  label: string;
}

interface SubmitError {
  code?: string;
  message: string;
  detail?: string;
}

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function mountSuggestion(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `/mnt/${slug}` : "";
}

function validateName(name: string, filesystem: FilesystemKind): string | null {
  if (!name) return "请输入存储池名称";
  if (!NAME_PATTERN.test(name)) {
    return "名称只能包含字母、数字、点、下划线与连字符，并以字母或数字开头";
  }
  if (name.length > 64) return "名称最多 64 个字符";
  if (filesystem === "ext4" && name.length > 16) {
    return "ext4 卷标最多 16 个字符，请缩短名称";
  }
  return null;
}

function validateMountPath(path: string): string | null {
  if (!path) return "请输入挂载路径";
  if (!path.startsWith("/")) return "挂载路径必须是绝对路径";
  if (/\s/.test(path)) return "挂载路径不能包含空白字符";
  if (path === "/") return "不能把存储池挂载到 /";
  if (path.split("/").includes("..")) return "挂载路径不能包含 ..";
  if (path.length > 1 && path.endsWith("/")) return "挂载路径不要以 / 结尾";
  return null;
}

function filesystemLead(filesystem: FilesystemKind): string {
  return filesystem === "ext4"
    ? "单盘、成熟稳定；不支持多盘与 Data/Metadata profile。"
    : "支持多盘、校验与 Data/Metadata profile；RAID 不是备份。";
}

function kindText(kind: string | undefined): string {
  switch (kind) {
    case "disk":
      return "磁盘";
    case "partition":
      return "分区";
    case "virtual":
      return "虚拟盘";
    case "loop":
      return "loop";
    case "optical":
      return "光驱";
    default:
      return kind ?? "设备";
  }
}

/* ------------------------------------------------------------------ *
 * 入口：向导 / 创建任务进度
 * ------------------------------------------------------------------ */

export function StorageNewPage({ taskId }: { taskId: string | null }) {
  return taskId ? <StorageCreateTaskPage taskId={taskId} /> : <StorageWizard />;
}

/** 刷新后按 task_id 继续查看创建任务。 */
function StorageCreateTaskPage({ taskId }: { taskId: string }) {
  const queryClient = useQueryClient();
  const [createdPoolId, setCreatedPoolId] = useState<string | null>(null);

  const handleSettled = useCallback(
    (task: Task) => {
      void queryClient.invalidateQueries({ queryKey: ["storage", "pools"] });
      void queryClient.invalidateQueries({ queryKey: ["storage", "devices"] });
      if (task.status === "succeeded") setCreatedPoolId(poolIdFromTask(task));
    },
    [queryClient],
  );

  return (
    <div className="stack">
      <PageHeader
        back={{ href: storageHash(), label: "返回存储" }}
        eyebrow="创建存储池"
        title="创建任务"
        lead="创建是分步高危操作：计划（不落盘）→ 重新认证 → 执行。任务在后台推进，关闭页面不会中断。"
        actions={
          <a className="button button--outline" href={storageNewHash()}>
            <Icon name="plus" size={16} /> 再创建一个
          </a>
        }
      />

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">任务进度</h2>
            <p className="card__hint">
              本页记录 task_id，刷新或稍后从历史链接打开都会继续查询同一个任务。
            </p>
          </div>
        </div>
        <TaskProgress taskId={taskId} label="创建存储池" onSettled={handleSettled} />
        <div className="button-row">
          <a className="button button--outline" href={storageHash()}>
            查看存储池列表
          </a>
          {createdPoolId ? (
            <a className="button button--solid" href={storageHash(createdPoolId)}>
              打开新建的存储池
            </a>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 创建向导
 * ------------------------------------------------------------------ */

function StorageWizard() {
  const { requestReauth } = useReauth();
  const queryClient = useQueryClient();

  const [name, setName] = useState("");
  const [filesystem, setFilesystem] = useState<FilesystemKind>("btrfs");
  const [selected, setSelected] = useState<string[]>([]);
  const [mountPath, setMountPath] = useState("");
  const [mountTouched, setMountTouched] = useState(false);
  const [dataProfile, setDataProfile] = useState("single");
  const [metadataProfile, setMetadataProfile] = useState("single");
  const [profileTouched, setProfileTouched] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [showVirtual, setShowVirtual] = useState(false);

  const devicesQuery = useQuery({
    queryKey: ["storage", "devices"],
    queryFn: ({ signal }) => listStorageDevices(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const devices = devicesQuery.data ?? [];

  const nameValue = name.trim();
  const nameIssue = validateName(nameValue, filesystem);
  const deviceIssue =
    selected.length === 0
      ? "请至少选择一块设备"
      : filesystem === "ext4" && selected.length !== 1
        ? "ext4 只能使用单块设备"
        : null;
  const mountIssue = validateMountPath(mountPath.trim());
  const dataIssue =
    filesystem === "btrfs" ? profileIssue(dataProfile, selected.length) : null;
  const metadataIssue =
    filesystem === "btrfs" ? profileIssue(metadataProfile, selected.length) : null;
  const formReady = !nameIssue && !deviceIssue && !mountIssue && !dataIssue && !metadataIssue;

  const steps = useMemo<Step[]>(() => {
    const list: Step[] = [
      { key: "basics", label: "名称与文件系统" },
      { key: "devices", label: "选择设备" },
      { key: "mount", label: "挂载路径" },
    ];
    if (filesystem === "btrfs") list.push({ key: "profiles", label: "Btrfs Profile" });
    list.push({ key: "review", label: "计划预览" });
    return list;
  }, [filesystem]);

  const safeStepIndex = Math.min(stepIndex, steps.length - 1);
  const currentKey = steps[safeStepIndex]?.key ?? "basics";

  // 文件系统切换后步骤数量会变（ext4 跳过 profile），把游标夹回有效范围。
  useEffect(() => {
    setStepIndex((value) => Math.min(value, steps.length - 1));
  }, [steps.length]);

  // ext4 只允许一块盘。
  useEffect(() => {
    if (filesystem !== "ext4") return;
    setSelected((value) => value.slice(0, 1));
  }, [filesystem]);

  // 名称变化时同步建议挂载点，用户手动改过就不再覆盖。
  useEffect(() => {
    if (mountTouched) return;
    setMountPath(mountSuggestion(nameValue));
  }, [nameValue, mountTouched]);

  // 设备数量变化后，把不再成立的 profile 降级为 single。
  useEffect(() => {
    setDataProfile((value) => (profileIssue(value, selected.length) ? "single" : value));
    setMetadataProfile((value) => {
      if (profileIssue(value, selected.length)) return "single";
      if (!profileTouched && value === "single" && selected.length >= 2) return "raid1";
      return value;
    });
  }, [selected.length, profileTouched]);

  const planPayload = useMemo<PoolPlanRequest | null>(() => {
    if (!formReady) return null;
    const payload: PoolPlanRequest = {
      name: nameValue,
      filesystem,
      devices: selected,
      mount_path: mountPath.trim(),
    };
    if (filesystem === "btrfs") {
      payload.data_profile = dataProfile;
      payload.metadata_profile = metadataProfile;
    }
    return payload;
  }, [formReady, nameValue, filesystem, selected, mountPath, dataProfile, metadataProfile]);

  const planQuery = useQuery({
    queryKey: ["storage", "plan", planPayload],
    queryFn: ({ signal }) => {
      if (!planPayload) throw new Error("计划参数不完整");
      return planStoragePool(planPayload, signal);
    },
    enabled: planPayload !== null && currentKey === "review",
    retry: false,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });

  const plan = planQuery.data ?? null;
  const planView = useMemo(() => (plan ? readPlan(plan.plan) : null), [plan]);
  const blockers = plan?.blockers ?? [];
  const warnings = plan?.warnings ?? [];

  const selectedDevices = useMemo(
    () => devices.filter((device) => device.stable_id && selected.includes(device.stable_id)),
    [devices, selected],
  );

  const toggleDevice = (stableId: string) => {
    setSubmitError(null);
    setSelected((value) => {
      if (filesystem === "ext4") return value.includes(stableId) ? [] : [stableId];
      return value.includes(stableId)
        ? value.filter((entry) => entry !== stableId)
        : [...value, stableId];
    });
  };

  const stepIssue =
    currentKey === "basics"
      ? nameIssue
      : currentKey === "devices"
        ? deviceIssue
        : currentKey === "mount"
          ? mountIssue
          : currentKey === "profiles"
            ? (dataIssue ?? metadataIssue)
            : null;

  const goNext = () => {
    if (stepIssue) return;
    setSubmitError(null);
    setStepIndex((value) => Math.min(value + 1, steps.length - 1));
  };

  const goBack = () => {
    setSubmitError(null);
    setStepIndex((value) => Math.max(value - 1, 0));
  };

  const handleCreate = async () => {
    if (!plan || !planPayload || submitting) return;
    if (plan.blockers.length > 0) return;

    setSubmitting(true);
    setSubmitError(null);
    setNotice(null);

    try {
      const authorized = await requestReauth({
        op: "storage.pool.create",
        target: plan.target,
        actionLabel: `创建存储池「${planPayload.name}」`,
        summary: (
          <>
            {planPayload.filesystem} · {planPayload.devices.length} 块设备 ·{" "}
            {planPayload.mount_path}
            {planPayload.filesystem === "btrfs"
              ? ` · ${profileLabel(planPayload.data_profile)} / ${profileLabel(planPayload.metadata_profile)}`
              : ""}
          </>
        ),
        digest: { ...planPayload, operation_digest: plan.operation_digest },
        // 计划摘要由后端生成，原样用于重新认证与创建请求。
        operationDigest: plan.operation_digest,
      });
      if (!authorized) return;

      const result = await createStoragePool({
        ...planPayload,
        ticket: authorized.token,
        operation_digest: plan.operation_digest,
      });
      const taskId = taskIdOf(result);
      if (!taskId) {
        setSubmitError({
          message: "创建请求已提交，但 Core 没有返回 task_id，无法跟踪进度。",
          detail: "请到任务列表确认是否已经开始执行。",
        });
        return;
      }

      await queryClient.invalidateQueries({ queryKey: ["storage", "pools"] });
      navigate(storageNewHash(taskId));
    } catch (error) {
      if (isEndpointMissing(error)) {
        setNotice({
          tone: "pending",
          title: "后端未实现",
          message:
            "重新认证已通过，但创建接口尚未提供；ticket 约 120 秒后失效，届时需要重新验证。",
          method: "POST",
          path: ENDPOINTS.storagePools,
        });
      } else if (error instanceof ApiError) {
        setSubmitError({ code: error.code, message: error.message, detail: error.detail });
      } else {
        setSubmitError({ message: "创建存储池失败，请稍后重试" });
      }
    } finally {
      setSubmitting(false);
    }
  };

  /* ---------- 各步骤 ---------- */

  const renderBasics = () => (
    <div className="stack">
      <label className="field">
        <span>存储池名称</span>
        <input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setSubmitError(null);
          }}
          placeholder="tank"
          autoComplete="off"
          autoFocus
        />
      </label>
      <p className="muted">
        名称用于 ovoNAS 管理记录与挂载目录，不等同于文件系统 UUID；创建后不做重命名。
      </p>

      <div>
        <p className="field-label">文件系统</p>
        <div className="choice-grid">
          {(["btrfs", "ext4"] as const).map((option) => {
            const active = filesystem === option;
            return (
              <button
                type="button"
                key={option}
                className={`choice${active ? " choice--active" : ""}`}
                aria-pressed={active}
                onClick={() => {
                  setFilesystem(option);
                  setSubmitError(null);
                  if (option === "ext4") {
                    setDataProfile("single");
                    setMetadataProfile("single");
                  }
                }}
              >
                <span className="choice__title mono">{option}</span>
                <span className="choice__note">{filesystemLead(option)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {nameIssue ? (
        <p className="field-error" role="alert">
          {nameIssue}
        </p>
      ) : null}
    </div>
  );

  const renderDevices = () => {
    if (devicesQuery.isPending) {
      return <TableSkeleton rows={4} columns={4} label="正在读取块设备…" />;
    }
    if (isEndpointMissing(devicesQuery.error)) {
      return (
        <PendingPanel
          method="GET"
          path={ENDPOINTS.storageDevices}
          description="需要返回型号、容量、稳定标识、SMART 健康、系统盘标记与锁定原因。"
          onRetry={() => void devicesQuery.refetch()}
        />
      );
    }
    if (devicesQuery.isError) {
      return (
        <ErrorPanel
          error={devicesQuery.error}
          title="无法读取块设备"
          hint="检查 Helper 是否以 root 运行，以及它能否读取 sysfs / udev。"
          onRetry={() => void devicesQuery.refetch()}
        />
      );
    }

    const physicalDisks = devices.filter(
      (device) =>
        device.kind !== "partition" &&
        device.kind !== "loop" &&
        device.kind !== "optical",
    );
    const availableDisks = physicalDisks.filter(
      (device) => Boolean(device.stable_id) && deviceBlockReason(device) === null,
    );
    const protectedDisks = physicalDisks.filter(
      (device) => !availableDisks.includes(device),
    );
    const virtualDevices = devices.filter(
      (device) =>
        device.kind === "loop" ||
        device.kind === "optical" ||
        device.kind === "partition",
    );

    if (devices.length === 0) {
      return (
        <EmptyPanel
          icon="storage"
          title="没有可用的块设备"
          description="未找到稳定标识的整盘会被拒绝作为创建目标；请检查设备发现权限。"
          action={
            <button
              type="button"
              className="button button--outline"
              onClick={() => void devicesQuery.refetch()}
            >
              重新扫描
            </button>
          }
        />
      );
    }

    return (
      <div className="stack">
        <div className="device-layout">
          <div className="device-section__head">
            <div>
              <h3 className="device-section__title">可选择的空闲磁盘</h3>
              <p className="card__hint">
                {filesystem === "ext4"
                  ? "ext4 只能选择一块磁盘。"
                  : "可多选磁盘创建 Btrfs 存储池。"}
              </p>
            </div>
            <span className="tag">{availableDisks.length} 块</span>
          </div>

          {availableDisks.length === 0 ? (
            <div className="device-empty">
              当前没有可选用的空闲磁盘；系统盘、已锁定、已挂载或已被存储池占用的设备已折叠到下方。
            </div>
          ) : (
            <div className="device-grid">
              {availableDisks.map((device) => {
                const stableId = device.stable_id ?? "";
                const checked = selected.includes(stableId);
                const health = device.smart?.health;
                return (
                  <label
                    key={device.id}
                    className={`device-card device-card--selectable${checked ? " device-card--selected" : ""}`}
                  >
                    <input
                      type={filesystem === "ext4" ? "radio" : "checkbox"}
                      name="pool-device"
                      checked={checked}
                      onChange={() => {
                        if (stableId) toggleDevice(stableId);
                      }}
                      aria-label={`选择 ${device.model ?? device.name ?? stableId}`}
                    />
                    <header className="device-card__head">
                      <div className="device-card__identity">
                        <div className="device-card__title">
                          {device.model ?? "未知型号"}
                        </div>
                        <div className="device-card__meta mono">
                          {device.name ?? device.path ?? device.id}
                          <span className="tag tag--inline">
                            {kindText(device.kind)}
                          </span>
                        </div>
                      </div>
                      <div className="device-card__size">
                        {formatBytes(device.size_bytes)}
                      </div>
                    </header>
                    <div className="device-card__badges">
                      <StatusBadge
                        tone={smartTone(health)}
                        title={device.smart?.message ?? undefined}
                      >
                        SMART {smartLabel(health)}
                      </StatusBadge>
                      {device.smart?.temperature_celsius !== null &&
                      device.smart?.temperature_celsius !== undefined ? (
                        <span className="tag">
                          {device.smart.temperature_celsius} °C
                        </span>
                      ) : null}
                      {device.transport ? (
                        <span className="tag">{device.transport}</span>
                      ) : null}
                      {checked ? <span className="tag">已选择</span> : null}
                    </div>
                    <div className="device-card__stable mono" title="稳定标识">
                      {deviceLabel(device)}
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {protectedDisks.length > 0 ? (
            <details className="device-more">
              <summary>
                受保护 / 不可用设备（{protectedDisks.length}）
                <span className="muted"> · 系统盘、已锁定、已挂载或已被池占用</span>
              </summary>
              <div className="device-grid device-grid--protected">
                {protectedDisks.map((device) => {
                  const reason = deviceBlockReason(device) ?? "不可用";
                  return (
                    <article
                      className="device-card device-card--protected"
                      key={device.id}
                    >
                      <header className="device-card__head">
                        <div className="device-card__identity">
                          <div className="device-card__title">
                            {device.model ?? "未知型号"}
                          </div>
                          <div className="device-card__meta mono">
                            {device.name ?? device.path ?? device.id}
                            <span className="tag tag--inline">
                              {kindText(device.kind)}
                            </span>
                          </div>
                        </div>
                        <div className="device-card__size">
                          {formatBytes(device.size_bytes)}
                        </div>
                      </header>
                      <div className="device-card__stable mono" title="稳定标识">
                        {deviceLabel(device)}
                      </div>
                      <p className="device-card__reason" title={reason}>
                        <Icon name="lock" size={12} /> {reason}
                      </p>
                    </article>
                  );
                })}
              </div>
            </details>
          ) : null}

          {virtualDevices.length > 0 ? (
            <div className="device-virtual">
              <button
                type="button"
                className="text-link"
                onClick={() => setShowVirtual((current) => !current)}
              >
                {showVirtual ? "隐藏" : "显示"} 额外设备（loop / 光驱 / 分区，{virtualDevices.length}）
              </button>
              {showVirtual ? (
                <div className="device-virtual__list">
                  {virtualDevices.map((device) => (
                    <div className="device-virtual__row" key={device.id}>
                      <span className="mono">{device.name ?? device.id}</span>
                      <span>{kindText(device.kind)}</span>
                      <span>{formatBytes(device.size_bytes)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <p className="muted">
          {filesystem === "ext4"
            ? "ext4 只能选择一块设备；已锁定、系统盘与已被池占用的设备不可选。"
            : "可多选；系统盘、已锁定、已挂载与已被池占用的设备不可选。"}
        </p>
        {deviceIssue ? (
          <p className="field-error" role="alert">
            {deviceIssue}
          </p>
        ) : null}
      </div>
    );
  };

  const renderMount = () => (
    <div className="stack">
      <label className="field">
        <span>挂载路径</span>
        <input
          value={mountPath}
          onChange={(event) => {
            setMountTouched(true);
            setMountPath(event.target.value);
            setSubmitError(null);
          }}
          placeholder="/mnt/tank"
          className="mono"
          autoComplete="off"
        />
      </label>
      <p className="muted">
        必须是绝对路径，且不能与现有挂载点重叠；建议放在 <code>/mnt</code> 下。
        卸载后数据仍保留在成员设备上，重新挂载即恢复访问。
      </p>
      {mountIssue ? (
        <p className="field-error" role="alert">
          {mountIssue}
        </p>
      ) : null}
    </div>
  );

  const renderProfiles = () => (
    <div className="stack">
      <div className="profile-grid">
        <div className="field">
          <span>Data profile</span>
          <Select
            value={dataProfile}
            options={BTRFS_PROFILES.map((option) => ({
              value: option.value,
              label: `${option.label}（≥${option.minDevices} 盘）`,
              description: option.note,
            }))}
            onChange={(next) => {
              setProfileTouched(true);
              setDataProfile(next);
              setSubmitError(null);
            }}
            ariaLabel="Data profile"
          />
        </div>
        <div className="field">
          <span>Metadata profile</span>
          <Select
            value={metadataProfile}
            options={BTRFS_PROFILES.map((option) => ({
              value: option.value,
              label: `${option.label}（≥${option.minDevices} 盘）`,
              description: option.note,
            }))}
            onChange={(next) => {
              setProfileTouched(true);
              setMetadataProfile(next);
              setSubmitError(null);
            }}
            ariaLabel="Metadata profile"
          />
        </div>
      </div>

      <dl className="kv kv--compact">
        <div>
          <dt>Data</dt>
          <dd>{BTRFS_PROFILES.find((option) => option.value === dataProfile)?.note}</dd>
        </div>
        <div>
          <dt>Metadata</dt>
          <dd>{BTRFS_PROFILES.find((option) => option.value === metadataProfile)?.note}</dd>
        </div>
      </dl>

      <p className="muted">
        已选 {selected.length} 块设备。RAID5/6 在第一阶段不提供；RAID 不是备份。
        Metadata 使用 RAID1 及以上可以在掉盘时保留元数据。
      </p>

      {(dataIssue ?? metadataIssue) ? (
        <p className="field-error" role="alert">
          {dataIssue ?? metadataIssue}
        </p>
      ) : null}
    </div>
  );

  const renderPlan = () => {
    if (planPayload === null) {
      return (
        <EmptyPanel
          icon="info"
          title="表单还不完整"
          description="请回到前面的步骤补齐名称、设备、挂载路径与 profile。"
          action={
            <button
              type="button"
              className="button button--outline"
              onClick={() => setStepIndex(0)}
            >
              回到第一步
            </button>
          }
        />
      );
    }

    if (planQuery.isPending) {
      return (
        <div className="loading-panel" role="status" aria-live="polite">
          <span className="boot__dot" aria-hidden="true" />
          正在生成计划（只读，不写入磁盘）…
        </div>
      );
    }

    if (isEndpointMissing(planQuery.error)) {
      return (
        <PendingPanel
          method="POST"
          path={ENDPOINTS.storagePoolsPlan}
          title="计划接口未实现"
          description="需要返回 plan、target、operation_digest、warnings 与 blockers；创建前必须先预览计划。"
          onRetry={() => void planQuery.refetch()}
        />
      );
    }

    if (planQuery.isError || !plan) {
      return (
        <ErrorPanel
          error={planQuery.error ?? new Error("计划响应为空")}
          title="无法生成创建计划"
          hint="计划接口只做校验；失败时不会写入任何数据。"
          onRetry={() => void planQuery.refetch()}
        />
      );
    }

    return (
      <div className="stack">
        <dl className="kv kv--compact">
          <div>
            <dt>名称</dt>
            <dd className="mono">{planPayload.name}</dd>
          </div>
          <div>
            <dt>文件系统</dt>
            <dd className="mono">{planPayload.filesystem}</dd>
          </div>
          <div>
            <dt>设备</dt>
            <dd className="num">{planPayload.devices.length} 块</dd>
          </div>
          <div>
            <dt>挂载路径</dt>
            <dd className="mono cell-wrap">{planPayload.mount_path}</dd>
          </div>
          {planPayload.filesystem === "btrfs" ? (
            <div>
              <dt>Data / Metadata</dt>
              <dd className="mono">
                {profileLabel(planPayload.data_profile)} / {profileLabel(planPayload.metadata_profile)}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>授权目标</dt>
            <dd className="mono cell-wrap">{plan.target}</dd>
          </div>
          <div>
            <dt>操作摘要</dt>
            <dd className="mono cell-wrap">{plan.operation_digest}</dd>
          </div>
        </dl>

        {blockers.length > 0 ? (
          <div className="alert alert--error" role="alert">
            <strong>存在阻断项，无法创建</strong>
            <ul className="issue-list">
              {blockers.map((issue, index) => (
                <li key={`${issue.code ?? "blocker"}-${index}`}>
                  {issue.code ? <span className="mono">[{issue.code}] </span> : null}
                  {issue.message}
                  {issue.detail && issue.detail !== issue.message ? (
                    <span className="muted"> · {issue.detail}</span>
                  ) : null}
                </li>
              ))}
            </ul>
            <p>请回到前面的步骤调整；计划接口拒绝的配置不会被执行。</p>
          </div>
        ) : null}

        {warnings.length > 0 ? (
          <div className="alert alert--warn" role="status">
            <strong>注意（不阻止创建）</strong>
            <ul className="issue-list">
              {warnings.map((issue, index) => (
                <li key={`${issue.code ?? "warning"}-${index}`}>
                  {issue.code ? <span className="mono">[{issue.code}] </span> : null}
                  {issue.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {planView && (planView.steps.length > 0 || planView.commands.length > 0 || planView.raw) ? (
          <div>
            <p className="field-label">命令步骤</p>
            {planView.summary ? <p className="muted">{planView.summary}</p> : null}
            {planView.steps.length > 0 ? (
              <ol className="plan-list">
                {planView.steps.map((step, index) => (
                  <li key={`step-${index}`}>
                    {step.title ? <div className="plan-list__title">{step.title}</div> : null}
                    {step.command ? (
                      <pre className="code-block code-block--compact">{step.command}</pre>
                    ) : null}
                    {step.description ? <p className="muted">{step.description}</p> : null}
                  </li>
                ))}
              </ol>
            ) : null}
            {planView.commands.length > 0 ? (
              <pre className="code-block">{planView.commands.join("\n")}</pre>
            ) : null}
            {planView.raw ? <pre className="code-block">{planView.raw}</pre> : null}
          </div>
        ) : (
          <p className="muted">计划没有返回可展示的命令步骤；创建时仍会按后端计划执行。</p>
        )}

        <div className="alert alert--warn">
          <strong>确认后会要求宿主机密码</strong>
          <p>
            创建会写入磁盘分区表与文件系统。选中的设备上的现有数据会被覆盖；
            解锁设备、系统盘与已占用设备在计划阶段已被排除。
          </p>
        </div>

        {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

        {submitError ? (
          <div className="alert alert--error" role="alert">
            <strong>{submitError.message}</strong>
            {submitError.code ? <p className="mono">{submitError.code}</p> : null}
            {submitError.detail ? <p className="muted">{submitError.detail}</p> : null}
          </div>
        ) : null}

        <div className="button-row">
          <button
            type="button"
            className="button button--solid"
            onClick={() => void handleCreate()}
            disabled={submitting || blockers.length > 0}
          >
            {submitting ? "提交中…" : "重新认证并创建"}
          </button>
          <button
            type="button"
            className="button button--outline"
            onClick={() => void planQuery.refetch()}
            disabled={planQuery.isFetching}
          >
            <Icon name="refresh" size={16} /> {planQuery.isFetching ? "重新计算中…" : "重新生成计划"}
          </button>
          <span className="muted">
            {blockers.length > 0 ? "存在阻断项，提交已禁用。" : "提交后跳转到任务进度页。"}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="stack">
      <PageHeader
        back={{ href: storageHash(), label: "返回存储" }}
        eyebrow="创建存储池"
        title="创建向导"
        lead="名称与文件系统 → 选设备 → 挂载路径 → Btrfs profile → 计划预览。计划只读；真正执行前需要宿主机管理员密码。"
      />

      <ol className="wizard-steps" aria-label="创建步骤">
        {steps.map((step, index) => (
          <li
            key={step.key}
            className={`wizard-step${index === safeStepIndex ? " wizard-step--active" : ""}${
              index < safeStepIndex ? " wizard-step--done" : ""
            }`}
          >
            <button
              type="button"
              className="wizard-step__button"
              onClick={() => {
                if (index < safeStepIndex) setStepIndex(index);
              }}
              disabled={index >= safeStepIndex}
              title={index < safeStepIndex ? `返回：${step.label}` : step.label}
            >
              <span className="wizard-step__index" aria-hidden="true">
                {index < safeStepIndex ? "✓" : index + 1}
              </span>
              {step.label}
            </button>
          </li>
        ))}
      </ol>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">{steps[safeStepIndex]?.label ?? "创建存储池"}</h2>
            <p className="card__hint">
              {currentKey === "review"
                ? "计划来自后端 plan 接口，包含命令步骤、告警与阻断项。"
                : "每一步都会在本地先做基本校验，再由后端计划做最终判定。"}
            </p>
          </div>
          {currentKey === "devices" ? <span className="tag">{selected.length} 已选</span> : null}
        </div>

        {currentKey === "basics"
          ? renderBasics()
          : currentKey === "devices"
            ? renderDevices()
            : currentKey === "mount"
              ? renderMount()
              : currentKey === "profiles"
                ? renderProfiles()
                : renderPlan()}

        {currentKey !== "review" ? (
          <div className="wizard-nav">
            <button
              type="button"
              className="button button--outline"
              onClick={goBack}
              disabled={safeStepIndex === 0}
            >
              上一步
            </button>
            <div className="button-row">
              <span className="muted">
                {safeStepIndex + 1} / {steps.length}
              </span>
              <button
                type="button"
                className="button button--solid"
                onClick={goNext}
                disabled={stepIssue !== null}
              >
                下一步 <Icon name="chevron-right" size={16} />
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="card__head">
          <h2 className="card__title">已选设备</h2>
          <span className="tag">{selectedDevices.length} 块</span>
        </div>
        {selectedDevices.length === 0 ? (
          <p className="muted">还没有选择设备；创建计划会因此被阻断。</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>型号</th>
                  <th className="num">容量</th>
                  <th>稳定标识</th>
                  <th>SMART</th>
                </tr>
              </thead>
              <tbody>
                {selectedDevices.map((device: StorageDevice) => (
                  <tr key={device.id}>
                    <td className="cell-main">{device.model ?? "未知型号"}</td>
                    <td className="num">{formatBytes(device.size_bytes)}</td>
                    <td className="mono cell-wrap">{deviceLabel(device)}</td>
                    <td>
                      <StatusBadge tone={device.smart?.health === "passed" ? "ok" : "neutral"}>
                        {device.smart?.health === "passed" ? "通过" : "未知"}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
