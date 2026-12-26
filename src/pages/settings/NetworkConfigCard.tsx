import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  ApiError,
  configureNetwork,
  confirmNetwork,
  getNetworkInfo,
  isEndpointMissing,
  rollbackNetwork,
} from "../../api/client";
import type {
  NetworkConfig,
  NetworkDnsConfig,
  NetworkGateway,
  NetworkInterfaceConfig,
} from "../../api/endpoints";
import { ENDPOINTS } from "../../api/endpoints";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { Notice, type ActionNotice } from "../../components/Notice";
import { ErrorPanel, PendingPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { Select } from "../../components/Select";
import { StatusBadge } from "../../components/StatusBadge";
import { operationDigest } from "../../lib/digest";

const NETWORK_TARGET = "system-network";

const MODE_OPTIONS = [
  { value: "dhcp", label: "自动（DHCP）", description: "由 DHCP 获取地址与路由" },
  { value: "static", label: "手动", description: "填写固定 CIDR 地址" },
  { value: "disabled", label: "禁用", description: "不配置该协议" },
];

const IPV6_MODE_OPTIONS = [
  { value: "dhcp", label: "自动（DHCP / SLAAC）", description: "接收路由通告并按需使用 DHCPv6" },
  { value: "static", label: "手动", description: "填写固定 IPv6 CIDR 地址" },
  { value: "disabled", label: "禁用", description: "不配置 IPv6" },
];

const DNS_ENCRYPTION_OPTIONS = [
  { value: "none", label: "不加密", description: "普通 UDP/TCP DNS" },
  { value: "dot", label: "DoT（DNS over TLS）", description: "systemd-resolved 直接对上游使用 TLS" },
  { value: "doh", label: "DoH（DNS over HTTPS）", description: "Core 本地 127.0.0.1:5353 代理转发" },
];

const DOH_PROVIDERS = [
  { value: "cloudflare", label: "Cloudflare（1.1.1.1）" },
  { value: "google", label: "Google（8.8.8.8）" },
  { value: "quad9", label: "Quad9（9.9.9.9）" },
];

const PERFORMANCE_OPTIONS = [
  { value: "balanced", label: "平衡（默认）", description: "cubic + 默认缓冲区" },
  { value: "throughput", label: "高吞吐", description: "BBR（可用时）+ 大缓冲区" },
  { value: "low_latency", label: "低延迟", description: "BBR（可用时）+ 低延迟 TCP 选项" },
];

function cloneConfig(config: NetworkConfig): NetworkConfig {
  return JSON.parse(JSON.stringify(config)) as NetworkConfig;
}

function modeLabel(mode: string): string {
  if (mode === "static") return "手动";
  if (mode === "disabled") return "禁用";
  if (mode === "dhcp") return "自动";
  return mode;
}

function errorText(caught: unknown): string {
  if (caught instanceof ApiError) {
    return `${caught.message}（${caught.code}）${caught.detail ? ` · ${caught.detail}` : ""}`;
  }
  return "操作失败，请稍后重试。";
}

export function NetworkConfigCard({ canEdit }: { canEdit: boolean }) {
  const { requestReauth } = useReauth();
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [draft, setDraft] = useState<NetworkConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [ifaceIndex, setIfaceIndex] = useState<number | null>(null);
  const [ifaceDraft, setIfaceDraft] = useState<NetworkInterfaceConfig | null>(null);
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [gatewayDraft, setGatewayDraft] = useState<NetworkGateway>({
    interface: "",
    family: "ipv4",
    gateway: "",
    metric: 100,
  });
  const [dnsOpen, setDnsOpen] = useState(false);
  const [dnsDraft, setDnsDraft] = useState<NetworkDnsConfig | null>(null);

  const networkQuery = useQuery({
    queryKey: ["system", "network"],
    queryFn: ({ signal }) => getNetworkInfo(signal),
    retry: (failureCount, error) => !isEndpointMissing(error) && failureCount < 1,
    refetchInterval: (query) => (query.state.data?.pending_change ? 2000 : false),
  });

  const network = networkQuery.data;
  const pending = network?.pending_change ?? null;

  useEffect(() => {
    if (!network) return;
    if (!dirty) setDraft(cloneConfig(network.config));
  }, [network, dirty]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pending]);

  const remainingSeconds = pending
    ? Math.max(0, Math.round((new Date(pending.expires_at).getTime() - now) / 1000))
    : 0;

  const nonLoopback = useMemo(
    () => (network?.interfaces ?? []).filter((iface) => !iface.loopback),
    [network],
  );

  function mutateDraft(mutator: (config: NetworkConfig) => NetworkConfig) {
    setDraft((current) => (current ? mutator(cloneConfig(current)) : current));
    setDirty(true);
  }

  function openIfaceEditor(index: number) {
    if (!draft) return;
    setIfaceIndex(index);
    setIfaceDraft(JSON.parse(JSON.stringify(draft.interfaces[index])) as NetworkInterfaceConfig);
  }

  function saveIfaceDraft() {
    if (ifaceIndex === null || !ifaceDraft) return;
    mutateDraft((config) => {
      config.interfaces[ifaceIndex] = {
        ...ifaceDraft,
        mtu: Number(ifaceDraft.mtu) || 1500,
        ipv4_addresses: ifaceDraft.ipv4_mode === "static" ? ifaceDraft.ipv4_addresses : [],
        ipv6_addresses: ifaceDraft.ipv6_mode === "static" ? ifaceDraft.ipv6_addresses : [],
      };
      return config;
    });
    setIfaceIndex(null);
    setIfaceDraft(null);
  }

  function openDnsEditor() {
    if (!draft) return;
    setDnsDraft(JSON.parse(JSON.stringify(draft.dns)) as NetworkDnsConfig);
    setDnsOpen(true);
  }

  function saveDnsDraft() {
    if (!dnsDraft) return;
    const next: NetworkDnsConfig = { ...dnsDraft };
    if (next.encryption === "dot" || next.encryption === "doh") {
      next.mode = "manual";
    }
    if (next.encryption === "doh") {
      next.servers = [];
      next.tls_hostname = "";
      if (!next.doh_provider) next.doh_provider = "cloudflare";
    } else if (next.encryption === "dot") {
      next.doh_provider = "";
    } else {
      next.tls_hostname = "";
      next.doh_provider = "";
    }
    if (next.mode === "auto") {
      next.servers = [];
    }
    mutateDraft((config) => ({ ...config, dns: next }));
    setDnsOpen(false);
    setDnsDraft(null);
  }

  function openGatewayEditor() {
    const first = draft?.interfaces[0];
    if (!draft || !first) return;
    setGatewayDraft({
      interface: first.name,
      family: "ipv4",
      gateway: "",
      metric: draft.gateways.length === 0 ? 100 : 200 + draft.gateways.length * 100,
    });
    setGatewayOpen(true);
  }

  function saveGatewayDraft() {
    const gateway = gatewayDraft.gateway.trim();
    if (!gateway) {
      setNotice({ tone: "error", title: "网关不能为空", message: "请填写 IPv4/IPv6 网关地址。" });
      return;
    }
    mutateDraft((config) => ({
      ...config,
      gateways: [
        ...config.gateways,
        {
          ...gatewayDraft,
          gateway,
          metric: Math.max(1, Number(gatewayDraft.metric) || 100),
        },
      ],
    }));
    setGatewayOpen(false);
  }

  async function handleApply() {
    if (!draft || saving || !network || pending) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload = cloneConfig(draft);
      const digest = await operationDigest("network.manage", NETWORK_TARGET, payload);
      const authorized = await requestReauth({
        op: "network.manage",
        target: NETWORK_TARGET,
        actionLabel: "应用网络配置",
        summary:
          "将写入 systemd-networkd / resolved / sysctl 配置并重新加载网络接口；120 秒内未点击“确认生效”会自动回滚到原配置。",
        digest: payload,
        operationDigest: digest,
      });
      if (!authorized) return;
      const result = await configureNetwork(payload);
      setDirty(false);
      await networkQuery.refetch();
      setNotice({
        tone: "info",
        title: "网络配置已应用，等待确认",
        message: `请在 ${Math.max(0, Math.round((new Date(result.expires_at).getTime() - Date.now()) / 1000))} 秒内确认生效；超时将自动回滚。变更接口：${result.changed_interfaces.join(", ") || "无"}。`,
      });
    } catch (error) {
      setNotice({ tone: "error", title: "应用网络配置失败", message: errorText(error) });
      await networkQuery.refetch();
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirm() {
    if (!pending || confirming) return;
    setConfirming(true);
    setNotice(null);
    try {
      await confirmNetwork(pending.change_id);
      setDirty(false);
      await networkQuery.refetch();
      setNotice({ tone: "ok", title: "网络配置已确认", message: "新配置已保留。" });
    } catch (error) {
      setNotice({ tone: "error", title: "确认失败", message: errorText(error) });
      await networkQuery.refetch();
    } finally {
      setConfirming(false);
    }
  }

  async function handleRollback() {
    if (!pending || rollingBack) return;
    setRollingBack(true);
    setNotice(null);
    try {
      const result = await rollbackNetwork(pending.change_id);
      setDirty(false);
      await networkQuery.refetch();
      setNotice({
        tone: result.rolled_back ? "ok" : "info",
        title: result.rolled_back ? "已回滚网络配置" : "变更已失效",
        message: result.rolled_back ? "已恢复应用前的配置。" : "待确认变更已不存在。",
      });
    } catch (error) {
      setNotice({ tone: "error", title: "回滚失败", message: errorText(error) });
      await networkQuery.refetch();
    } finally {
      setRollingBack(false);
    }
  }

  return (
    <section className="card">
      <div className="card__head">
        <div>
          <h2 className="card__title">网络配置</h2>
          <p className="card__hint">
            支持网卡 MTU、IPv4/IPv6 自动或手动地址、默认/多网关、DNS 与 DoT/DoH、性能模式。应用需二次认证，120 秒内未确认自动回滚。
          </p>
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

      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}

      {networkQuery.isPending ? (
        <TableSkeleton rows={5} columns={3} label="正在读取网络信息…" />
      ) : isEndpointMissing(networkQuery.error) ? (
        <PendingPanel
          method="GET"
          path={ENDPOINTS.network}
          description="需要返回网络接口与配置。"
          onRetry={() => void networkQuery.refetch()}
        />
      ) : networkQuery.isError ? (
        <ErrorPanel
          error={networkQuery.error}
          title="无法读取网络信息"
          onRetry={() => void networkQuery.refetch()}
        />
      ) : network && draft ? (
        <div className="stack">
          {pending ? (
            <div className="alert alert--warn" role="status">
              <strong>网络配置已应用，等待确认（剩余 {remainingSeconds} 秒）</strong>
              <p>
                超时未确认将自动回滚到应用前的配置。确认后保留当前配置，也可以在下方立即回滚。
              </p>
              {canEdit ? (
                <div className="button-row">
                  <button
                    type="button"
                    className="button button--solid"
                    onClick={() => void handleConfirm()}
                    disabled={confirming || rollingBack}
                  >
                    {confirming ? "确认中…" : "确认生效"}
                  </button>
                  <button
                    type="button"
                    className="button button--outline"
                    onClick={() => void handleRollback()}
                    disabled={confirming || rollingBack}
                  >
                    {rollingBack ? "回滚中…" : "立即回滚"}
                  </button>
                </div>
              ) : (
                <p className="muted">只有管理员可以确认或回滚网络变更。</p>
              )}
            </div>
          ) : null}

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
            <div>
              <dt>DNS 加密</dt>
              <dd>
                {network.dns_encryption === "dot"
                  ? "DoT（DNS over TLS）"
                  : network.dns_encryption === "doh"
                    ? "DoH（本地 HTTPS 代理）"
                    : "未加密"}
                {network.dns_over_tls ? " · TLS 已启用" : ""}
              </dd>
            </div>
          </dl>

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>接口</th>
                  <th>状态</th>
                  <th>速率 / 双工</th>
                  <th>MTU</th>
                  <th>当前地址</th>
                  <th>配置</th>
                  <th className="actions-col">操作</th>
                </tr>
              </thead>
              <tbody>
                {nonLoopback.map((iface) => {
                  const index = draft.interfaces.findIndex((item) => item.name === iface.name);
                  const config = index >= 0 ? draft.interfaces[index] : null;
                  return (
                    <tr key={iface.name}>
                      <td>
                        <div className="cell-main mono">{iface.name}</div>
                        {iface.mac ? <div className="cell-sub mono">{iface.mac}</div> : null}
                      </td>
                      <td>
                        <StatusBadge tone={iface.up ? "ok" : "neutral"}>
                          {iface.oper_state?.toUpperCase() || (iface.up ? "UP" : "DOWN")}
                        </StatusBadge>
                      </td>
                      <td>
                        {iface.speed_mbps ? `${iface.speed_mbps} Mbps` : "—"}
                        <div className="cell-sub">{iface.duplex ?? ""}</div>
                      </td>
                      <td className="mono">{iface.mtu ?? "—"}</td>
                      <td className="mono cell-wrap">
                        {iface.addresses.length > 0
                          ? iface.addresses
                              .map((addr) => `${addr.address}/${addr.prefix_len}`)
                              .join(" · ")
                          : "未配置地址"}
                      </td>
                      <td>
                        {config ? (
                          <>
                            <div>IPv4：{modeLabel(config.ipv4_mode)}</div>
                            <div className="cell-sub">IPv6：{modeLabel(config.ipv6_mode)}</div>
                          </>
                        ) : (
                          <span className="muted">未纳入 ovoNAS 配置</span>
                        )}
                      </td>
                      <td className="actions-col">
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={() => openIfaceEditor(index)}
                          disabled={!config || !canEdit || pending !== null || saving}
                        >
                          <Icon name="edit" size={14} /> 编辑
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="field-row">
            <div className="field">
              <span>默认 / 多网关</span>
              <div className="stack" style={{ gap: 6 }}>
                {draft.gateways.length === 0 ? (
                  <span className="muted">
                    未配置静态网关（自动模式使用 DHCP/RA 下发的默认网关）。
                  </span>
                ) : (
                  draft.gateways.map((gateway, index) => (
                    <div key={`${gateway.interface}-${gateway.family}-${gateway.gateway}-${gateway.metric}-${index}`} className="button-row">
                      <span className="tag">{gateway.family}</span>
                      <span className="mono">
                        {gateway.gateway} · {gateway.interface} · metric {gateway.metric}
                      </span>
                      <button
                        type="button"
                        className="icon-button icon-button--sm"
                        title="移除网关"
                        onClick={() =>
                          mutateDraft((config) => ({
                            ...config,
                            gateways: config.gateways.filter((_, i) => i !== index),
                          }))
                        }
                        disabled={!canEdit || pending !== null || saving}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  ))
                )}
                <div className="button-row">
                  <button
                    type="button"
                    className="button button--outline button--sm"
                    onClick={openGatewayEditor}
                    disabled={!canEdit || pending !== null || saving || draft.interfaces.length === 0}
                  >
                    <Icon name="plus" size={14} /> 添加网关
                  </button>
                </div>
                {network.gateways.length > 0 ? (
                  <div className="cell-sub mono">
                    当前生效：{network.gateways.map((g) => `${g.gateway}（${g.interface}，metric ${g.metric}）`).join(" · ")}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="field">
              <span>DNS 与加密</span>
              <div className="stack" style={{ gap: 6 }}>
                <div className="cell-main">
                  {draft.dns.mode === "manual"
                    ? draft.dns.encryption === "doh"
                      ? `DoH · ${DOH_PROVIDERS.find((item) => item.value === draft.dns.doh_provider)?.label ?? draft.dns.doh_provider}`
                      : `${draft.dns.servers.join(", ") || "未填写 DNS"} · ${
                          draft.dns.encryption === "dot"
                            ? `DoT${draft.dns.tls_hostname ? `（${draft.dns.tls_hostname}）` : ""}`
                            : "不加密"
                        }`
                    : "自动（使用 DHCP/RA 下发的 DNS）"}
                </div>
                {draft.dns.search_domains.length > 0 ? (
                  <div className="cell-sub mono">搜索域：{draft.dns.search_domains.join(", ")}</div>
                ) : null}
                <div className="button-row">
                  <button
                    type="button"
                    className="button button--outline button--sm"
                    onClick={openDnsEditor}
                    disabled={!canEdit || pending !== null || saving}
                  >
                    <Icon name="edit" size={14} /> 编辑 DNS
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <span>网络性能模式</span>
              <Select
                value={draft.performance_mode}
                options={PERFORMANCE_OPTIONS}
                onChange={(next) => {
                  if (!canEdit || pending !== null) return;
                  mutateDraft((config) => ({ ...config, performance_mode: next }));
                }}
                disabled={!canEdit || pending !== null || saving}
                ariaLabel="网络性能模式"
              />
              <span className="muted">写入 sysctl drop-in 并立即应用（TCP 缓冲/拥塞控制/低延迟选项）。</span>
            </div>
            <div className="field">
              <span>当前状态</span>
              <div className="cell-main">
                性能模式：{network.performance_mode} · 配置项来源：{network.config ? "ovoNAS 配置" : "自动探测"}
              </div>
              <span className="muted">修改后点击下方“应用网络配置”。</span>
            </div>
          </div>

          {canEdit ? (
            <div className="button-row">
              <button
                type="button"
                className="button button--solid"
                onClick={() => void handleApply()}
                disabled={!dirty || saving || pending !== null}
              >
                {saving ? "应用中…" : "应用网络配置"}
              </button>
              <button
                type="button"
                className="button button--outline"
                onClick={() => {
                  if (network) {
                    setDraft(cloneConfig(network.config));
                    setDirty(false);
                    setNotice(null);
                  }
                }}
                disabled={!dirty || saving || pending !== null}
              >
                还原
              </button>
              {dirty ? <span className="muted">有未应用的修改。</span> : null}
            </div>
          ) : (
            <p className="muted">只有管理员可以修改网络配置。</p>
          )}
        </div>
      ) : null}

      <Modal
        open={ifaceIndex !== null && ifaceDraft !== null}
        onClose={() => {
          setIfaceIndex(null);
          setIfaceDraft(null);
        }}
        title="编辑网络接口"
        subtitle={ifaceDraft?.name}
        size="md"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => {
                setIfaceIndex(null);
                setIfaceDraft(null);
              }}
            >
              取消
            </button>
            <button type="button" className="button button--solid" onClick={saveIfaceDraft}>
              保存到草稿
            </button>
          </>
        }
      >
        {ifaceDraft ? (
          <div className="stack">
            <label className="field">
              <span>MTU</span>
              <input
                type="number"
                min={576}
                max={65535}
                value={ifaceDraft.mtu}
                onChange={(event) =>
                  setIfaceDraft({ ...ifaceDraft, mtu: Number(event.target.value) })
                }
              />
              <span className="muted">启用 IPv6 时最低 1280；常见值 1500 / 9000。</span>
            </label>
            <div className="field-row">
              <div className="field">
                <span>IPv4 模式</span>
                <Select
                  value={ifaceDraft.ipv4_mode}
                  options={MODE_OPTIONS}
                  onChange={(next) =>
                    setIfaceDraft({
                      ...ifaceDraft,
                      ipv4_mode: next,
                      ipv4_addresses: next === "static" ? ifaceDraft.ipv4_addresses : [],
                    })
                  }
                  ariaLabel="IPv4 模式"
                />
              </div>
              <div className="field">
                <span>IPv6 模式</span>
                <Select
                  value={ifaceDraft.ipv6_mode}
                  options={IPV6_MODE_OPTIONS}
                  onChange={(next) =>
                    setIfaceDraft({
                      ...ifaceDraft,
                      ipv6_mode: next,
                      ipv6_addresses: next === "static" ? ifaceDraft.ipv6_addresses : [],
                    })
                  }
                  ariaLabel="IPv6 模式"
                />
              </div>
            </div>
            {ifaceDraft.ipv4_mode === "static" ? (
              <label className="field">
                <span>IPv4 地址（每行一个 CIDR，如 192.168.1.10/24）</span>
                <textarea
                  className="mono"
                  rows={3}
                  value={ifaceDraft.ipv4_addresses.join("\n")}
                  onChange={(event) =>
                    setIfaceDraft({
                      ...ifaceDraft,
                      ipv4_addresses: event.target.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            ) : null}
            {ifaceDraft.ipv6_mode === "static" ? (
              <label className="field">
                <span>IPv6 地址（每行一个 CIDR，如 2001:db8::10/64）</span>
                <textarea
                  className="mono"
                  rows={3}
                  value={ifaceDraft.ipv6_addresses.join("\n")}
                  onChange={(event) =>
                    setIfaceDraft({
                      ...ifaceDraft,
                      ipv6_addresses: event.target.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            ) : null}
            <p className="muted">
              自动模式通过 systemd-networkd DHCP/RA 获取地址；切换到手动后原有自动地址将被静态地址替换。
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={gatewayOpen}
        onClose={() => setGatewayOpen(false)}
        title="添加网关"
        subtitle="可添加多条网关并通过 metric 决定默认优先级（数值越小越优先）"
        size="sm"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => setGatewayOpen(false)}
            >
              取消
            </button>
            <button type="button" className="button button--solid" onClick={saveGatewayDraft}>
              添加
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="field-row">
            <div className="field">
              <span>接口</span>
              <Select
                value={gatewayDraft.interface}
                options={(draft?.interfaces ?? []).map((iface) => ({
                  value: iface.name,
                  label: iface.name,
                }))}
                onChange={(next) => setGatewayDraft({ ...gatewayDraft, interface: next })}
                ariaLabel="网关接口"
              />
            </div>
            <div className="field">
              <span>协议族</span>
              <Select
                value={gatewayDraft.family}
                options={[
                  { value: "ipv4", label: "IPv4" },
                  { value: "ipv6", label: "IPv6" },
                ]}
                onChange={(next) => setGatewayDraft({ ...gatewayDraft, family: next })}
                ariaLabel="网关协议族"
              />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <span>网关地址</span>
              <input
                className="mono"
                value={gatewayDraft.gateway}
                placeholder={gatewayDraft.family === "ipv4" ? "192.168.1.1" : "fe80::1"}
                onChange={(event) =>
                  setGatewayDraft({ ...gatewayDraft, gateway: event.target.value })
                }
                autoComplete="off"
              />
            </div>
            <div className="field">
              <span>Metric</span>
              <input
                type="number"
                min={1}
                value={gatewayDraft.metric}
                onChange={(event) =>
                  setGatewayDraft({ ...gatewayDraft, metric: Number(event.target.value) })
                }
              />
              <span className="muted">数值越小越优先。</span>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={dnsOpen && dnsDraft !== null}
        onClose={() => {
          setDnsOpen(false);
          setDnsDraft(null);
        }}
        title="编辑 DNS"
        subtitle="支持自动 DNS、手动 DNS 与 DoT / DoH 加密"
        size="md"
        footer={
          <>
            <button
              type="button"
              className="button button--outline"
              onClick={() => {
                setDnsOpen(false);
                setDnsDraft(null);
              }}
            >
              取消
            </button>
            <button type="button" className="button button--solid" onClick={saveDnsDraft}>
              保存到草稿
            </button>
          </>
        }
      >
        {dnsDraft ? (
          <div className="stack">
            <div className="field-row">
              <div className="field">
                <span>DNS 来源</span>
                <Select
                  value={dnsDraft.mode}
                  options={[
                    { value: "auto", label: "自动（DHCP / RA）", description: "使用网络下发的 DNS" },
                    { value: "manual", label: "手动指定", description: "使用下方 DNS 服务器" },
                  ]}
                  onChange={(next) => setDnsDraft({ ...dnsDraft, mode: next })}
                  disabled={dnsDraft.encryption === "doh"}
                  ariaLabel="DNS 来源"
                />
                {dnsDraft.encryption === "doh" ? (
                  <span className="muted">DoH 模式下由本地代理直接转发，不再使用 DHCP DNS。</span>
                ) : null}
              </div>
              <div className="field">
                <span>DNS 加密</span>
                <Select
                  value={dnsDraft.encryption}
                  options={DNS_ENCRYPTION_OPTIONS}
                  onChange={(next) =>
                    setDnsDraft({
                      ...dnsDraft,
                      encryption: next,
                      mode: next === "none" ? dnsDraft.mode : "manual",
                      doh_provider:
                        next === "doh" ? dnsDraft.doh_provider || "cloudflare" : dnsDraft.doh_provider,
                    })
                  }
                  ariaLabel="DNS 加密"
                />
              </div>
            </div>

            {dnsDraft.encryption === "doh" ? (
              <div className="field">
                <span>DoH 提供方</span>
                <Select
                  value={dnsDraft.doh_provider || "cloudflare"}
                  options={DOH_PROVIDERS}
                  onChange={(next) => setDnsDraft({ ...dnsDraft, doh_provider: next })}
                  ariaLabel="DoH 提供方"
                />
                <span className="muted">
                  Core 会监听 127.0.0.1:5353，经固定 HTTPS 提供方转发 DNS 查询；不使用自定义 URL。
                </span>
              </div>
            ) : null}

            {dnsDraft.mode === "manual" && dnsDraft.encryption !== "doh" ? (
              <label className="field">
                <span>DNS 服务器（每行一个 IP，如 1.1.1.1 / 2606:4700:4700::1111）</span>
                <textarea
                  className="mono"
                  rows={3}
                  value={dnsDraft.servers.join("\n")}
                  onChange={(event) =>
                    setDnsDraft({
                      ...dnsDraft,
                      servers: event.target.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            ) : null}

            {dnsDraft.encryption === "dot" ? (
              <label className="field">
                <span>DoT 主机名 / SNI（可选）</span>
                <input
                  className="mono"
                  value={dnsDraft.tls_hostname}
                  placeholder="cloudflare-dns.com"
                  onChange={(event) =>
                    setDnsDraft({ ...dnsDraft, tls_hostname: event.target.value })
                  }
                  autoComplete="off"
                />
                <span className="muted">用于证书校验的 TLS 主机名；留空则按服务器 IP 校验。</span>
              </label>
            ) : null}

            <label className="field">
              <span>DNS 搜索域（可选，逗号或空格分隔）</span>
              <input
                className="mono"
                value={dnsDraft.search_domains.join(" ")}
                placeholder="lan.example home.arpa"
                onChange={(event) =>
                  setDnsDraft({
                    ...dnsDraft,
                    search_domains: event.target.value
                      .split(/[\s,]+/)
                      .map((item) => item.trim())
                      .filter(Boolean),
                  })
                }
                autoComplete="off"
              />
            </label>
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
