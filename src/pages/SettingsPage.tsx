import { StorageDetailPage } from "./StorageDetailPage";
import { StorageNewPage } from "./StorageNewPage";
import { StoragePage } from "./StoragePage";
import { UsersPage } from "./UsersPage";
import { SettingsAbout } from "./settings/SettingsAbout";
import { SettingsLogs } from "./settings/SettingsLogs";
import { SettingsShell } from "./settings/SettingsShell";
import type { SettingsSection } from "../routes";

interface SettingsPageProps {
  section: SettingsSection;
  poolId: string | null;
  taskId: string | null;
  storageNew: boolean;
}

export function SettingsPage({
  section,
  poolId,
  taskId,
  storageNew,
}: SettingsPageProps) {
  return (
    <SettingsShell active={section}>
      {section === "about" ? <SettingsAbout /> : null}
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
