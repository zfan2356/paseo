import { expect, test } from "vitest";
import { snapshotSchema } from "../shared/magpie.js";
import { composerGroup, composerSpeed } from "./composer.js";

const snapshot = snapshotSchema.parse({
  available: true,
  checkedAt: "2026-10-29",
  providers: [],
  quotas: [],
  signIn: null,
  groups: [
    {
      id: "gpt-6-astra",
      name: "GPT-6 Astra",
      routing: "order",
      affinity: "session",
      ready: true,
      members: [],
      source: "auto",
      controllable: true,
      ultraAvailable: true,
      ultraEnabled: false,
    },
  ],
});

test("composer controls match the exact host snapshot, provider and model", () => {
  expect(composerGroup(snapshot, { provider: "codex", model: "codex/gpt-6-astra" })?.id).toBe(
    "gpt-6-astra",
  );
  expect(composerGroup(snapshot, { provider: "claude", model: "gpt-6-astra" })).toBeNull();
  expect(composerGroup(snapshot, { provider: "codex", model: "gpt-6.1-sol" })).toBeNull();
  expect(
    composerGroup({ ...snapshot, available: false }, { provider: "codex", model: "gpt-6-astra" }),
  ).toBeNull();
});

const sol = {
  ...snapshot.groups[0]!,
  id: "auto-gpt-6-1-sol",
  ref: "auto/gpt-6.1-sol",
  members: [
    { id: "codex/gpt-6.1-sol", ready: true },
    { id: "ichat/gpt-6.1-sol", ready: true },
  ],
};
const unified = { ...sol, id: "codex-unified", ref: "group/codex-unified" };
const routes = snapshotSchema.parse({
  ...snapshot,
  groups: [unified, { ...sol, id: "gpt-6.1-sol", ref: "group/gpt-6.1-sol" }, sol],
});

test("explicit routes select the exact group even when several groups share members", () => {
  const match = (model: string) => composerGroup(routes, { provider: "codex", model })?.id;
  expect(match("gpt-6.1-sol")).toBe("gpt-6.1-sol");
  expect(match("auto/gpt-6.1-sol")).toBe(sol.id);
  expect(match("group/auto-gpt-6-1-sol")).toBe(sol.id);
  expect(match("group/codex-unified")).toBe(unified.id);
});

test("explicit routes hide controls for missing, unavailable or incompatible groups", () => {
  for (const model of ["auto/gpt-6.1-sol", "group/codex-unified"]) {
    const agent = { provider: "codex", model };
    expect(composerGroup(routes, { provider: "claude", model })).toBeNull();
    expect(composerGroup({ ...routes, available: false }, agent)).toBeNull();
    expect(
      composerGroup(
        { ...routes, groups: routes.groups.map((group) => ({ ...group, controllable: false })) },
        agent,
      ),
    ).toBeNull();
  }
  expect(composerGroup(routes, { provider: "codex", model: "auto/gpt-6.3-astra" })).toBeNull();
  expect(composerGroup(routes, { provider: "codex", model: "group/Codex-Unified" })).toBeNull();
  const legacy = { ...snapshot, groups: [{ ...sol, ref: undefined }] };
  expect(composerGroup(legacy, { provider: "codex", model: sol.ref })).toBeNull();
  expect(composerGroup(legacy, { provider: "codex", model: `group/${sol.id}` })?.id).toBe(sol.id);
});

test("native speed tiers and legacy Fast preferences remain visible", () => {
  const group = snapshot.groups[0]!;
  expect(composerSpeed({ featureValues: {} }, group)).toBe("默认速度");
  expect(composerSpeed({ featureValues: { fast_mode: true } }, group)).toBe("Fast");
  expect(composerSpeed({ featureValues: { service_tier: "priority" } }, group)).toBe("Fast");
  expect(composerSpeed({ featureValues: {} }, { ...group, ultraEnabled: true })).toBe("Ultra fast");
  expect(
    composerSpeed({ featureValues: {} }, { ...group, source: "ichat", ultraEnabled: true }),
  ).toBe("默认速度");
});
