import { describe, expect, it, vi } from "vitest";
import { sessionProjects, stageProject, takeShellOSProject } from "./projects";

function agent(id: string, path: string, parent?: string) {
  const labels: Record<string, string> = { [`shellos.project.${id}:${path}`]: `mmq · ${id}` };
  if (parent) labels["paseo.parent-agent-id"] = parent;
  return { id, labels, serverId: "cvm", workspaceId: "wxg", archivedAt: null as Date | null };
}

describe("ShellOS session projects", () => {
  it("includes only this conversation tree, deduplicating by checkout, not by repository", () => {
    const parent = agent("main", "/wxg/mmq");
    const child = agent("child", "/wxg/训练 1", "main");
    const other = agent("other", "/wxg/not-mine");
    const remote = agent("remote", "/wxg/remote", "main");
    remote.labels["paseo.parent-server-id"] = "mac";
    const archived = agent("archived", "/wxg/old", "main");
    archived.archivedAt = new Date();
    const agents = new Map(
      [parent, child, other, remote, archived, agent("leaf", "/wxg/mmq", "child")].map((a) => [
        a.id,
        a,
      ]),
    );
    const expected = [
      { path: "/wxg/mmq", title: "mmq · main" },
      { path: "/wxg/训练 1", title: "mmq · child" },
    ];
    expect(sessionProjects(agents, "main", "wxg")).toEqual(expected);
    expect(sessionProjects(agents, "child", "wxg")).toEqual(expected);
    expect(sessionProjects(agents, "main", "other")).toEqual([]);
    expect(sessionProjects(agents, "missing", "wxg")).toEqual([]);
  });

  it("ignores unmarked, inherited and malformed paths and rejects a cyclic parent chain", () => {
    const a = agent("a", "relative");
    a.labels["shellos.project.a:/retired"] = "";
    a.labels["shellos.project.a:/bad/../root"] = "wrong";
    a.labels["shellos.project.b:/copied"] = "fork";
    const agents = new Map([[a.id, a]]);
    expect(sessionProjects(agents, "a", "wxg")).toEqual([]);
    a.labels["paseo.parent-agent-id"] = "b";
    agents.set("b", agent("b", "/cycle", "a"));
    expect(sessionProjects(agents, "a", "wxg")).toEqual([]);
  });

  it("only hands a click to the selected host once, without carrying a path in the route", () => {
    const request = stageProject("cvm", "/work/训练 1");
    expect(request).not.toContain("work");
    expect(takeShellOSProject("mac", request)).toBeNull();
    expect(takeShellOSProject("cvm", "/untrusted")).toBeNull();
    expect(takeShellOSProject("cvm", request)).toBe("/work/训练 1");
    expect(takeShellOSProject("cvm", request)).toBeNull();
  });

  it("expires abandoned clicks and supersedes them on a new selection", () => {
    vi.useFakeTimers();
    try {
      const old = stageProject("cvm", "/old");
      const next = stageProject("cvm", "/new");
      expect(takeShellOSProject("cvm", old)).toBeNull();
      vi.advanceTimersByTime(61_000);
      expect(takeShellOSProject("cvm", next)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
