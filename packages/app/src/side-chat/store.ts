import { create } from "zustand";

import { sideChatKey, type SideChatPanelState } from "./model";

interface SideChatState {
  panels: Record<string, SideChatPanelState | undefined>;
  setPanel: (key: string, panel: SideChatPanelState) => void;
  removePanel: (key: string) => void;
}

export function selectSideChatPanel(
  state: Pick<SideChatState, "panels">,
  key: string,
): SideChatPanelState | null {
  return state.panels[key] ?? null;
}

/** A side conversation must reattach before its private queue can subscribe again. */
export function useConversationAttached(
  serverId: string,
  agentId: string,
  sideChatParentId: string | null,
) {
  const key = sideChatParentId ? sideChatKey(serverId, sideChatParentId) : null;
  return useSideChatStore((state) => {
    if (key === null) return true;
    const panel = selectSideChatPanel(state, key);
    return panel?.status === "ready" && panel.sideAgentId === agentId && !panel.reconnect;
  });
}

export const useSideChatStore = create<SideChatState>()((set) => ({
  panels: {},
  setPanel: (key, panel) =>
    set((state) => ({
      panels: { ...state.panels, [key]: panel },
    })),
  removePanel: (key) =>
    set((state) => {
      if (!(key in state.panels)) return state;
      const panels = { ...state.panels };
      delete panels[key];
      return { panels };
    }),
}));
