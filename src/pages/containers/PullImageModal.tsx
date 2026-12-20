import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { ApiError, pullImage } from "../../api/client";
import { Modal } from "../../components/Modal";
import { useReauth } from "../../components/ReauthProvider";

interface Props {
  open: boolean;
  initialImage?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function PullImageModal({ open, initialImage, onClose, onSuccess }: Props) {
  const { requestReauth } = useReauth();
  const client = useQueryClient();
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setImage(initialImage ?? "");
      setError(null);
    }
  }, [open, initialImage]);

  if (!open) return null;

  const submit = async () => {
    const ref = image.trim();
    if (!ref) {
      setError("请输入镜像引用，例如 nginx:latest");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const authorized = await requestReauth({
        op: "image.pull",
        target: ref,
        actionLabel: `拉取镜像「${ref}」`,
        summary: <>通过当前用户的 rootless Podman 拉取镜像；将使用已配置的加速源与代理</>,
        digest: { action: "pull", image: ref },
      });
      if (!authorized) return;
      const result = await pullImage(ref);
      await client.invalidateQueries({ queryKey: ["runtime", "images"] });
      onSuccess(result.message ?? `已拉取 ${ref}`);
      onClose();
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(`${caught.message}${caught.detail ? ` · ${caught.detail}` : ""}`);
      } else {
        setError(caught instanceof Error ? caught.message : "拉取失败");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="添加镜像"
      size="sm"
      footer={
        <>
          <button type="button" className="button button--outline" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="button button--solid" onClick={() => void submit()} disabled={busy}>
            {busy ? "拉取中…" : "拉取镜像"}
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          <span>镜像引用</span>
          <input
            className="input mono"
            value={image}
            onChange={(event) => setImage(event.target.value)}
            placeholder="nginx:latest 或 ghcr.io/org/app:1.0"
            autoFocus
          />
        </label>
        <p className="muted">拉取可能需要较长时间；请先在加速源设置中配置可用的镜像地址。</p>
        {error ? <div className="alert alert--error" role="alert">{error}</div> : null}
      </div>
    </Modal>
  );
}
