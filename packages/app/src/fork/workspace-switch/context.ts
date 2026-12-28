import { createContext } from "react";
import type { WorkspaceRef } from "@/workspace/ref";

export type ReadyChats = Map<WorkspaceRef, () => boolean>;
export const ReadyChatsContext = createContext<ReadyChats | null>(null);
export const VisibleChatContext = createContext<WorkspaceRef | null>(null);

export interface SwitchInput {
  route: WorkspaceRef | null;
  presented: WorkspaceRef | null;
  ready: ReadyChats;
  follow: (workspace: WorkspaceRef) => void;
}
