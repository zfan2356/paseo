import { normalizeWorkspacePath } from "@/utils/workspace-identity";

export type WorkingDiffComparison = "uncommitted" | "base" | "all";

export interface WorkingDiffComparisonOverride {
  comparison: WorkingDiffComparison;
}

export interface WorkingDiffComparisonState {
  overrides: Record<string, WorkingDiffComparisonOverride>;
}

export interface WorkingDiffCheckoutIdentity {
  sessionAgentId?: string;
  directory?: string;
  serverId: string;
  workspaceId?: string | null;
  cwd: string;
}

function normalizeCwd(cwd: string): string {
  return normalizeWorkspacePath(cwd) ?? cwd.trim();
}

export function workingDiffComparisonKey(input: WorkingDiffCheckoutIdentity): string {
  if (input.sessionAgentId)
    return `working-diff:session=${JSON.stringify([input.serverId, input.sessionAgentId, input.directory ?? input.cwd])}`;
  if (input.directory)
    return `working-diff:directory=${JSON.stringify([input.serverId, input.workspaceId, input.directory])}`;
  const workspaceId = input.workspaceId?.trim();
  const checkout = workspaceId
    ? `workspace=${encodeURIComponent(workspaceId)}`
    : `cwd=${encodeURIComponent(normalizeCwd(input.cwd))}`;
  return `working-diff:server=${encodeURIComponent(input.serverId.trim())}:${checkout}`;
}

export function selectWorkingDiffComparisonInState(
  state: WorkingDiffComparisonState,
  input: WorkingDiffCheckoutIdentity & {
    comparison: WorkingDiffComparison;
  },
): WorkingDiffComparisonState {
  return {
    overrides: {
      ...state.overrides,
      [workingDiffComparisonKey(input)]: {
        comparison: input.comparison,
      },
    },
  };
}

export function resolveWorkingDiffComparisonFromState(
  state: WorkingDiffComparisonState,
  input: WorkingDiffCheckoutIdentity,
): WorkingDiffComparison {
  const defaultComparison = input.directory && !input.sessionAgentId ? "uncommitted" : "all";
  return state.overrides[workingDiffComparisonKey(input)]?.comparison ?? defaultComparison;
}
