import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { createNetwork, getRuntimePreferences, listNetworks, removeNetwork } from "../../api/client";
import type { RuntimeNetwork } from "../../api/endpoints";
import type { SessionUser } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { Notice, type ActionNotice } from "../../components/Notice";
import { EmptyPanel, ErrorPanel, TableSkeleton } from "../../components/PageState";
import { useReauth } from "../../components/ReauthProvider";
import { noticeError, shortId } from "./utils";

interface Props {
  user: SessionUser;
}

export function NetworksTab({ user }: Props) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const canManage = user.role === "administrator" || user.role === "operator";

  const networksQuery = useQuery({
    queryKey: ["runtime", "networks"],
    queryFn: ({ signal }) => listNetworks(signal),
    refetchInterval: 10_000,
  });
  const prefsQuery = useQuery({
    queryKey: ["runtime", "preferences"],
    queryFn: ({ signal }) => getRuntimePreferences(signal),
  });
  const serviceEnabled = prefsQuery.data?.service_enabled ?? true;

  const networks = networksQuery.data ?? [];
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return keyword ? networks.filter((n) => `${n.name} ${n.driver} ${n.id}`.toLowerCase().includes(keyword)) : networks;
  }, [networks, search]);

  const create = async () => {
    const value = name.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value)) {
      setError("网络名只允许字母数字与 _ . -，且不能以符号开头");
      return;
    }
    setError(null);
    const authorized = await requestReauth({
      op: "network.manage",
      target: value,
      actionLabel: `创建 Podman 网络「${value}」`,
      summary: <>在当前用户的 rootless Podman 中创建网络。</>,
      digest: { action: "create", name: value },
    });
    if (!authorized) return;
    setBusy(`${value}:create`);
    try {
      await createNetwork(value);
      setCreateOpen(false);
      setName("");
      setNotice({ tone: "ok", title: "网络已创建", message: value });
      await client.invalidateQueries({ queryKey: ["runtime", "networks"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "创建失败");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (network: RuntimeNetwork) => {
    const authorized = await requestReauth({
      op: "network.manage",
      target: network.name,
      actionLabel: `删除网络「${network.name}」`,
      summary: <>删除当前用户态 Podman 网络；被容器使用的网络会删除失败。</>,
      digest: { action: "remove", name: network.name },
    });
    if (!authorized) return;
    setBusy(`${network.name}:remove`);
    try {
      await removeNetwork(network.name);
      setNotice({ tone: "ok", title: "网络已删除", message: network.name });
      await client.invalidateQueries({ queryKey: ["runtime", "networks"] });
    } catch (caught) {
      setNotice(noticeError("删除网络失败", caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <section className="card">
        <div className="card__head card__head--wrap">
          <div>
            <h2 className="card__title">网络管理</h2>
            <p className="card__hint">当前用户态 Podman 网络列表。</p>
          </div>
          <div className="toolbar">
            <div className="search-field">
              <Icon name="search" size={16} />
              <input className="input" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索网络" />
            </div>
            <button type="button" className="icon-button" title="刷新" onClick={() => void networksQuery.refetch()} disabled={networksQuery.isFetching}>
              <Icon name="refresh" size={16} />
            </button>
            <button type="button" className="button button--solid" onClick={() => setCreateOpen(true)} disabled={!canManage || !serviceEnabled}>
              <Icon name="plus" size={15} /> 新建网络
            </button>
          </div>
        </div>
        {networksQuery.isPending ? (
          <TableSkeleton rows={3} columns={4} label="正在读取网络…" />
        ) : networksQuery.isError ? (
          <ErrorPanel error={networksQuery.error} title="无法读取网络" onRetry={() => void networksQuery.refetch()} />
        ) : networks.length === 0 ? (
          <EmptyPanel icon="network" title="没有网络" description="点击「新建网络」创建自定义 Podman 网络。" />
        ) : (
          <div className="container-card-list">
            {filtered.map((network) => (
              <article className="container-card" key={network.id}>
                <div className="container-card__avatar"><Icon name="network" size={22} /></div>
                <div className="container-card__body">
                  <div className="container-card__title-row">
                    <strong>{network.name}</strong>
                    <span className="tag">{network.driver}</span>
                  </div>
                  <div className="container-card__meta">
                    <span className="mono" title={network.id}>{shortId(network.id)}</span>
                    <span>子网: {network.subnets.length > 0 ? network.subnets.join(", ") : "—"}</span>
                  </div>
                </div>
                <div className="container-card__actions">
                  {canManage ? (
                    <button type="button" className="button button--danger button--sm" disabled={busy === `${network.name}:remove`} onClick={() => void remove(network)}>
                      删除
                    </button>
                  ) : <span className="muted">只读</span>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <Modal
        open={createOpen}
        onClose={busy ? () => undefined : () => setCreateOpen(false)}
        title="新建网络"
        size="sm"
        footer={
          <>
            <button type="button" className="button button--outline" onClick={() => setCreateOpen(false)} disabled={busy !== null}>取消</button>
            <button type="button" className="button button--solid" onClick={() => void create()} disabled={busy !== null}>创建</button>
          </>
        }
      >
        <div className="stack">
          <label className="field">
            <span>网络名</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="my-network" autoFocus />
          </label>
          {error ? <div className="alert alert--error" role="alert">{error}</div> : null}
        </div>
      </Modal>
      {notice ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
