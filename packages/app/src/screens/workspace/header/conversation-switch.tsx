import { createContext, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeftRight from "lucide-react-native/icons/arrow-left-right";
import { withUnistyles } from "react-native-unistyles";
import { HeaderToggleButton } from "@/components/headers/header-toggle-button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useToast } from "@/contexts/toast-api-context";
import { useWorkspaceConversationSurface } from "@/conversation-surface/use-workspace-conversation-surface";
import { queryClient } from "@/data/query-client";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import type { Theme } from "@/styles/theme";
import { useWorkspaceRef, useWorkspaceScreenModel } from "@/workspace/context";
import type { WorkspaceScreenState } from "../use-workspace-screen-state";
import {
  buildTerminalsQueryKey,
  removeTerminalFromPayload,
  type ListTerminalsPayload,
} from "../terminals/state";

const ThemedArrowLeftRight = withUnistyles(ArrowLeftRight);
const foreground = (theme: Theme) => ({ color: theme.colors.foreground });
const muted = (theme: Theme) => ({ color: theme.colors.foregroundExtraMuted });
const EMPTY_TERMINALS: ListTerminalsPayload["terminals"] = [];

export function useConversationSwitch(screen: WorkspaceScreenState) {
  const { t } = useTranslation();
  const toast = useToast();
  const { serverId, workspaceId, key } = useWorkspaceRef();
  const { commands } = useWorkspaceScreenModel();
  const activeTab = screen.focusedPane.activeTab?.descriptor ?? null;
  const workspaceDirectory = useWorkspaceDirectory(serverId, workspaceId) ?? null;
  const queryKey = buildTerminalsQueryKey(serverId, workspaceDirectory, workspaceId);
  // The screen observes this list. Read the linked agent IDs from the same replica.
  const terminals =
    queryClient.getQueryData<ListTerminalsPayload>(queryKey)?.terminals ?? EMPTY_TERMINALS;
  const { chrome, onToggle } = useWorkspaceConversationSurface({
    activeTab,
    serverId,
    tabs: screen.layoutTabs.uiTabs,
    terminals,
    workspaceDirectory,
    client: useHostRuntimeClient(serverId),
    isConnected: useHostRuntimeIsConnected(serverId),
    supportsAgentConversationViewSwitch: useHostFeature(serverId, "agentConversationViewSwitch"),
    supportsLegacyCodexConversationViewSwitch: useHostFeature(
      serverId,
      "codexConversationViewSwitch",
    ),
    isCreatePending: screen.isTerminalCreateActive,
    onOpenConversationTerminal({ agentId, terminalId, replaceTabId }) {
      if (terminalId) {
        commands.tabs.replace(replaceTabId, { kind: "terminal", terminalId });
        return;
      }
      commands.create.terminal({ agentId, destination: { kind: "replace", tabId: replaceTabId } });
    },
    onReleasedTerminal({ tabId, terminalId, closeTab }) {
      queryClient.setQueryData<ListTerminalsPayload>(
        queryKey,
        removeTerminalFromPayload(terminalId),
      );
      if (closeTab && tabId) useWorkspaceLayoutStore.getState().closeTab(key, tabId);
    },
    onRetargetToAgent(agentId) {
      if (activeTab) commands.tabs.replace(activeTab.tabId, { kind: "agent", agentId });
    },
    toast,
    t,
  });
  return useMemo(
    () => (chrome.show ? { disabled: chrome.disabled, label: t(chrome.labelKey), onToggle } : null),
    [chrome, onToggle, t],
  );
}

export const ConversationSwitchContext =
  createContext<ReturnType<typeof useConversationSwitch>>(null);

export function ConversationSwitchButton() {
  const action = useContext(ConversationSwitchContext);
  if (!action) return null;
  return (
    <HeaderToggleButton
      testID="workspace-toggle-agent-conversation-view"
      onPress={action.onToggle}
      tooltipLabel={action.label}
      tooltipKeys={[]}
      tooltipSide="bottom"
      disabled={action.disabled}
      accessibilityRole="button"
      accessibilityLabel={action.label}
    >
      {({ hovered, pressed }) => (
        <ThemedArrowLeftRight size={16} uniProps={hovered || pressed ? foreground : muted} />
      )}
    </HeaderToggleButton>
  );
}

export function useConversationSwitchMenuItem() {
  const action = useContext(ConversationSwitchContext);
  return useMemo(
    () =>
      action ? (
        <DropdownMenuItem
          testID="workspace-toggle-agent-conversation-view"
          disabled={action.disabled}
          onSelect={action.onToggle}
        >
          {action.label}
        </DropdownMenuItem>
      ) : null,
    [action],
  );
}
