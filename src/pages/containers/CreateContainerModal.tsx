import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { ApiError, createContainer } from "../../api/client";
import { Modal } from "../../components/Modal";
import { useReauth } from "../../components/ReauthProvider";
import { lines, randomContainerName, splitArgs } from "./utils";

interface Props {
  open: boolean;
  initialImage?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function CreateContainerModal({ open, initialImage, onClose, onSuccess }: Props) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [image, setImage] = useState("");
  const [ports, setPorts] = useState("");
  const [env, setEnv] = useState("");
  const [volumes, setVolumes] = useState("");
  const [command, setCommand] = useState("");
  const [restart, setRestart] = useState("no");
  const [autostart, setAutostart] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(randomContainerName());
      setImage(initialImage ?? "");
      setPorts("");
      setEnv("");
      setVolumes("");
      setCommand("");
      setRestart("no");
      setAutostart(true);
      setError(null);
    }
  }, [open, initialImage]);

  if (!open) return null;

  const submit = async () => {
    const payload = {
      name: name.trim(),
      image: image.trim(),
      ports: lines(ports),
      env: lines(env),
      volumes: lines(volumes),
      command: splitArgs(command),
      restart,
      autostart,
    };
    if (!payload.name || !payload.image) {
      setError("容器名和镜像不能为空");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const authorized = await requestReauth({
        op: "container.create",
        target: payload.name,
        actionLabel: `创建并启动容器「${payload.name}」`,
        summary: (
          <>
            镜像：<span className="mono">{payload.image}</span>
            {payload.ports.length > 0 ? <><br />端口：{payload.ports.join(", ")}</> : null}
            {payload.volumes.length > 0 ? <><br />挂载：{payload.volumes.join(", ")}</> : null}
            <br />重启策略：{payload.restart}{payload.autostart ? " · 开机自动启动" : ""}
          </>
        ),
        digest: {
          action: "create",
          autostart: payload.autostart,
          command: payload.command,
          env: payload.env,
          image: payload.image,
          name: payload.name,
          ports: payload.ports,
          restart: payload.restart,
          volumes: payload.volumes,
        },
      });
      if (!authorized) return;
      const result = await createContainer(payload);
      await client.invalidateQueries({ queryKey: ["runtime", "containers"] });
      await client.invalidateQueries({ queryKey: ["runtime", "images"] });
      onSuccess(`容器 ${result.name} 已创建并启动`);
      onClose();
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(`${caught.message}${caught.detail ? ` · ${caught.detail}` : ""}`);
      } else {
        setError(caught instanceof Error ? caught.message : "创建失败");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="添加容器"
      size="md"
      footer={
        <>
          <button type="button" className="button button--outline" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="button button--solid" onClick={() => void submit()} disabled={busy}>
            {busy ? "创建中…" : "创建并启动"}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="form-grid">
          <label className="field">
            <span>容器名</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={64} />
          </label>
          <label className="field">
            <span>镜像</span>
            <input className="input mono" value={image} onChange={(event) => setImage(event.target.value)} placeholder="nginx:latest" />
          </label>
        </div>
        <label className="field">
          <span>端口映射（每行一个，如 8080:80/tcp；宿主端口需 ≥1024）</span>
          <textarea className="input mono" rows={2} value={ports} onChange={(event) => setPorts(event.target.value)} />
        </label>
        <label className="field">
          <span>环境变量（每行 KEY=VALUE）</span>
          <textarea className="input mono" rows={3} value={env} onChange={(event) => setEnv(event.target.value)} />
        </label>
        <label className="field">
          <span>卷挂载（每行 源:目标[:ro|rw]；命名卷或允许的宿主目录）</span>
          <textarea className="input mono" rows={2} value={volumes} onChange={(event) => setVolumes(event.target.value)} />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>启动命令（可选，空格分隔）</span>
            <input className="input mono" value={command} onChange={(event) => setCommand(event.target.value)} />
          </label>
          <label className="field">
            <span>重启策略</span>
            <select className="input" value={restart} onChange={(event) => setRestart(event.target.value)}>
              <option value="no">不自动重启 (no)</option>
              <option value="on-failure">失败时重启 (on-failure)</option>
              <option value="always">总是重启 (always)</option>
              <option value="unless-stopped">除非手动停止 (unless-stopped)</option>
            </select>
          </label>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={autostart} onChange={(event) => setAutostart(event.target.checked)} />
          <span>开机自动启动（标签 ovonas.autostart=true，需在概览启用开机自动启动）</span>
        </label>
        {error ? <div className="alert alert--error" role="alert">{error}</div> : null}
      </div>
    </Modal>
  );
}
