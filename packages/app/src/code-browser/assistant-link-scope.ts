import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import {
  collectAllTabs,
  findPaneById,
  selectExplorerSidebarPaneId,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";

export function useCodeDirectoryForAssistantLinks(input: {
  serverId: string;
  workspaceId?: string;
  cwd: string;
}): string | undefined {
  const { serverId, workspaceId, cwd } = input;
  const root = useWorkspaceDirectory(serverId, workspaceId ?? null);
  const key = workspaceId ? buildWorkspaceTabPersistenceKey({ serverId, workspaceId }) : null;
  return useWorkspaceLayoutStore((state) => {
    if (!key || root !== cwd) return undefined;
    const layout = state.layoutByWorkspace[key];
    if (!layout) return undefined;
    const pane = findPaneById(layout.root, selectExplorerSidebarPaneId(state, key));
    if (!pane?.focusedTabId) return undefined;
    const target = collectAllTabs(layout.root).find(
      (tab) => tab.tabId === pane.focusedTabId,
    )?.target;
    if ((target?.kind === "files" || target?.kind === "changes_tree") && !target.sessionAgentId) {
      return target.directory;
    }
    return undefined;
  });
}
