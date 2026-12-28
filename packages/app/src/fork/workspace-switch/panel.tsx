import type { WorkspaceRef } from "@/workspace/ref";
import type { ReactNode } from "react";
import { RetainedPanel } from "@/components/retained-panel";

export interface WorkspaceSlotProps {
  workspace: WorkspaceRef;
  active: boolean;
  visible: boolean;
  testID: string;
  children: ReactNode;
}

export function WorkspaceSlot({ active, testID, children }: WorkspaceSlotProps) {
  return (
    <RetainedPanel active={active} testID={testID}>
      {children}
    </RetainedPanel>
  );
}
