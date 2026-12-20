import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  getRuntimePreferences,
  getRuntimeStatus,
  listComposeProjects,
  listContainers,
  listImages,
  listStoragePools,
  setRuntimeService,
} from "../../api/client";
import type { SessionUser } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Notice, type ActionNotice } from "../../components/Notice";
import { PendingPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { StatusBadge } from "../../components/StatusBadge";
import { formatBytes } from "../../lib/format";
import {
  MirrorsModal,
  ProxyModal,
  StorageLocationModal,
  poolProfileLabel,
} from "./RuntimeSettingsModals";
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
  idle?: boolean;
}

function TrendChart({ title, points, field, unit, max, down, idle }: TrendChartProps) {
  const width = 640;
  const height = 132;
  const padLeft = 32;
  const padBottom = 14;
  const padTop = 10;
  const displayPoints = points.slice(-20);
  const values = displayPoints.map((point) =>
    field === "net" ? (down ? point.down : point.up) : point[field],
  );
  const autoMax = Math.max(1, ...values);
  const ceiling = max ?? (autoMax <= 1 ? 1 : Math.ceil(autoMax * 1.15));
  const latest = values.length > 0 ? (values[values.length - 1] ?? 0) : 0;
  const coords = values.map((value, index) => {
    const x =
      values.length <= 1
        ? width - 6
        : padLeft + (index / (values.length - 1)) * (width - padLeft - 6);
    const y = height - padBottom - Math.min(1, value / ceiling) * (height - padBottom - padTop);
    return { x, y };
  });
  const baseY = height - padBottom;
  const linePath = coords
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1]?.x.toFixed(1)} ${baseY} L ${coords[0]?.x.toFixed(1)} ${baseY} Z`
      : null;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const formatTick = (value: number) =>
    ceiling >= 10 ? String(Math.round(value)) : value >= 1 ? value.toFixed(0) : value.toFixed(1);
  const currentLabel =
    field === "cpu"
      ? `${latest.toFixed(1)}%`
      : field === "mem"
        ? `${latest.toFixed(0)}%`
        : `${latest.toFixed(2)} ${unit}`;

  return (
    <div className="metric-chart">
      <div className="metric-chart__head">
        <span className="card__label">{title}</span>
        <span className="mono metric-chart__value">{currentLabel}</span>
      </div>
      <div className="metric-chart__plot">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} preserveAspectRatio="none">
          {ticks.map((tick) => {
            const y = height - padBottom - tick * (height - padBottom - padTop);
            return (
              <g key={tick}>
                <line x1={padLeft} y1={y} x2={width - 4} y2={y} className="chart-grid" />
                <text x={padLeft - 7} y={y + 3.5} textAnchor="end" className="chart-label">
                  {formatTick(ceiling * tick)}
                </text>
              </g>
            );
          })}
          {areaPath ? <path d={areaPath} className={down === false ? "chart-area chart-area--up" : "chart-area"} /> : null}
          {coords.length > 1 ? (
            <polyline
              points={coords.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ")}
              className={down === false ? "chart-line chart-line--up" : "chart-line"}
              fill="none"
            />
          ) : null}
          {coords.length > 0 ? (
            <circle
              cx={coords[coords.length - 1]?.x}
              cy={coords[coords.length - 1]?.y}
              r="3"
              className={down === false ? "chart-dot chart-dot--up" : "chart-dot"}
            />
          ) : null}
        </svg>
        {idle ? <span className="metric-chart__empty">暂无运行中容器</span> : null}
      </div>
      <div className="metric-chart__foot">
        <span className="mono">{currentLabel}</span>
        <span className="muted">最近 {displayPoints.length} 个采样点</span>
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
  const [storageOpen, setStorageOpen] = useState(false);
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
  const poolsQuery = useQuery({
    queryKey: ["storage", "pools"],
    queryFn: ({ signal }) => listStoragePools(signal),
    refetchInterval: 15_000,
    retry: false,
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

  const selectedPool = (poolsQuery.data ?? []).find(
    (pool) => pool.id === prefs?.storage_pool_id,
  );
  const storageName = prefs?.storage_pool_id
    ? selectedPool
      ? `存储空间 ${selectedPool.name}`
      : "已选存储空间（不可用）"
    : "系统默认存储";
  const storageMeta = selectedPool
    ? selectedPool.status === "online"
      ? `${formatBytes(selectedPool.capacity?.free_bytes ?? 0)} 可用 · ${poolProfileLabel(selectedPool)}`
      : `未挂载（${selectedPool.status}）`
    : prefs?.storage_path ?? runtime?.storage_path ?? "—";
  const serviceEnabled = prefs?.service_enabled !== false;
  const healthy = Boolean(runtime?.running) && serviceEnabled && abnormalCount === 0 && abnormalProjects === 0;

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

  const idle = runningCount === 0;
  const healthText = healthy
    ? "所有服务运行状态健康"
    : !runtime.running
      ? runtime.message ?? "运行时不可用"
      : !serviceEnabled
        ? "容器管理服务已停用"
        : abnormalCount > 0 || abnormalProjects > 0
          ? "存在异常容器或项目，请检查"
          : "部分服务需要关注";

  return (
    <div className="stack overview-page">
      <div className="overview-kpis">
        <div className="card kpi-card">
          <span className="kpi-card__icon kpi-card__icon--blue"><Icon name="containers" size={19} /></span>
          <div className="kpi-card__body">
            <span className="kpi-card__label">容器</span>
            <strong className="kpi-card__value">{containers.length}</strong>
            <span className="kpi-card__meta">运行 {runningCount}{abnormalCount > 0 ? ` · 异常 ${abnormalCount}` : ""}</span>
          </div>
        </div>
        <div className="card kpi-card">
          <span className="kpi-card__icon kpi-card__icon--green"><Icon name="play" size={19} /></span>
          <div className="kpi-card__body">
            <span className="kpi-card__label">运行中容器</span>
            <strong className="kpi-card__value">{runningCount}</strong>
            <span className="kpi-card__meta">共 {containers.length} 个容器</span>
          </div>
        </div>
        <div className="card kpi-card">
          <span className="kpi-card__icon kpi-card__icon--violet"><Icon name="layers" size={19} /></span>
          <div className="kpi-card__body">
            <span className="kpi-card__label">Compose 项目</span>
            <strong className="kpi-card__value">{projects.length}</strong>
            <span className="kpi-card__meta">运行 {runningProjects}{abnormalProjects > 0 ? ` · 异常 ${abnormalProjects}` : ""}</span>
          </div>
        </div>
        <div className="card kpi-card">
          <span className="kpi-card__icon kpi-card__icon--amber"><Icon name="image" size={19} /></span>
          <div className="kpi-card__body">
            <span className="kpi-card__label">本地镜像</span>
            <strong className="kpi-card__value">{images.length}</strong>
            <span className="kpi-card__meta">已使用 {usedImageCount} 个</span>
          </div>
        </div>
      </div>

      <div className="overview-top">
        <section className="card health-card">
          <div className="overview-section-head">
            <div>
              <h2 className="card__title">健康状态</h2>
              <p className="card__hint">用户态运行时与关键服务检查</p>
            </div>
            <span className={healthy ? "health-pill health-pill--ok" : "health-pill health-pill--warn"}>
              <span className="health-pill__dot" />
              {healthy ? "健康" : "注意"}
            </span>
          </div>
          <div className={healthy ? "health-banner health-banner--ok" : "health-banner health-banner--warn"}>
            <span className="health-banner__icon" aria-hidden="true">
              <Icon name={healthy ? "check" : "warning"} size={20} />
            </span>
            <div>
              <strong>{healthText}</strong>
              <p>无守护进程 · 当前以映射 Linux 用户运行 rootless Podman</p>
            </div>
          </div>
          <div className="health-facts">
            <div>
              <span>Podman 版本</span>
              <strong>{runtime.version ?? "—"}</strong>
            </div>
            <div>
              <span>Compose</span>
              <strong>
                {runtime.compose?.installed
                  ? runtime.compose.version ?? "已安装"
                  : "未安装"}
              </strong>
            </div>
            <div>
              <span>映射 Linux 账号</span>
              <strong>{runtime.user ?? "—"}<small>UID {runtime.uid ?? "—"}</small></strong>
            </div>
          </div>
        </section>

        <section className="card runtime-service-card">
          <div className="overview-section-head">
            <div>
              <h2 className="card__title">Podman 用户态服务</h2>
              <p className="card__hint">无守护进程；以当前映射 Linux 用户运行 rootless Podman</p>
            </div>
            <StatusBadge
              tone={runtime.running ? (serviceEnabled ? "ok" : "warn") : "error"}
              pulse={runtime.running && serviceEnabled}
            >
              {runtime.running ? (serviceEnabled ? "运行中" : "已停用") : "不可用"}
            </StatusBadge>
          </div>
          <button
            type="button"
            className="storage-location-row"
            onClick={() => setStorageOpen(true)}
            disabled={!canManage || !prefs}
            title="选择存储空间"
          >
            <span className="storage-location-row__icon">
              <Icon name="storage" size={18} />
            </span>
            <span className="storage-location-row__body">
              <span className="card__label">存储位置</span>
              <strong>{storageName}</strong>
              <small title={storageMeta}>{storageMeta}</small>
            </span>
            <span className="storage-location-row__edit" aria-hidden="true">
              <Icon name="edit" size={15} />
            </span>
          </button>
          <div className="service-switches">
            <div className="switch-row">
              <span className="switch-row__text">
                <strong>启用容器管理服务</strong>
                <small>停用后停止运行中容器，并阻止创建、启动与拉取</small>
              </span>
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
              <span className="switch-row__text">
                <strong>开机自动启动托管容器</strong>
                <small>Core 启动后拉起带 <code>ovonas.autostart=true</code> 标签的容器</small>
              </span>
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
          </div>
          <div className="service-footer">
            <div className="runtime-service-card__actions">
              <button type="button" className="button button--outline button--sm" onClick={() => setMirrorsOpen(true)}>
                加速源设置
              </button>
              <button type="button" className="button button--outline button--sm" onClick={() => setProxyOpen(true)}>
                代理设置
              </button>
            </div>
          </div>
        </section>
      </div>

      <section className="card monitor-card">
        <div className="overview-section-head">
          <div>
            <h2 className="card__title">信息监控</h2>
            <p className="card__hint">当前用户态运行中容器的实时资源汇总 · 每 3 秒采样</p>
          </div>
          <div className="monitor-rates mono">
            <span className="monitor-rate"><i className="monitor-rate__dot monitor-rate__dot--down" />↓ {rates.down.toFixed(2)} KiB/s</span>
            <span className="monitor-rate"><i className="monitor-rate__dot monitor-rate__dot--up" />↑ {rates.up.toFixed(2)} KiB/s</span>
          </div>
        </div>
        <div className="chart-grid-layout">
          <TrendChart title="CPU 使用率 (%)" points={history} field="cpu" unit="%" max={100} idle={idle} />
          <TrendChart title="内存使用率 (%)" points={history} field="mem" unit="%" max={100} idle={idle} />
          <TrendChart title="网络下载 (KiB/s)" points={history} field="net" unit="KiB/s" down idle={idle} />
          <TrendChart title="网络上传 (KiB/s)" points={history} field="net" unit="KiB/s" down={false} idle={idle} />
        </div>
      </section>

      <MirrorsModal open={mirrorsOpen} onClose={() => setMirrorsOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "已保存", message })} />
      <ProxyModal open={proxyOpen} onClose={() => setProxyOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "已保存", message })} />
      <StorageLocationModal open={storageOpen} onClose={() => setStorageOpen(false)} onSuccess={(message) => setNotice({ tone: "ok", title: "存储位置已切换", message })} />
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
