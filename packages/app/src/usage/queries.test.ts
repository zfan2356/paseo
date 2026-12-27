import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { daemonConfigQueryKey } from "@/data/daemon-config";
import type { UsageReportEntry } from "./types";

const state = vi.hoisted(() => ({
  listUsageReports: vi.fn(),
  features: { usageSources: true } as Record<string, unknown>,
}));

vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => ({
    getClient: () => ({
      listUsageReports: state.listUsageReports,
      getLastServerInfoMessage: () => ({ features: state.features }),
    }),
  }),
  useHostRuntimeClient: vi.fn(),
  useHostRuntimeConnectionStatuses: vi.fn(),
  useHostRuntimeIsConnected: vi.fn(),
  useHosts: vi.fn(),
}));

import { listReports, refreshUsageSource, usageReportsQueryKey } from "./queries";

const antigravityEntry: UsageReportEntry = {
  id: "antigravity:profile",
  sourceId: "antigravity",
  sourceLabel: "Antigravity",
  account: {},
  fetchedAt: "2026-11-24T10:00:00Z",
  refresh: "manual",
  report: {
    status: "available",
    windows: [{ id: "wk", label: "Weekly", remainingPct: 80 }],
  },
};

const unfetchedQuota: UsageReportEntry = {
  ...antigravityEntry,
  report: { status: "not_fetched" },
};

describe("refreshUsageSource", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    state.listUsageReports.mockReset();
    state.features = { usageSources: true };
    queryClient = new QueryClient();
  });

  it("refreshes only cached report IDs for the requested source when already present", async () => {
    const key = usageReportsQueryKey("host");
    queryClient.setQueryData(key, [antigravityEntry], { updatedAt: 123 });
    const refreshed: UsageReportEntry = {
      ...antigravityEntry,
      fetchedAt: "2026-11-24T10:05:00Z",
    };
    state.listUsageReports.mockResolvedValue({ reports: [refreshed] });
    await refreshUsageSource(queryClient, "host", "antigravity");
    expect(state.listUsageReports).toHaveBeenCalledWith({
      reportIds: ["antigravity:profile"],
      forceRefresh: true,
    });
    expect(queryClient.getQueryData(key)).toEqual([refreshed]);
    expect(queryClient.getQueryState(key)?.dataUpdatedAt).toBe(123);
  });

  it("keeps a forced refresh of the manual source when a poll publishes", async () => {
    const other: UsageReportEntry = {
      ...antigravityEntry,
      id: "codex:profile",
      sourceId: "codex",
      refresh: "automatic",
    };
    const refreshed = { ...antigravityEntry, fetchedAt: "2026-11-24T10:05:00Z" };
    state.listUsageReports
      .mockImplementationOnce(async (_opts, onReport) => {
        onReport(unfetchedQuota);
        onReport(other);
        return { reports: [unfetchedQuota, other] };
      })
      .mockResolvedValueOnce({ reports: [refreshed] });
    const key = usageReportsQueryKey("host");
    const poll = queryClient.fetchQuery({
      queryKey: key,
      queryFn: () => listReports(getHostRuntimeStore().getClient("host")!, queryClient, "host"),
    });

    await refreshUsageSource(queryClient, "host", "antigravity");
    await poll;
    expect(state.listUsageReports).toHaveBeenCalledTimes(2);
    expect(state.listUsageReports).toHaveBeenNthCalledWith(
      1,
      { agentId: undefined, forceRefresh: false },
      expect.any(Function),
    );
    expect(state.listUsageReports).toHaveBeenNthCalledWith(2, {
      reportIds: [antigravityEntry.id],
      forceRefresh: true,
    });
    expect(queryClient.getQueryData(key)).toEqual([refreshed, other]);
  });

  it("throws when a newly discovered report for the source is unavailable", async () => {
    const unavailable: UsageReportEntry = {
      ...antigravityEntry,
      fetchedAt: "2026-11-24T10:05:00Z",
      report: { status: "unavailable", problem: { kind: "no_quota", detail: "Sign in" } },
    };
    state.listUsageReports
      .mockResolvedValueOnce({ reports: [unfetchedQuota] })
      .mockResolvedValueOnce({ reports: [unavailable] });
    await expect(refreshUsageSource(queryClient, "host", "antigravity")).rejects.toThrow(
      "Antigravity 额度刷新失败",
    );
    expect(queryClient.getQueryData(usageReportsQueryKey("host"))).toEqual([unavailable]);
  });

  it("skips discovery when usage reports are disabled or unsupported", async () => {
    queryClient.setQueryData(daemonConfigQueryKey("host"), { usage: { enabled: false } });
    await refreshUsageSource(queryClient, "host", "antigravity");
    expect(state.listUsageReports).not.toHaveBeenCalled();

    queryClient.removeQueries({ queryKey: daemonConfigQueryKey("host") });
    state.features = {};
    await refreshUsageSource(queryClient, "host", "antigravity");
    expect(state.listUsageReports).not.toHaveBeenCalled();
  });
});
