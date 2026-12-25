import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  clearAuditLogs,
  getAuditArchivePolicy,
  isEndpointMissing,
  queryAuditEvents,
  runAuditArchive,
  updateAuditArchivePolicy,
} from "../../api/client";
import { ENDPOINTS, type AuditEvent } from "../../api/endpoints";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { Notice, type ActionNotice } from "../../components/Notice";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { useTaskTips } from "../../components/TaskTipsProvider";
import { Select } from "../../components/Select";
import { StatusBadge } from "../../components/StatusBadge";
import { formatDateTime } from "../../lib/format";
import { operationDigest } from "../../lib/digest";

const PAGE_SIZES = [50, 100, 200, 500] as const;

const OUTCOME_OPTIONS = [
  { value: "", label: "全部结果" },
  { value: "success", label: "成功" },
  { value: "denied", label: "拒绝" },
  { value: "failure", label: "失败" },
] as const;

const MODULE_OPTIONS = [
  { value: "", label: "全部类别" },
  { value: "auth", label: "认证" },
  { value: "storage", label: "存储" },
  { value: "file", label: "文件" },
  { value: "share", label: "共享" },
  { value: "user", label: "用户" },
  { value: "app", label: "应用" },
  { value: "system", label: "系统" },
] as const;

const MODULE_LABELS: Record<string, string> = {
  auth: "认证",
  storage: "存储",
  file: "文件",
  share: "共享",
  user: "用户",
  app: "应用",
  system: "系统",
};

const OUTCOME_LABELS: Record<string, string> = {
  success: "成功",
  denied: "拒绝",
  failure: "失败",
};

const ACTION_LABELS: Record<string, string> = {
  "http.access": "接口访问",
  "auth.login": "用户登录",
  "auth.logout": "退出登录",
  "auth.reauth": "二次认证",
  "file.delete": "删除文件",
  "file.purge": "永久删除",
  "file.rename": "重命名",
  "file.task.create": "提交后台文件任务",
  "file.trash.restore": "恢复回收站文件",
  "file.trash.purge": "永久删除回收站条目",
  "file.trash.empty": "清空回收站",
  "storage.pool.create": "创建存储池",
  "storage.pool.import": "导入存储池",
  "storage.pool.destroy": "删除存储池",
  "storage.pool.delete": "删除存储池记录",
  "storage.pool.auto_unmount": "成员离线自动卸载",
  "storage.mount": "挂载存储池",
  "storage.unmount": "卸载存储池",
  "storage.filesystem.check": "文件系统校验",
  "storage.disk.wipe": "擦除磁盘",
  "storage.disk.partition": "磁盘分区",
  "share.create": "创建共享",
  "share.update": "更新共享",
  "share.delete": "删除共享",
  "user.create": "创建用户",
  "user.update": "更新用户",
  "user.delete": "删除用户",
  "group.create": "创建用户组",
  "group.delete": "删除用户组",
  "app.install": "安装应用",
  "app.update": "更新应用",
  "app.uninstall": "卸载应用",
  "runtime.install": "安装运行时",
  "task.recover": "恢复中断任务",
  "audit.clear": "清空审计日志",
  "audit.archive": "归档审计日志",
  "audit.archive.policy": "修改归档策略",
  "audit.archive.request": "请求审计归档",
};

interface ArchiveSettings {
  enabled: boolean;
  bySize: boolean;
  sizeThresholdMb: number;
  byAge: boolean;
  ageThresholdDays: number;
  keepArchives: number;
}

const DEFAULT_ARCHIVE_SETTINGS: ArchiveSettings = {
  enabled: false,
  bySize: true,
  sizeThresholdMb: 100,
  byAge: false,
  ageThresholdDays: 30,
  keepArchives: 7,
};

function archiveDraftFromPolicy(
  policy: Awaited<ReturnType<typeof getAuditArchivePolicy>> | undefined,
): ArchiveSettings {
  if (!policy) return DEFAULT_ARCHIVE_SETTINGS;
  return {
    enabled: policy.enabled,
    bySize: policy.by_size,
    sizeThresholdMb: policy.size_threshold_mb,
    byAge: policy.by_age,
    ageThresholdDays: policy.age_threshold_days,
    keepArchives: policy.keep_archives,
  };
}

const ARCHIVE_TARGET = "audit/archive";

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

