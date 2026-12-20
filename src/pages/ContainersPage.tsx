import type { SessionUser } from "../api/types";
import { ContainersShell } from "./containers/ContainersShell";
import { ComposeTab } from "./containers/ComposeTab";
import { ContainersTab } from "./containers/ContainersTab";
import { ImagesTab } from "./containers/ImagesTab";
import { NetworksTab } from "./containers/NetworksTab";
import { OverviewTab } from "./containers/OverviewTab";
import { RegistryTab } from "./containers/RegistryTab";
import type { ContainerTab } from "../routes";

interface ContainersPageProps {
  user: SessionUser;
  tab: ContainerTab;
}

export function ContainersPage({ user, tab }: ContainersPageProps) {
  return (
    <ContainersShell active={tab}>
      {tab === "overview" ? <OverviewTab user={user} /> : null}
      {tab === "containers" ? <ContainersTab user={user} /> : null}
      {tab === "compose" ? <ComposeTab user={user} /> : null}
      {tab === "images" ? <ImagesTab user={user} /> : null}
      {tab === "registry" ? <RegistryTab /> : null}
      {tab === "networks" ? <NetworksTab user={user} /> : null}
    </ContainersShell>
  );
}
