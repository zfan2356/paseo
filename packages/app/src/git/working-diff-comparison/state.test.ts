import { describe, expect, it } from "vitest";
import {
  resolveWorkingDiffComparisonFromState,
  selectWorkingDiffComparisonInState,
  type WorkingDiffComparisonState,
  workingDiffComparisonKey,
} from "./state";

const checkout = { serverId: "server-1", workspaceId: "workspace-1", cwd: "/repo" };

function emptyState(): WorkingDiffComparisonState {
  return { overrides: {} };
}

describe("working diff comparison", () => {
  it("scopes selection to the workspace checkout rather than a panel", () => {
    expect(workingDiffComparisonKey(checkout)).toBe(
      "working-diff:server=server-1:workspace=workspace-1",
    );
    expect(workingDiffComparisonKey({ ...checkout, workspaceId: "workspace-2" })).not.toBe(
      workingDiffComparisonKey(checkout),
    );
    expect(workingDiffComparisonKey({ ...checkout, workspaceId: null, cwd: "/repo/" })).toBe(
      "working-diff:server=server-1:cwd=%2Frepo",
    );
    expect(workingDiffComparisonKey({ ...checkout, workspaceId: null, cwd: "f:\\repo" })).toBe(
      workingDiffComparisonKey({ ...checkout, workspaceId: null, cwd: "F:/repo/" }),
    );
    expect(workingDiffComparisonKey({ ...checkout, workspaceId: null, cwd: "c:\\" })).toBe(
      "working-diff:server=server-1:cwd=C%3A%2F",
    );
  });

  it.each([true, false])("defaults to All changes when checkout dirtiness is %s", (isDirty) => {
    const status = { ...checkout, isDirty };
    expect(resolveWorkingDiffComparisonFromState(emptyState(), status)).toBe("all");
  });

  it.each(["all", "base", "uncommitted"] as const)(
    "keeps the selected %s comparison",
    (comparison) => {
      const selected = selectWorkingDiffComparisonInState(emptyState(), {
        ...checkout,
        comparison,
      });
      expect(resolveWorkingDiffComparisonFromState(selected, checkout)).toBe(comparison);
      expect(
        resolveWorkingDiffComparisonFromState(selected, { ...checkout, workspaceId: "other" }),
      ).toBe("all");
    },
  );
});

it("isolates explicit directory comparison choices across sessions and paths", () => {
  const key = workingDiffComparisonKey({ ...checkout, sessionAgentId: "one" });
  expect(key).not.toBe(workingDiffComparisonKey({ ...checkout, sessionAgentId: "two" }));
  expect(key).not.toBe(
    workingDiffComparisonKey({ ...checkout, sessionAgentId: "one", cwd: "/other" }),
  );
});

it("starts standalone directories with uncommitted changes and keeps comparisons separate", () => {
  const selected = { ...checkout, directory: "/worktree-one" };
  const updated = selectWorkingDiffComparisonInState(emptyState(), {
    ...selected,
    comparison: "base",
  });
  expect(resolveWorkingDiffComparisonFromState(updated, selected)).toBe("base");
  expect(
    resolveWorkingDiffComparisonFromState(updated, { ...selected, directory: "/worktree-two" }),
  ).toBe("uncommitted");
  expect(resolveWorkingDiffComparisonFromState(updated, checkout)).toBe("all");
});
