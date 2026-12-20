import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  ApiError,
  getRuntimePreferences,
  setRuntimeMirrors,
  setRuntimeProxy,
} from "../../api/client";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { useReauth } from "../../components/ReauthProvider";
import { lines } from "./utils";

function ModalError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="alert alert--error" role="alert">
      {error}
    </div>
  );
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    return `${error.message}${error.detail ? ` · ${error.detail}` : ""}`;
  }
  return error instanceof Error ? error.message : "操作失败";
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function MirrorsModal({ open, onClose, onSuccess }: ModalProps) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [items, setItems] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const prefsQuery = useQuery({
    queryKey: ["runtime", "preferences"],
    queryFn: ({ signal }) => getRuntimePreferences(signal),
    enabled: open,
  });

  useEffect(() => {
    if (open && prefsQuery.data) {
      setItems(prefsQuery.data.mirrors);
      setInput("");
      setError(null);
    }
  }, [open, prefsQuery.data]);

  if (!open) return null;

  const add = () => {
    const value = input.trim();
    if (!value) return;
    if (!/^https?:\/\//i.test(value)) {
      setError("加速源必须以 http:// 或 https:// 开头");
      return;
    }
    if (items.length >= 10) {
      setError("最多配置 10 个加速源");
      return;
    }
    setItems((current) => [...current, value.replace(/\/+$/, "")]);
    setInput("");
    setError(null);
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    setItems((current) => {
      const next = [...current];
      const [item] = next.splice(from, 1);
      if (item !== undefined) next.splice(to, 0, item);
      return next;
    });
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const authorized = await requestReauth({
        op: "runtime.settings",
        target: "runtime/preferences",
        actionLabel: "保存镜像加速源",
        summary: <>加速源数量：{items.length}；按列表顺序优先尝试</>,
        digest: { action: "mirrors" },
      });
      if (!authorized) return;
      await setRuntimeMirrors(items);
      await client.invalidateQueries({ queryKey: ["runtime", "preferences"] });
      onSuccess("加速源已保存并立即生效");
      onClose();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="加速源设置"
      size="md"
      footer={
        <>
          <button type="button" className="button button--outline" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="button button--solid" onClick={() => void save()} disabled={busy || prefsQuery.isPending}>
            {busy ? "保存中…" : "保存并应用"}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">配置 Docker Hub 镜像加速地址（写入用户态 Podman 的 registries.conf）；可拖拽行或使用箭头调整优先级。</p>
        <div className="mirror-add-row">
          <input
            className="input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            placeholder="https://mirror.example.com"
          />
          <button type="button" className="button button--outline" onClick={add}>
            <Icon name="plus" size={15} /> 添加
          </button>
        </div>
        <ModalError error={error} />
        {prefsQuery.isPending ? (
          <p className="muted">正在读取设置…</p>
        ) : items.length === 0 ? (
          <p className="muted">尚未配置加速源，Podman 将直接访问 Docker Hub。</p>
        ) : (
          <div className="mirror-table">
            <div className="mirror-row mirror-row--head">
              <span>URL</span>
              <span>备注</span>
              <span />
            </div>
            {items.map((url, index) => (
              <div
                key={`${url}-${index}`}
                className="mirror-row"
                draggable
                onDragStart={() => setDragIndex(index)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null) {
                    setItems((current) => {
                      const next = [...current];
                      const [moved] = next.splice(dragIndex, 1);
                      if (moved !== undefined) next.splice(index, 0, moved);
                      return next;
                    });
                    setDragIndex(null);
                  }
                }}
              >
                <span className="mono cell-wrap">{url}</span>
                <span className="muted">{index === 0 ? "优先镜像" : "—"}</span>
                <span className="mirror-actions">
                  <button type="button" className="icon-button icon-button--sm" title="上移" disabled={index === 0} onClick={() => move(index, index - 1)}>
                    ↑
                  </button>
                  <button type="button" className="icon-button icon-button--sm" title="下移" disabled={index === items.length - 1} onClick={() => move(index, index + 1)}>
                    ↓
                  </button>
                  <button type="button" className="icon-button icon-button--sm" title="删除" onClick={() => setItems((current) => current.filter((_, idx) => idx !== index))}>
                    <Icon name="trash" size={14} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="muted">可拖拽调整顺序，提高加速源的优先级。</p>
      </div>
    </Modal>
  );
}

export function ProxyModal({ open, onClose, onSuccess }: ModalProps) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [server, setServer] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [hasPassword, setHasPassword] = useState(false);
  const [noProxy, setNoProxy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prefsQuery = useQuery({
    queryKey: ["runtime", "preferences"],
    queryFn: ({ signal }) => getRuntimePreferences(signal),
    enabled: open,
  });

  useEffect(() => {
    if (open && prefsQuery.data) {
      const proxy = prefsQuery.data.proxy;
      setEnabled(proxy.enabled);
      setServer(proxy.server);
      setUsername(proxy.username);
      setPassword("");
      setHasPassword(proxy.has_password);
      setNoProxy(proxy.no_proxy.join("\n"));
      setError(null);
    }
  }, [open, prefsQuery.data]);

  if (!open) return null;

  const save = async () => {
    if (enabled && !/^https?:\/\//i.test(server.trim())) {
      setError("代理服务器必须以 http:// 或 https:// 开头");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const authorized = await requestReauth({
        op: "runtime.settings",
        target: "runtime/preferences",
        actionLabel: "保存代理设置",
        summary: <>代理：{enabled ? server || "未填写地址" : "关闭"}；用于 Podman 拉取镜像与构建</>,
        digest: { action: "proxy" },
      });
      if (!authorized) return;
      await setRuntimeProxy({
        enabled,
        server: server.trim(),
        username: username.trim(),
        password: password ? password : undefined,
        no_proxy: lines(noProxy),
      });
      await client.invalidateQueries({ queryKey: ["runtime", "preferences"] });
      onSuccess("代理设置已保存并立即生效");
      onClose();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="代理设置"
      size="md"
      footer={
        <>
          <button type="button" className="button button--outline" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="button button--solid" onClick={() => void save()} disabled={busy || prefsQuery.isPending}>
            {busy ? "保存中…" : "保存并应用"}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">访问 Docker 仓库的相关操作（如拉取镜像）时使用代理；只作用于当前用户的 rootless Podman。</p>
        <label className="checkbox-row">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <span>启用代理</span>
        </label>
        <label className="field">
          <span>服务器</span>
          <input
            className="input mono"
            value={server}
            onChange={(event) => setServer(event.target.value)}
            placeholder="http://proxy.example.com:3128"
            maxLength={512}
          />
        </label>
        <label className="field">
          <span>账号（可选）</span>
          <input className="input" value={username} onChange={(event) => setUsername(event.target.value)} maxLength={256} />
        </label>
        <label className="field">
          <span>密码（可选）</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={hasPassword ? "已设置，留空保持不变" : "未设置"}
            maxLength={512}
          />
        </label>
        <label className="field">
          <span>不代理域名</span>
          <textarea
            className="input"
            rows={4}
            value={noProxy}
            onChange={(event) => setNoProxy(event.target.value)}
            placeholder={"例如：localhost,127.0.0.1,.internal\n每行一个"}
          />
        </label>
        <ModalError error={error} />
      </div>
    </Modal>
  );
}
