import type { ReactNode } from "react";

import { Icon, type IconName } from "../../components/Icon";
import { settingsHash, type SettingsSection } from "../../routes";

interface SettingsEntry {
  key: SettingsSection;
  label: string;
  icon: IconName;
}

const GROUPS: { label: string; entries: SettingsEntry[] }[] = [
  {
    label: "系统",
    entries: [
      { key: "about", label: "关于", icon: "info" },
      { key: "system", label: "系统", icon: "server" },
      { key: "logs", label: "日志", icon: "layers" },
    ],
  },
  {
    label: "管理",
    entries: [
      { key: "users", label: "用户", icon: "users" },
      { key: "storage", label: "存储", icon: "storage" },
    ],
  },
];

interface SettingsShellProps {
  active: SettingsSection;
  children: ReactNode;
}

export function SettingsShell({ active, children }: SettingsShellProps) {
  return (
    <div className="file-workspace settings-workspace">
      <aside className="file-sidebar settings-sidebar" aria-label="设置分类">
        {GROUPS.map((group) => (
          <div className="file-sidebar__group" key={group.label}>
            <p className="file-sidebar__label">{group.label}</p>
            {group.entries.map((entry) => {
              const isActive = active === entry.key;
              return (
                <a
                  key={entry.key}
                  className={isActive ? "file-place file-place--active" : "file-place"}
                  href={settingsHash(entry.key)}
                  aria-current={isActive ? "page" : undefined}
                >
                  <Icon name={entry.icon} size={16} />
                  <span>{entry.label}</span>
                </a>
              );
            })}
          </div>
        ))}
      </aside>
      <div className="file-main">{children}</div>
    </div>
  );
}
