import { useMemo } from "react";
import type { CheckoutStatusResponse } from "@getpaseo/protocol/messages";
import { useHostQueries } from "@/data/host-query";
import { checkoutStatusQueryKey } from "@/git/query-keys";
import { fetchCheckoutStatus } from "@/git/checkout-status-cache";
import {
  groupSidebarWorktrees,
  sidebarCheckoutIdentityKey,
} from "@/components/sidebar/workspaces/model";
import type { SidebarProjectEntry } from "./use-sidebar-workspaces-list";

export function useSidebarWorktreeGroups(projects: SidebarProjectEntry[], enabled: boolean) {
  const targets = useMemo(
    () => projects.flatMap((project) => (project.projectKind === "git" ? project.hosts : [])),
    [projects],
  );
  const results = useHostQueries<CheckoutStatusResponse["payload"]>(
    targets.map((host) => ({
      dataShape: "value",
      queryKey: checkoutStatusQueryKey(host.serverId, host.iconWorkingDir),
      serverId: host.serverId,
      read: (client) =>
        fetchCheckoutStatus({ client, serverId: host.serverId, cwd: host.iconWorkingDir }),
      enabled,
      staleTimeMs: 15000,
      retry: false,
    })),
  );
  return groupSidebarWorktrees(
    projects,
    new Map(
      targets.flatMap((host, index) => {
        const result = results[index];
        return result.data && !result.isError
          ? [[sidebarCheckoutIdentityKey(host.serverId, host.iconWorkingDir), result.data]]
          : [];
      }),
    ),
  );
}
