import { useRouteLocationStore } from "@/navigation/route-location";
import { afterPaintScheduler } from "@/utils/after-paint-scheduler";
import { useEffect, useId, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useSessionStore } from "@/stores/session-store";
import {
  collectAllPanes,
  selectExplorerSidebarPaneId,
  selectPaneFocusSuspended,
  selectPaneTabs,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import type { WorkspaceRef } from "@/workspace/ref";
import type { ReadyChats, SwitchInput } from "./context";

// A sheet, split or pending target can change which agent will be shown during the switch.
export function singleChat({ key, workspaceId, serverId }: WorkspaceRef) {
  const state = useWorkspaceLayoutStore.getState();
  const layout = state.layoutByWorkspace[key];
  if (!layout || state.pendingOpenByWorkspace[key] || selectPaneFocusSuspended(state, key)) {
    return null;
  }
  const panes = collectAllPanes(layout.root);
  const pane = panes[0];
  if (
    panes.length !== 1 ||
    !pane ||
    layout.focusedPaneId !== pane.id ||
    pane.id === selectExplorerSidebarPaneId(state, key)
  ) {
    return null;
  }
  const target = selectPaneTabs(state, key, pane.id).find(
    (tab) => tab.tabId === pane.focusedTabId,
  )?.target;
  if (target?.kind !== "agent") return null;
  const session = useSessionStore.getState().sessions[serverId];
  const agent = session?.agents.get(target.agentId);
  if (
    !session?.workspaces.has(workspaceId) ||
    !agent ||
    agent.archivedAt ||
    agent.workspaceId !== workspaceId
  ) {
    return null;
  }
  return { session, agent };
}

// Keep the last layout of a settled conversation only while its timeline is unchanged.
// The first background change hands it back to Suspense until the next activation.
export function retainIdleChat(
  ready: ReadyChats,
  workspace: WorkspaceRef,
  agentId: string,
  freeze: () => void,
) {
  const chat = singleChat(workspace);
  if (
    !chat ||
    chat.agent.id !== agentId ||
    chat.agent.status !== "idle" ||
    !chat.session.agentAuthoritativeHistoryApplied.get(agentId)
  )
    return;
  const tail = chat.session.agentStreamTail.get(agentId);
  const owner = chat.session.viewedTimelineSync;
  if (!tail?.length || !owner) return;
  const unchanged = () => {
    const session = useSessionStore.getState().sessions[workspace.serverId];
    return (
      session?.viewedTimelineSync === owner &&
      session.agentStreamTail.get(agentId) === tail &&
      session.agents.get(agentId)?.status === "idle"
    );
  };
  const { innerWidth, innerHeight } = window;
  const available = () =>
    window.innerWidth === innerWidth &&
    window.innerHeight === innerHeight &&
    unchanged() &&
    singleChat(workspace)?.agent.id === agentId &&
    owner.getAgentTimelineStatus(agentId) === "ready";
  ready.set(workspace, available);
  const dispose = () => {
    unsubscribe();
    if (ready.get(workspace) === available) ready.delete(workspace);
  };
  const unsubscribe = useSessionStore.subscribe(() => {
    if (unchanged()) return;
    dispose();
    freeze();
  });
  return dispose;
}

function useOpeningChat(destination: WorkspaceRef | null, follow: SwitchInput["follow"]) {
  const routes = useRouteLocationStore();
  const source = useId();
  const chat = destination ? singleChat(destination) : null;
  const agentId =
    chat && !chat.session.agentAuthoritativeHistoryApplied.get(chat.agent.id)
      ? chat.agent.id
      : null;
  const owner = chat?.session.viewedTimelineSync;
  const opening = agentId && owner ? destination : null;

  useEffect(() => {
    if (!opening || !agentId || !owner) return;
    // The live route can be vetoed. Only a committed navigation may start the daemon observation.
    let attached = false;
    const observe = () => {
      const committed = routes.getCommittedActiveWorkspace();
      if (
        attached ||
        committed?.workspaceId !== opening.workspaceId ||
        committed.serverId !== opening.serverId ||
        routes.getSnapshot().activeWorkspaceRef !== opening ||
        singleChat(opening)?.agent.id !== agentId ||
        useSessionStore.getState().sessions[opening.serverId]?.viewedTimelineSync !== owner
      ) {
        return;
      }
      attached = true;
      owner.replaceVisibleAgentIds(source, [agentId]);
    };
    const unsubscribe = routes.subscribeCommitted(observe);
    observe();
    // Give IndexedDB a frame to supply history before mounting the screen. A slow host never
    // holds up mounting. WorkspaceSync takes over the same observation after the commit.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => follow(opening));
    });
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      if (attached) owner.replaceVisibleAgentIds(source, []);
    };
  }, [opening, owner, agentId, source, routes, follow]);
  return opening;
}

export function useDesktopChatSwitch({ route, presented, ready, follow }: SwitchInput) {
  const compact = useIsCompactFormFactor();
  const destination =
    !compact &&
    route &&
    presented &&
    route !== presented &&
    route.serverId === presented.serverId &&
    typeof document !== "undefined" &&
    !document.hidden
      ? route
      : null;
  const visible =
    destination && ready.get(destination)?.() && presented && singleChat(presented)
      ? destination
      : null;
  const opening = useOpeningChat(visible ? null : destination, follow);

  useLayoutEffect(() => {
    if (!visible) return;
    // The next input belongs to the newly visible screen, including its shortcuts.
    const activate = () => flushSync(() => follow(visible));
    const cancel = afterPaintScheduler.schedule(() => follow(visible));
    window.addEventListener("keydown", activate, true);
    window.addEventListener("pointerdown", activate, true);
    return () => {
      cancel();
      window.removeEventListener("keydown", activate, true);
      window.removeEventListener("pointerdown", activate, true);
    };
  }, [visible, follow]);

  return { visible, managed: Boolean(visible || opening) };
}
