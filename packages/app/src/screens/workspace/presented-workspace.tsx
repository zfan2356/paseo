import { useDesktopChatSwitch } from "@/fork/workspace-switch";
import {
  ReadyChatsContext,
  VisibleChatContext,
  type ReadyChats,
} from "@/fork/workspace-switch/context";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import {
  unstable_cancelCallback as cancelTask,
  unstable_UserBlockingPriority as UserBlockingPriority,
  unstable_scheduleCallback as scheduleTask,
} from "scheduler";
import { useActiveWorkspaceRef } from "@/navigation/route-location";
import type { WorkspaceRef } from "@/workspace/ref";

const PresentedWorkspaceContext = createContext<WorkspaceRef | null>(null);

/**
 * The route's workspace, except that a change from one workspace to another arrives in a task and
 * a render of its own, at default priority.
 *
 * The route changes as an urgent update, in the task of the press that caused it. React runs an
 * urgent commit's effects, and every render those effects ask for, before that task ends, and
 * React Native hands a commit to the UI thread only when its task ends. React also renders a
 * default-priority update together with any urgent one that is pending. So the switch waits for a
 * task of its own, after the route change has settled: the destination's commit is then the end of
 * its task, the views go to the UI thread at once, and the outgoing screen's cleanup, the
 * destination's effects and what they re-render run while the frame is being drawn instead of
 * ahead of it.
 *
 * This has to be React state. A store read through `useSyncExternalStore` always renders
 * urgently, which would put those effects back in front of the frame.
 *
 * `UserBlockingPriority` runs the task ahead of `NormalPriority` background observers (shortcuts,
 * callouts, plugin actions). The update inside it still gets React's default lane.
 *
 * Leaving or returning to a workspace is not delayed, so neither commits a stale or empty deck.
 */
function useScheduledWorkspace(routeWorkspace: WorkspaceRef | null, ready: ReadyChats) {
  const [followed, setFollowed] = useState(routeWorkspace);
  const immediate =
    routeWorkspace === null || followed === null || routeWorkspace.key === followed.key;
  if (immediate && followed !== routeWorkspace) {
    setFollowed(routeWorkspace);
  }

  const presented = immediate ? routeWorkspace : followed;
  const { visible, managed } = useDesktopChatSwitch({
    route: routeWorkspace,
    presented,
    ready,
    follow: setFollowed,
  });
  useEffect(() => {
    if (immediate || managed) {
      return;
    }
    const task = scheduleTask(UserBlockingPriority, () => {
      setFollowed(routeWorkspace);
    });
    return () => cancelTask(task);
  }, [immediate, routeWorkspace, managed]);

  return { presented, visible };
}

/**
 * The deck and Explorer follow the same workspace. On desktop an unchanged single chat can
 * paint with the sidebar selection while its observers resume in the next task.
 */
export function PresentedWorkspaceProvider({ children }: { children: ReactNode }) {
  const [ready] = useState<ReadyChats>(() => new Map());
  const { presented, visible } = useScheduledWorkspace(useActiveWorkspaceRef(), ready);
  return (
    <ReadyChatsContext value={ready}>
      <VisibleChatContext value={visible}>
        <PresentedWorkspaceContext value={presented}>{children}</PresentedWorkspaceContext>
      </VisibleChatContext>
    </ReadyChatsContext>
  );
}

/** The workspace on screen. While not `enabled` the caller does not render on a switch. */
export function usePresentedWorkspace({ enabled }: { enabled: boolean }): WorkspaceRef | null {
  return enabled ? use(PresentedWorkspaceContext) : null;
}

/**
 * The workspace a route's deck shows. The route's own focus decides whether it shows one at all,
 * and it can gain focus one commit before the route location says so.
 */
export function useDeckWorkspace(routeWorkspace: WorkspaceRef | null): WorkspaceRef | null {
  const presented = use(PresentedWorkspaceContext);
  return routeWorkspace === null ? null : (presented ?? routeWorkspace);
}
