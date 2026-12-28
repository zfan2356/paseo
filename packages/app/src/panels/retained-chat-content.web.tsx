import type { WorkspaceRef } from "@/workspace/ref";
import { ReadyChatsContext } from "@/fork/workspace-switch/context";
import { retainIdleChat } from "@/fork/workspace-switch/index.web";
import { useIsCompactFormFactor } from "@/constants/layout";
import React, { useEffect, useState, type ReactNode } from "react";
import { Freeze } from "react-freeze";
import { useRetainedPanelActive } from "@/components/retained-panel";

/**
 * Web only: suspends a hidden chat so its subscribers stop rendering while the
 * model keeps streaming. DOM nodes have no Fabric ownership to lose, so
 * suspension is safe here; native keeps the subtree live (see the base file).
 */
export function RetainedChatContent({
  children,
  workspace,
  agentId,
}: {
  children: ReactNode;
  workspace?: WorkspaceRef;
  agentId?: string;
}) {
  const ready = React.use(ReadyChatsContext);
  const compact = useIsCompactFormFactor();
  const active = useRetainedPanelActive();
  const [frozen, setFrozen] = useState(!active);
  // First let visibility-gated queries and animations receive active=false.
  // Streaming and background tabs freeze. A settled workspace can keep its last layout.
  useEffect(() => {
    if (active) {
      setFrozen(false);
      return;
    }
    if (!compact && !frozen && ready && workspace && agentId) {
      const release = retainIdleChat(ready, workspace, agentId, () => setFrozen(true));
      if (release) return release;
    }
    setFrozen(true);
  }, [active, frozen, ready, workspace, agentId, compact]);
  return <Freeze freeze={!active && frozen}>{children}</Freeze>;
}