function moduleOf(action: string): string {
  if (action.startsWith("auth.")) return "auth";
  if (action.startsWith("storage.") || action.startsWith("rpc.storage_")) {
    return "storage";
  }
  if (action.startsWith("file.") || action.startsWith("rpc.file_")) return "file";
  if (
    action.startsWith("share.") ||
    action.startsWith("rpc.smb_") ||
    action.startsWith("rpc.nfs_") ||
    action.startsWith("rpc.shares_")
  ) {
    return "share";
  }
  if (
    action.startsWith("user.") ||
    action.startsWith("group.") ||
    action.startsWith("rpc.identity_")
  ) {
    return "user";
  }
  if (
    action.startsWith("app.") ||
    action.startsWith("runtime.") ||
    action.startsWith("rpc.runtime_")
  ) {
    return "app";
  }
  return "system";
}

function buildPages(current: number, total: number): (number | "left" | "right")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages: (number | "left" | "right")[] = [1];
  if (current > 3) pages.push("left");
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let page = start; page <= end; page += 1) pages.push(page);
  if (current < total - 2) pages.push("right");
  pages.push(total);
  return pages;
}

export function SettingsLogs() {
  const { requestReauth } = useReauth();
  const { trackTask } = useTaskTips();
  const [outcome, setOutcome] = useState("");
  const [module, setModule] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(100);
  const [jump, setJump] = useState("");
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [clearing, setClearing] = useState(false);

  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveDraft, setArchiveDraft] = useState<ArchiveSettings>(DEFAULT_ARCHIVE_SETTINGS);
  const [archiveTouched, setArchiveTouched] = useState(false);
  const [savingArchive, setSavingArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const archivePolicyQuery = useQuery({
    queryKey: ["audit", "archive", "policy"],
    queryFn: ({ signal }) => getAuditArchivePolicy(signal),
    retry: false,
  });

  const auditQuery = useQuery({
    queryKey: ["audit", page, pageSize, outcome, module],
    queryFn: ({ signal }) =>
      queryAuditEvents(
        {
          limit: pageSize,
          offset: (page - 1) * pageSize,
          outcome: outcome || undefined,
          module: module || undefined,
        },
        signal,
      ),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  const events: AuditEvent[] = auditQuery.data?.items ?? [];
  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  useEffect(() => {
    if (archiveOpen && !archiveTouched && archivePolicyQuery.data) {
      setArchiveDraft(archiveDraftFromPolicy(archivePolicyQuery.data));
    }
  }, [archiveOpen, archiveTouched, archivePolicyQuery.data]);

  const editArchiveDraft = (updater: (current: ArchiveSettings) => ArchiveSettings) => {
    setArchiveTouched(true);
    setArchiveDraft(updater);
  };

  const openArchive = () => {
    setArchiveTouched(false);
    setArchiveDraft(archiveDraftFromPolicy(archivePolicyQuery.data));
    setArchiveOpen(true);
    void archivePolicyQuery.refetch();
  };

  const saveArchive = async () => {
    if (savingArchive) return;
    if (archivePolicyQuery.isError || archivePolicyQuery.isFetching || !archivePolicyQuery.data) {
      setNotice({
        tone: "error",
        title: "无法保存归档设置",
        message: "服务端归档策略尚未成功读取，请先刷新或检查 Core 服务。",
      });
      return;
    }
    if (archiveDraft.enabled && !archiveDraft.bySize && !archiveDraft.byAge) {
      setNotice({
        tone: "error",
        title: "无法保存归档设置",
        message: "启用自动归档时至少选择一种归档条件。",
      });
      return;
    }
    setSavingArchive(true);
    setNotice(null);
    try {
      const plan = { action: "audit.archive.policy" };
      const digest = await operationDigest("audit.archive", ARCHIVE_TARGET, plan);
      const authorized = await requestReauth({
        op: "audit.archive",
        target: ARCHIVE_TARGET,
        actionLabel: "修改审计归档策略",
        summary: archiveDraft.enabled
          ? "保存自动归档条件与保留份数"
          : "关闭自动归档",
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;
      await updateAuditArchivePolicy({
        enabled: archiveDraft.enabled,
        by_size: archiveDraft.bySize,
        size_threshold_mb: archiveDraft.sizeThresholdMb,
        by_age: archiveDraft.byAge,
        age_threshold_days: archiveDraft.ageThresholdDays,
        keep_archives: archiveDraft.keepArchives,
        ticket: authorized.token,
        operation_digest: digest,
      });
      await archivePolicyQuery.refetch();
      setArchiveOpen(false);
      setNotice({ tone: "ok", title: "归档设置已保存" });
    } catch (error) {
      setNotice({
        tone: "error",
        title: "保存归档设置失败",
        message:
          error instanceof ApiError
            ? `${error.message}（${error.code}）`
            : "请稍后重试。",
      });
    } finally {
      setSavingArchive(false);
    }
  };

  const archiveNow = async () => {
    if (archiving) return;
    setArchiving(true);
    setNotice(null);
    try {
      const plan = { action: "audit.archive.run" };
      const digest = await operationDigest("audit.archive", ARCHIVE_TARGET, plan);
      const authorized = await requestReauth({
        op: "audit.archive",
        target: ARCHIVE_TARGET,
        actionLabel: "立即归档审计日志",
        summary:
          "将当前全部可查询审计事件导出为归档文件并从审计表删除；追加式 JSONL 留痕文件保留。",
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;
      const result = await runAuditArchive({
        ticket: authorized.token,
        operation_digest: digest,
      });
      const taskId = result.task_id ?? result.task?.id;
      if (taskId) trackTask(taskId);
      setArchiveOpen(false);
      setNotice({
        tone: "ok",
        title: "归档任务已提交",
        message: "完成后可在审计日志中查看归档记录。",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        title: "提交归档任务失败",
        message:
          error instanceof ApiError
            ? `${error.message}（${error.code}）`
            : "请稍后重试。",
      });
    } finally {
      setArchiving(false);
    }
  };

  const handleClear = async () => {
    if (clearing) return;
    setClearing(true);
    setNotice(null);
    try {
      const target = "audit/events";
      const plan = { action: "audit.clear" };
      const digest = await operationDigest("audit.clear", target, plan);
      const authorized = await requestReauth({
        op: "audit.clear",
        target,
        actionLabel: "清空审计日志",
        summary: "清空全部审计日志，无法恢复。",
        digest: plan,
        operationDigest: digest,
      });
      if (!authorized) return;
      const removed = await clearAuditLogs({
        ticket: authorized.token,
        operation_digest: digest,
      });
      setPage(1);
      await auditQuery.refetch();
      setNotice({
        tone: "ok",
        title: "日志已清空",
        message: `已删除 ${removed} 条记录。`,
      });
    } catch (error) {
      setNotice({
        tone: "error",
        title: "清空失败",
        message:
          error instanceof ApiError
            ? `${error.message}（${error.code}）`
            : "请稍后重试。",
      });
    } finally {
      setClearing(false);
    }
  };

  const applyJump = () => {
    const value = Number.parseInt(jump.trim(), 10);
    if (!Number.isFinite(value)) return;
    setPage(Math.min(Math.max(value, 1), totalPages));
    setJump("");
  };

  const pages = buildPages(page, totalPages);

  return (
    <div className="stack logs-page">
      <div className="file-toolbar logs-toolbar">
        <div className="toolbar logs-filters">
          <label className="logs-filter">
            <span>结果</span>
            <Select
              compact
              value={outcome}
              options={OUTCOME_OPTIONS}
              onChange={(next) => {
                setOutcome(next);
                setPage(1);
              }}
              ariaLabel="按结果筛选"
            />
          </label>
          <label className="logs-filter">
            <span>类别</span>
            <Select
              compact
              value={module}
              options={MODULE_OPTIONS}
              onChange={(next) => {
                setModule(next);
                setPage(1);
              }}
              ariaLabel="按类别筛选"
            />
          </label>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className="button button--outline"
            onClick={openArchive}
          >
            <Icon name="settings" size={16} /> 归档设置
          </button>
          <button
            type="button"
            className="button button--danger"
            onClick={() => void handleClear()}
            disabled={clearing}
          >
            <Icon name="trash" size={16} />
            {clearing ? "清空中…" : "清空"}
          </button>
        </div>
      </div>

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      <section className="card logs-card">
        {auditQuery.isPending ? (
          <TableSkeleton rows={8} columns={5} label="正在读取审计日志…" />
        ) : isEndpointMissing(auditQuery.error) ? (
          <PendingPanel
            method="GET"
            path={ENDPOINTS.auditEvents(pageSize)}
            description="审计日志接口尚未提供。"
            onRetry={() => void auditQuery.refetch()}
          />
        ) : auditQuery.isError ? (
          <ErrorPanel
            error={auditQuery.error}
            title="无法读取审计日志"
            hint="审计读取需要 AuditView 权限（管理员 / 运维）。"
            onRetry={() => void auditQuery.refetch()}
          />
        ) : events.length === 0 ? (
          <EmptyPanel
            icon="layers"
            title="暂无日志"
            description="当前筛选条件下没有记录。"
          />
        ) : (
          <div className="table-wrap logs-table-wrap">
            <table className="data logs-table">
              <thead>
                <tr>
                  <th>结果</th>
                  <th>类别</th>
                  <th>时间</th>
                  <th>操作者</th>
                  <th>事件</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <StatusBadge
                        tone={
                          event.outcome === "success"
                            ? "ok"
                            : event.outcome === "denied"
                              ? "warn"
                              : "error"
                        }
                      >
                        {OUTCOME_LABELS[event.outcome] ?? event.outcome}
                      </StatusBadge>
                    </td>
                    <td>
                      <span className="tag">
                        {MODULE_LABELS[moduleOf(event.action)] ?? "系统"}
                      </span>
                    </td>
                    <td className="nowrap mono">{formatDateTime(event.at)}</td>
                    <td>
                      <div className="cell-main">{event.actor.name}</div>
                      <div className="cell-sub">
                        {event.actor.uid !== null && event.actor.uid !== undefined
                          ? `uid ${event.actor.uid}`
                          : event.actor.kind}
                      </div>
                    </td>
                    <td className="cell-wrap">
                      <div className="cell-main">{actionLabel(event.action)}</div>
                      <div className="cell-sub mono">
                        {event.target ?? event.action}
                      </div>
                      {event.detail !== undefined && event.detail !== null ? (
                        <details className="detail-toggle">
                          <summary>详情</summary>
                          <pre className="code-block code-block--compact">
                            {JSON.stringify(event.detail, null, 2)}
                          </pre>
                        </details>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="logs-footer">
        <span className="logs-total">共 {total} 项</span>
        <div className="toolbar logs-pager">
          <button
            type="button"
            className="icon-button icon-button--sm"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={page <= 1}
            title="上一页"
            aria-label="上一页"
          >
            <Icon name="arrow-left" size={14} />
          </button>
          {pages.map((item) =>
            typeof item === "number" ? (
              <button
                key={item}
                type="button"
                className={
                  item === page ? "logs-page logs-page--active" : "logs-page"
                }
                onClick={() => setPage(item)}
              >
                {item}
              </button>
            ) : (
              <span className="logs-page-ellipsis" key={item}>
                …
              </span>
            ),
          )}
          <button
            type="button"
            className="icon-button icon-button--sm"
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            disabled={page >= totalPages}
            title="下一页"
            aria-label="下一页"
          >
            <Icon name="chevron-right" size={14} />
          </button>
        </div>
        <Select
          compact
          className="select--toolbar"
          value={String(pageSize)}
          options={PAGE_SIZES.map((size) => ({
            value: String(size),
            label: `每页 ${size} 条`,
          }))}
          onChange={(next) => {
            setPageSize(Number(next));
            setPage(1);
          }}
          ariaLabel="每页条数"
        />
        <label className="logs-jump">
          <span>跳至</span>
          <input
            value={jump}
            onChange={(event) => setJump(event.target.value.replace(/[^\d]/g, ""))}
            onKeyDown={(event) => {
              if (event.key === "Enter") applyJump();
            }}
            inputMode="numeric"
            aria-label="跳转页码"
          />
          <span>页</span>
        </label>
      </div>

      <Modal
        open={archiveOpen}
        onClose={() => {
          if (!savingArchive && !archiving) setArchiveOpen(false);
        }}
        title="归档设置"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => void archiveNow()}
              disabled={
                savingArchive ||
                archiving ||
                archivePolicyQuery.isFetching ||
                archivePolicyQuery.isError ||
                !archivePolicyQuery.data
              }
            >
              <Icon name="database" size={15} /> {archiving ? "提交中…" : "立即归档"}
            </button>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setArchiveOpen(false)}
              disabled={savingArchive || archiving}
            >
              取消
            </button>
            <button
              type="button"
              className="button button--solid"
              onClick={() => void saveArchive()}
              disabled={
                savingArchive ||
                archiving ||
                archivePolicyQuery.isFetching ||
                archivePolicyQuery.isError ||
                !archivePolicyQuery.data
              }
            >
              {savingArchive ? "保存中…" : "保存"}
            </button>
          </>
        }
      >
        <div className="stack archive-settings">
          {archivePolicyQuery.isError ? (
            <div className="alert alert--warn" role="status">
              无法读取服务端归档策略，当前显示默认值：{" "}
              {archivePolicyQuery.error instanceof ApiError
                ? archivePolicyQuery.error.message
                : "请稍后重试。"}
            </div>
          ) : null}

          <label className="checkbox">
            <input
              type="checkbox"
              checked={archiveDraft.enabled}
              onChange={(event) =>
                editArchiveDraft((current) => ({
                  ...current,
                  enabled: event.target.checked,
                }))
              }
            />
            <span>自动归档</span>
          </label>

          <div className="archive-section">
            <p className="archive-section__title">归档条件</p>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={archiveDraft.bySize}
                disabled={!archiveDraft.enabled}
                onChange={(event) =>
                  editArchiveDraft((current) => ({
                    ...current,
                    bySize: event.target.checked,
                  }))
                }
              />
              <span>数据量超过</span>
            </label>
            <Select
              value={String(archiveDraft.sizeThresholdMb)}
              disabled={!archiveDraft.enabled || !archiveDraft.bySize}
              options={[
                { value: "10", label: "10 MB" },
                { value: "50", label: "50 MB" },
                { value: "100", label: "100 MB" },
                { value: "500", label: "500 MB" },
                { value: "1024", label: "1 GB" },
              ]}
              onChange={(next) =>
                editArchiveDraft((current) => ({
                  ...current,
                  sizeThresholdMb: Number(next),
                }))
              }
              ariaLabel="日志大小阈值"
            />
            <label className="checkbox archive-section__gap">
              <input
                type="checkbox"
                checked={archiveDraft.byAge}
                disabled={!archiveDraft.enabled}
                onChange={(event) =>
                  editArchiveDraft((current) => ({
                    ...current,
                    byAge: event.target.checked,
                  }))
                }
              />
              <span>时间早于</span>
            </label>
            <Select
              value={String(archiveDraft.ageThresholdDays)}
              disabled={!archiveDraft.enabled || !archiveDraft.byAge}
              options={[
                { value: "7", label: "7 天前" },
                { value: "30", label: "30 天前" },
                { value: "90", label: "90 天前" },
                { value: "365", label: "1 年前" },
              ]}
              onChange={(next) =>
                editArchiveDraft((current) => ({
                  ...current,
                  ageThresholdDays: Number(next),
                }))
              }
              ariaLabel="日志时间阈值"
            />
          </div>

          <label className="field">
            <span>归档保留份数</span>
            <Select
              value={String(archiveDraft.keepArchives)}
              options={[
                { value: "3", label: "保留最近 3 份" },
                { value: "5", label: "保留最近 5 份" },
                { value: "7", label: "保留最近 7 份" },
                { value: "14", label: "保留最近 14 份" },
                { value: "30", label: "保留最近 30 份" },
              ]}
              onChange={(next) =>
                editArchiveDraft((current) => ({
                  ...current,
                  keepArchives: Number(next),
                }))
              }
              ariaLabel="归档保留份数"
            />
          </label>

          <label className="field">
            <span>保存位置（服务端固定目录）</span>
            <input
              value={
                archivePolicyQuery.data?.archive_dir ?? "/var/lib/ovonas/backups/audit"
              }
              readOnly
              className="mono"
              aria-label="归档保存位置"
            />
          </label>

          {archivePolicyQuery.data?.last_archive ? (
            <p className="muted">
              上次归档：{formatDateTime(archivePolicyQuery.data.last_archive.created_at)} ·{" "}
              {archivePolicyQuery.data.last_archive.rows_count} 条 ·{" "}
              {archivePolicyQuery.data.last_archive.file_name}
            </p>
          ) : (
            <p className="muted">尚无归档记录。归档文件不会在这里提供下载或删除入口。</p>
          )}
        </div>
      </Modal>
    </div>
  );
}
