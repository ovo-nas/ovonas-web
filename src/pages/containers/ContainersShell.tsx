import type { ReactNode } from "react";

import { Icon, type IconName } from "../../components/Icon";
import { containersHash, type ContainerTab } from "../../routes";

const ENTRIES: { key: ContainerTab; label: string; icon: IconName }[] = [
  { key: "overview", label: "概览", icon: "home" },
  { key: "containers", label: "容器", icon: "containers" },
  { key: "compose", label: "Compose", icon: "layers" },
  { key: "images", label: "本地镜像", icon: "image" },
  { key: "registry", label: "镜像仓库", icon: "store" },
  { key: "networks", label: "网络", icon: "network" },
];

interface ContainersShellProps {
  active: ContainerTab;
  children: ReactNode;
}

export function ContainersShell({ active, children }: ContainersShellProps) {
  return (
    <div className="containers-shell">
      <nav className="container-tabs" aria-label="容器管理分类">
        {ENTRIES.map((entry) => {
          const isActive = active === entry.key;
          return (
            <a
              key={entry.key}
              className={isActive ? "container-tab container-tab--active" : "container-tab"}
              href={containersHash(entry.key)}
              aria-current={isActive ? "page" : undefined}
            >
              <Icon name={entry.icon} size={15} />
              <span>{entry.label}</span>
            </a>
          );
        })}
      </nav>
      <div className="containers-body">{children}</div>
    </div>
  );
}
