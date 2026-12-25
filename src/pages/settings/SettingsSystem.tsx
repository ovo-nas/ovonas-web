import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  getNetworkInfo,
  getServices,
  getSettings,
  isEndpointMissing,
  updateSettings,
} from "../../api/client";
import type { SettingsView } from "../../api/endpoints";
import { Icon } from "../../components/Icon";
import { Notice, type ActionNotice } from "../../components/Notice";
import {
  EmptyPanel,
  ErrorPanel,
  PendingPanel,
  TableSkeleton,
} from "../../components/PageState";
import { StatusBadge } from "../../components/StatusBadge";
import type { SessionUser } from "../../api/types";

interface SettingsSystemProps {
  user: SessionUser;
}

function interfaceSummary(addresses: { address: string; prefix_len: number }[]): string {
  if (addresses.length === 0) return "未配置地址";
  return addresses
    .map((item) => `${item.address}/${item.prefix_len}`)
    .join(" · ");
}

export function SettingsSystem({ user }: SettingsSystemProps) {
  const canEdit = user.role === "administrator";
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [hostname, setHostname] = useState("");
  const [idleMinutes, setIdleMinutes] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: ({ signal }) => getSettings(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const networkQuery = useQuery({
    queryKey: ["system", "network"],
    queryFn: ({ signal }) => getNetworkInfo(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });
  const servicesQuery = useQuery({
    queryKey: ["system", "services"],
    queryFn: ({ signal }) => getServices(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
  });

  useEffect(() => {
    if (!dirty && settingsQuery.data) {
      setHostname(settingsQuery.data.hostname);
      setIdleMinutes(String(settingsQuery.data.auth.session_idle_minutes));
    }
  }, [dirty, settingsQuery.data]);

  const refreshAll = () => {
    void settingsQuery.refetch();
    void networkQuery.refetch();
    void servicesQuery.refetch();
  };

  const handleSave = async () => {
    if (!canEdit || saving || !settingsQuery.data) return;
    const current: SettingsView = settingsQuery.data;
    const nextHostname = hostname.trim();
    const nextIdle = Number.parseInt(idleMinutes.trim(), 10);
    if (!nextHostname) {
      setNotice({ tone: "error", title: "保存失败", message: "主机名不能为空。" });
      return;
    }
    if (!Number.isInteger(nextIdle) || nextIdle < 1) {
      setNotice({ tone: "error", title: "保存失败", message: "会话闲置超时必须是正整数（分钟）。" });
      return;
    }
    const payload: {
      hostname?: string;
      session_idle_minutes?: number;
    } = {};
    if (nextHostname !== current.hostname) payload.hostname = nextHostname;
    if (nextIdle !== current.auth.session_idle_minutes) {
      payload.session_idle_minutes = nextIdle;
    }
    if (Object.keys(payload).length === 0) {
      setDirty(false);
      setNotice({ tone: "info", title: "没有需要保存的更改" });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const saved = await updateSettings(payload);
      setDirty(false);
      await settingsQuery.refetch();
      setNotice({
        tone: "ok",
        title: saved.restart_required ? "设置已保存，重启 Core 后生效" : "设置已保存",
        message: "已写入服务端 config.toml 并记录审计日志。",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        title: "保存设置失败",
        message:
          error instanceof ApiError
            ? `${error.message}（${error.code}）${error.detail ? ` · ${error.detail}` : ""}`
            : "请稍后重试。",
      });
    } finally {
      setSaving(false);
    }
  };

  const settings = settingsQuery.data;
  const network = networkQuery.data;
  const services = servicesQuery.data?.services ?? [];

  return (
    <div className="stack">
      <div className="file-toolbar">
        <span className="file-toolbar__count">
          {settings ? `ovoNAS ${settings.version} · ${settings.hostname}` : "系统设置"}
        </span>
        <div className="toolbar">
          <button
            type="button"
            className="button button--outline"
            onClick={refreshAll}
            disabled={
              settingsQuery.isFetching ||
              networkQuery.isFetching ||
              servicesQuery.isFetching
            }
          >
            <Icon name="refresh" size={16} />
            {settingsQuery.isFetching || networkQuery.isFetching || servicesQuery.isFetching
              ? "刷新中…"
              : "刷新"}
          </button>
        </div>
      </div>

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">基础设置</h2>
            <p className="card__hint">写回 config.toml；部分项需要重启 Core/Helper 后生效。</p>
          </div>
          {settings ? (
            <span className="tag">{settings.bind}</span>
          ) : null}
        </div>

        {settingsQuery.isPending ? (
          <TableSkeleton rows={4} columns={2} label="正在读取设置…" />
        ) : isEndpointMissing(settingsQuery.error) ? (
          <PendingPanel
            method="GET"
            path="/settings"
            description="设置接口尚未提供。"
            onRetry={() => void settingsQuery.refetch()}
          />
        ) : settingsQuery.isError ? (
          <ErrorPanel
            error={settingsQuery.error}
            title="无法读取系统设置"
            onRetry={() => void settingsQuery.refetch()}
          />
        ) : settings ? (
          <div className="stack">
            <div className="field-row">
              <label className="field">
                <span>主机名</span>
                <input
                  value={hostname}
                  disabled={!canEdit}
                  onChange={(event) => {
                    setDirty(true);
                    setHostname(event.target.value);
                  }}
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span>会话闲置超时（分钟）</span>
                <input
                  type="number"
                  min={1}
                  max={Math.min(1440, settings.auth.session_absolute_hours * 60)}
                  value={idleMinutes}
                  disabled={!canEdit}
                  onChange={(event) => {
                    setDirty(true);
                    setIdleMinutes(event.target.value);
                  }}
                />
                <span className="muted">
                  绝对有效期 {settings.auth.session_absolute_hours} 小时 · 登录失败 {settings.auth.login_max_failures} 次锁定 {settings.auth.lockout_minutes} 分钟
                </span>
              </label>
            </div>
            <dl className="kv">
              <div>
                <dt>管理面绑定</dt>
                <dd className="mono">{settings.bind}</dd>
              </div>
              <div>
                <dt>存储池根</dt>
                <dd className="mono">
                  {settings.storage.pool_root}
                  {settings.storage.strict_pool_root ? "（严格模式）" : ""}
                </dd>
              </div>
              <div>
                <dt>PAM service</dt>
                <dd className="mono">{settings.auth.pam_service}</dd>
              </div>
            </dl>
            {!canEdit ? (
              <p className="muted">只有管理员可以修改系统设置。</p>
            ) : (
              <div className="button-row">
                <button
                  type="button"
                  className="button button--solid"
                  onClick={() => void handleSave()}
                  disabled={saving || !dirty}
                >
                  {saving ? "保存中…" : "保存设置"}
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => {
                    setDirty(false);
                    setHostname(settings.hostname);
                    setIdleMinutes(String(settings.auth.session_idle_minutes));
                  }}
                  disabled={saving || !dirty}
                >
                  还原
                </button>
              </div>
            )}
          </div>
        ) : null}
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">网络接口</h2>
              <p className="card__hint">只读探测，不修改宿主机网络配置。</p>
            </div>
            <button
              type="button"
              className="icon-button icon-button--sm"
              onClick={() => void networkQuery.refetch()}
              title="刷新网络信息"
            >
              <Icon name="refresh" size={15} />
            </button>
          </div>
          {networkQuery.isPending ? (
            <TableSkeleton rows={3} columns={2} label="正在读取网络信息…" />
          ) : networkQuery.isError ? (
            <ErrorPanel
              error={networkQuery.error}
              title="无法读取网络信息"
              onRetry={() => void networkQuery.refetch()}
            />
          ) : network && network.interfaces.length > 0 ? (
            <div className="stack">
              <dl className="kv">
                <div>
                  <dt>主机名</dt>
                  <dd>{network.hostname}</dd>
                </div>
                <div>
                  <dt>默认网关</dt>
                  <dd className="mono">
                    {network.default_gateway ?? "—"}
                    {network.gateway_interface ? `（${network.gateway_interface}）` : ""}
                  </dd>
                </div>
                <div>
                  <dt>DNS</dt>
                  <dd className="mono">
                    {network.dns_servers.length > 0 ? network.dns_servers.join(", ") : "—"}
                  </dd>
                </div>
              </dl>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>接口</th>
                      <th>状态</th>
                      <th>地址</th>
                    </tr>
                  </thead>
                  <tbody>
                    {network.interfaces.map((iface) => (
                      <tr key={iface.name}>
                        <td>
                          <div className="cell-main mono">{iface.name}</div>
                          {iface.mac ? <div className="cell-sub mono">{iface.mac}</div> : null}
                        </td>
                        <td>
                          <StatusBadge tone={iface.up ? "ok" : "neutral"}>
                            {iface.up ? "UP" : "DOWN"}
                          </StatusBadge>
                          {iface.loopback ? <span className="tag">loopback</span> : null}
                        </td>
                        <td className="mono cell-wrap">{interfaceSummary(iface.addresses)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <EmptyPanel icon="network" title="没有网络接口信息" />
          )}
        </section>

        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">系统服务</h2>
              <p className="card__hint">白名单 systemd 单元状态（只读）。</p>
            </div>
            <button
              type="button"
              className="icon-button icon-button--sm"
              onClick={() => void servicesQuery.refetch()}
              title="刷新服务状态"
            >
              <Icon name="refresh" size={15} />
            </button>
          </div>
          {servicesQuery.isPending ? (
            <TableSkeleton rows={4} columns={3} label="正在读取服务状态…" />
          ) : servicesQuery.isError ? (
            <ErrorPanel
              error={servicesQuery.error}
              title="无法读取服务状态"
              onRetry={() => void servicesQuery.refetch()}
            />
          ) : services.length === 0 ? (
            <EmptyPanel icon="server" title="没有服务状态数据" />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>单元</th>
                    <th>状态</th>
                    <th>开机</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((service) => (
                    <tr key={service.unit}>
                      <td>
                        <div className="cell-main mono">{service.unit}</div>
                        {service.description ? (
                          <div className="cell-sub">{service.description}</div>
                        ) : null}
                      </td>
                      <td>
                        <StatusBadge
                          tone={
                            !service.present
                              ? "neutral"
                              : service.active_state === "active"
                                ? "ok"
                                : service.active_state === "failed"
                                  ? "error"
                                  : "warn"
                          }
                        >
                          {service.present ? service.active_state : "未安装"}
                        </StatusBadge>
                        {service.sub_state ? (
                          <div className="cell-sub">{service.sub_state}</div>
                        ) : null}
                      </td>
                      <td className="mono">{service.unit_file_state ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
