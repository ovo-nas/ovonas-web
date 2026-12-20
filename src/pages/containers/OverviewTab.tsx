import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  getRuntimePreferences,
  getRuntimeStatus,
  listComposeProjects,
  listContainers,
  listImages,
  setRuntimeService,
} from "../../api/client";
import type { SessionUser } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Notice, type ActionNotice } from "../../components/Notice";
import { PendingPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { StatusBadge } from "../../components/StatusBadge";
import { ProxyModal, MirrorsModal } from "./RuntimeSettingsModals";
import { noticeError } from "./utils";

const POLL_MS = 3000;

interface Point {
  t: number;
  cpu: number;
  mem: number;
  down: number;
  up: number;
}

interface TrendChartProps {
  title: string;
  points: Point[];
  field: "cpu" | "mem" | "net";
  unit: string;
  max?: number;
  down?: boolean;
}

function TrendChart({ title, points, field, unit, max, down }: TrendChartProps) {
  const width = 640;
  const height = 150;
  const padLeft = 34;
  const padBottom = 18;
  const values = points.map((point) =>
    field === "net" ? (down ? point.down : point.up) : point[field],
  );
  const autoMax = Math.max(1, ...values);
  const ceiling = max ?? (autoMax <= 1 ? 1 : autoMax * 1.15);
  const current = values.length > 0 ? (values[values.length - 1] ?? 0) : 0;
  const coords = values.map((value, index) => {
    const x = values.length <= 1 ? width - 4 : padLeft + (index / (values.length - 1)) * (width - padLeft - 8);
    const y = height - padBottom - Math.min(1, value / ceiling) * (height - padBottom - 12);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="metric-chart">
      <div className="metric-chart__head">
        <span className="card__label">{title}</span>
        <span className="mono metric-chart__value">
          {field === "cpu" || field === "mem" ? `${current.toFixed(1)}%` : `${current.toFixed(2)} ${unit}`}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} preserveAspectRatio="none">
        {ticks.map((tick) => {
          const y = height - padBottom - tick * (height - padBottom - 12);
          return (
            <g key={tick}>
              <line x1={padLeft} y1={y} x2={width - 4} y2={y} className="chart-grid" />
              <text x={padLeft - 6} y={y + 4} textAnchor="end" className="chart-label">
                {Math.round(ceiling * tick)}
              </text>
            </g>
          );
        })}
        {coords.length > 1 ? (
          <polyline points={coords.join(" ")} className={down === false ? "chart-line chart-line--up" : "chart-line"} fill="none" />
        ) : null}
        {coords.length === 1 && coords[0] ? (() => {
          const [cx, cy] = coords[0].split(",");
          return <circle cx={cx} cy={cy} r="3" className="chart-dot" />;
        })() : null}
      </svg>
      <div className="metric-chart__foot">
        <span className="mono">
          {field === "cpu" || field === "mem" ? `${current.toFixed(field === "cpu" ? 2 : 0)}${unit}` : `${current.toFixed(2)} ${unit}`}
        </span>
        <span className="muted">最近 {points.length} 个采样点</span>
      </div>
    </div>
  );
}

interface OverviewTabProps {
  user: SessionUser;
}

export function OverviewTab({ user }: OverviewTabProps) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [mirrorsOpen, setMirrorsOpen] = useState(false);
  const [proxyOpen, setProxyOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Point[]>([]);
  const [rates, setRates] = useState({ down: 0, up: 0 });
  const prevNet = useRef<{ rx: number; tx: number; at: number } | null>(null);
  const canManage = user.role === "administrator" || user.role === "operator";

  const runtimeQuery = useQuery({
    queryKey: ["runtime"],
    queryFn: ({ signal }) => getRuntimeStatus(signal),
    refetchInterval: POLL_MS,
  });
  const containersQuery = useQuery({
    queryKey: ["runtime", "containers"],
    queryFn: ({ signal }) => listContainers(signal),
    refetchInterval: POLL_MS,
  });
  const imagesQuery = useQuery({
    queryKey: ["runtime", "images"],
    queryFn: ({ signal }) => listImages(signal),
    refetchInterval: 10_000,
  });
  const prefsQuery = useQuery({
    queryKey: ["runtime", "preferences"],
    queryFn: ({ signal }) => getRuntimePreferences(signal),
    refetchInterval: 15_000,
  });
  const composeQuery = useQuery({
    queryKey: ["runtime", "compose"],
    queryFn: ({ signal }) => listComposeProjects(signal),
    refetchInterval: 10_000,
  });

  const containers = containersQuery.data ?? [];
  const images = imagesQuery.data ?? [];
  const runtime = runtimeQuery.data;
  const prefs = prefsQuery.data;

  useEffect(() => {
    const running = containers.filter((item) => item.state === "running");
    let cpu = 0;
    let memUsed = 0;
    let memLimit = 0;
    let rx = 0;
    let tx = 0;
    for (const item of running) {
      const stats = item.stats;
      if (!stats) continue;
      cpu += stats.cpu_percent;
      memUsed += stats.memory_bytes;
      memLimit += stats.memory_limit_bytes;
      rx += stats.net_rx_bytes;
      tx += stats.net_tx_bytes;
    }
    const now = Date.now();
    let downRate = 0;
    let upRate = 0;
    if (prevNet.current) {
      const seconds = Math.max(0.2, (now - prevNet.current.at) / 1000);
      downRate = Math.max(0, rx - prevNet.current.rx) / seconds / 1024;
      upRate = Math.max(0, tx - prevNet.current.tx) / seconds / 1024;
    }
    prevNet.current = { rx, tx, at: now };
    setRates({ down: downRate, up: upRate });
    const memPercent = memLimit > 0 ? (memUsed / memLimit) * 100 : 0;
    const point: Point = {
      t: now,
      cpu: Math.min(100, cpu),
      mem: Math.min(100, memPercent),
      down: downRate,
      up: upRate,
    };
    setHistory((current) => [...current.slice(-39), point]);
  }, [containersQuery.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const runningCount = containers.filter((item) => item.state === "running").length;
  const abnormalCount = containers.filter((item) => ["dead", "restarting"].includes(item.state.toLowerCase())).length;
  const projects = composeQuery.data ?? [];
  const runningProjects = projects.filter((item) => item.status === "running").length;
  const abnormalProjects = projects.filter((item) => item.status === "partial").length;
  const usedImages = new Set(
    containers
      .map((item) => item.image_id)
      .filter((id): id is string => Boolean(id)),
  );
  const usedImageCount = images.filter((image) => {
    for (const id of usedImages) {
      if (id === image.id || id.startsWith(image.id) || image.id.startsWith(id)) return true;
    }
    return false;
  }).length;

  const toggleService = async (nextEnabled: boolean) => {
    if (!prefs) return;
    if (nextEnabled === prefs.service_enabled) return;
    setBusy(true);
    try {
      const authorized = await requestReauth({
        op: "runtime.settings",
        target: "runtime/preferences",
        actionLabel: nextEnabled ? "启用容器管理服务" : "停用容器管理服务",
        summary: nextEnabled ? (
          <>启用后可以创建/启动容器。</>
        ) : (
          <>停用会停止当前用户的全部运行中容器，并阻止创建/启动/拉取操作。</>
        ),
        digest: { action: "service" },
      });
      if (!authorized) return;
      await setRuntimeService({ service_enabled: nextEnabled, auto_start: prefs.auto_start });
      await client.invalidateQueries({ queryKey: ["runtime", "preferences"] });
      await client.invalidateQueries({ queryKey: ["runtime", "containers"] });
      setNotice({ tone: "ok", title: nextEnabled ? "容器管理已启用" : "容器管理已停用" });
    } catch (error) {
      setNotice(noticeError("切换服务失败", error));
    } finally {
      setBusy(false);
    }
  };

  const toggleAutoStart = async (next: boolean) => {
    if (!prefs) return;
    setBusy(true);
    try {
      const authorized = await requestReauth({
        op: "runtime.settings",
        target: "runtime/preferences",
        actionLabel: next ? "开启容器开机自动启动" : "关闭容器开机自动启动",
        summary: next ? <>Core 启动后自动启动带 <code>ovonas.autostart=true</code> 标签的容器。</> : <>Core 启动时不再自动启动托管容器。</>,
        digest: { action: "service" },
      });
      if (!authorized) return;
      await setRuntimeService({ service_enabled: prefs.service_enabled, auto_start: next });
      await client.invalidateQueries({ queryKey: ["runtime", "preferences"] });
      setNotice({ tone: "ok", title: next ? "已开启开机自动启动" : "已关闭开机自动启动" });
    } catch (error) {
      setNotice(noticeError("保存设置失败", error));
    } finally {
      setBusy(false);
    }
  };

  if (runtimeQuery.isPending) {
    return <TableSkeleton rows={4} columns={3} label="正在读取运行时概览…" />;
  }
  if (!runtime) {
    return (
      <PendingPanel
        method="GET"
        path="/runtime"
        description="无法读取当前用户的用户态 Podman 状态。"
        onRetry={() => void runtimeQuery.refetch()}
      />
    );
  }

  return (
    <div className="stack">
      <div className="overview-grid">
        <section className="card health-card">
          <div className="health-card__head">
            <div>
              <h2 className="card__title">健康</h2>
              <p className="card__hint">{runtime.running ? "所有服务运行状态健康" : runtime.message ?? "运行时不可用"}</p>
            </div>
            <span className="health-card__badge" aria-hidden="true">
              <Icon name="check" size={26} />
            </span>
          </div>
          <div className="health-stats">
            <div className="health-stat">
              <span className="health-stat__label"><Icon name="layers" size={15} /> 项目</span>
              <strong>{projects.length}</strong>
              <span className="health-stat__meta">运行 {runningProjects} · 异常 {abnormalProjects}</span>
            </div>
            <div className="health-stat">
              <span className="health-stat__label"><Icon name="image" size={15} /> 镜像</span>
              <strong>{images.length}</strong>
              <span className="health-stat__meta">已使用 {usedImageCount}</span>
            </div>
            <div className="health-stat">
              <span className="health-stat__label"><Icon name="containers" size={15} /> 容器</span>
              <strong>{containers.length}</strong>
              <span className="health-stat__meta">运行 {runningCount}{abnormalCount > 0 ? ` · 异常 ${abnormalCount}` : ""}</span>
            </div>
          </div>
        </section>

        <section className="card runtime-service-card">
          <div className="card__head card__head--plain">
            <div>
              <h2 className="card__title">Podman 用户态服务</h2>
              <p className="card__hint">无守护进程；以当前映射 Linux 用户运行 rootless Podman</p>
            </div>
            <StatusBadge tone={runtime.running ? (prefs?.service_enabled === false ? "warn" : "ok") : "error"} pulse={runtime.running && prefs?.service_enabled !== false}>
              {runtime.running ? (prefs?.service_enabled === false ? "已停用" : "运行中") : "不可用"}
            </StatusBadge>
          </div>
          <div className="switch-row">
            <span>启用容器管理服务</span>
            <button
              type="button"
              role="switch"
              aria-checked={prefs?.service_enabled ?? true}
              className={(prefs?.service_enabled ?? true) ? "switch switch--on" : "switch"}
              disabled={!canManage || busy || !prefs}
              onClick={() => void toggleService(!(prefs?.service_enabled ?? true))}
            >
              <span className="switch__knob" />
            </button>
          </div>
          <div className="switch-row">
            <span>开机自动启动托管容器</span>
            <button
              type="button"
              role="switch"
              aria-checked={prefs?.auto_start ?? false}
              className={prefs?.auto_start ? "switch switch--on" : "switch"}
              disabled={!canManage || busy || !prefs}
              onClick={() => void toggleAutoStart(!(prefs?.auto_start ?? false))}
            >
              <span className="switch__knob" />
            </button>
          </div>
          <div className="runtime-service-card__path">
            <span className="card__label">用户态存储位置</span>
            <code className="cell-wrap">{runtime.storage_path ?? "—"}</code>
          </div>
          <div className="runtime-service-card__actions">
            <button type="button" className="button button--outline button--sm" onClick={() => setMirrorsOpen(true)}>
              加速源设置
            </button>
            <button type="button" className="button button--outline button--sm" onClick={() => setProxyOpen(true)}>
              代理设置
            </button>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">信息监控</h2>
            <p className="card__hint">当前用户态运行中容器的实时资源汇总（每 3 秒采样）</p>
          </div>
          <span className="mono muted">
            ↓ {rates.down.toFixed(2)} KiB/s · ↑ {rates.up.toFixed(2)} KiB/s
          </span>
        </div>
        <div className="chart-grid-layout">
          <TrendChart title="CPU 使用率 (%)" points={history} field="cpu" unit="%" max={100} />
          <TrendChart title="内存使用率 (%)" points={history} field="mem" unit="%" max={100} />
          <TrendChart title="网络下载 (KiB/s)" points={history} field="net" unit="KiB/s" down />
          <TrendChart title="网络上传 (KiB/s)" points={history} field="net" unit="KiB/s" down={false} />
        </div>
      </section>

      <MirrorsModal open={mirrorsOpen} onClose={() => setMirrorsOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "已保存", message })} />
      <ProxyModal open={proxyOpen} onClose={() => setProxyOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "已保存", message })} />
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
