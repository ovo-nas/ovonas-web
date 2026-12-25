import { StorageDetailPage } from "./StorageDetailPage";
import { StorageNewPage } from "./StorageNewPage";
import { StoragePage } from "./StoragePage";
import { UsersPage } from "./UsersPage";
import { SettingsAbout } from "./settings/SettingsAbout";
import { SettingsLogs } from "./settings/SettingsLogs";
import { SettingsShell } from "./settings/SettingsShell";
import { SettingsSystem } from "./settings/SettingsSystem";
import type { SessionUser } from "../api/types";
import type { SettingsSection } from "../routes";

interface SettingsPageProps {
  section: SettingsSection;
  poolId: string | null;
  taskId: string | null;
  storageNew: boolean;
  user: SessionUser;
}

export function SettingsPage({
  section,
  poolId,
  taskId,
  storageNew,
  user,
}: SettingsPageProps) {
  return (
    <SettingsShell active={section}>
      {section === "about" ? <SettingsAbout /> : null}
      {section === "system" ? <SettingsSystem user={user} /> : null}
      {section === "logs" ? <SettingsLogs /> : null}
      {section === "users" ? <UsersPage embedded /> : null}
      {section === "storage" ? (
        storageNew ? (
          <StorageNewPage taskId={taskId} />
        ) : poolId ? (
          <StorageDetailPage poolId={poolId} taskId={taskId} />
        ) : (
          <StoragePage taskId={taskId} embedded />
        )
      ) : null}
    </SettingsShell>
  );
}
