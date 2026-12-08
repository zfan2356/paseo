import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { showExplorerSidebar } from "@/workspace-tabs/explorer-sidebar";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";

export function openCodeDirectory(input: {
  serverId: string;
  workspaceId: string;
  directory: string;
  isCompact: boolean;
  navigate?: boolean;
}): void {
  const { serverId, workspaceId, directory, isCompact } = input;
  const workspaceKey = buildWorkspaceTabPersistenceKey(input);
  if (!workspaceKey) return;
  if (input.navigate) navigateToWorkspace({ serverId, workspaceId });
  const paneId = showExplorerSidebar({ workspaceKey, isCompact });
  if (!paneId) return;

  const store = useWorkspaceLayoutStore.getState();
  for (const kind of ["changes_tree", "files"] as const) {
    store.openTab({
      workspaceKey,
      target: { kind, directory },
      intent: "reveal",
      placement: { mode: "pane", paneId },
    });
  }
}
