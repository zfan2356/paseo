import { publishChromeClearance, workspaceChromeSlot } from "@/fork/materials/floating-layout";
import { View } from "react-native";
import type { ReactNode } from "react";
import { useCenterChromeLayout } from "@/shell-layout/provider";
import type { ShellHeaderVariant } from "@/shell-layout/types";
import { WorkspaceTabMeasurementScope } from "./workspace-desktop-tabs-row";
import type { WorkspaceTabDescriptor } from "./workspace-tabs-types";

/**
 * Shows `children` (full header and tab rail) or `compactHeader` directly from `ShellLayout`
 * on Frame 1. The layout event only publishes the floating header clearance.
 * Without a compact header it always shows `children`, keeping the same tree so they never remount.
 */
export function AdaptiveWorkspaceChrome({
  compactHeader,
  materialTab,
  headerVariant,
  children,
}: {
  compactHeader: ReactNode | null;
  materialTab?: { kind: string } | null;
  headerVariant?: ShellHeaderVariant;
  children: ReactNode;
}) {
  const centerChrome = useCenterChromeLayout();
  const resolvedVariant = headerVariant ?? centerChrome.headerVariant;
  return (
    <WorkspaceTabMeasurementScope>
      <View onLayout={publishChromeClearance} dataSet={workspaceChromeSlot(materialTab)}>
        {compactHeader === null || resolvedVariant === "full" ? children : compactHeader}
      </View>
    </WorkspaceTabMeasurementScope>
  );
}

/** One pane's tabs, as its compact tab switcher and pane menu need them. */
export interface WorkspaceCompactHeaderTabs {
  tabs: WorkspaceTabDescriptor[];
  activeTabKey: string;
  actions: WorkspaceCompactHeaderActions;
}

export interface WorkspaceCompactHeaderActions {
  pane?: {
    id: string;
    splitRight?: () => void;
    splitDown?: () => void;
    toggleMaximized?: () => void;
    maximized: boolean;
  };
  closeAbove: (key: string) => Promise<void> | void;
  closeBelow: (key: string) => Promise<void> | void;
  closeOthers: (key: string) => Promise<void> | void;
}
