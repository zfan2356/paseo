import { expect, it } from "vitest";
import {
  added,
  empty,
  leaves,
  neighbor,
  reconcile,
  select,
  mergeCreation,
  positions,
  type Pane,
} from "./layout.js";
const all = ["a", "b", "c", "d"].map((id) => ({ id, cwd: "/tmp", name: id }));
it("restores tabs and nested splits by terminal id without duplicating panes", () => {
  let layout = reconcile(empty, all.slice(0, 1));
  layout = added(layout, all.slice(0, 2), "b", "row", "a");
  layout = added(layout, all.slice(0, 3), "c", "column", "b");
  expect(layout.active).toBe("c");
  const tree = layout.tabs[0]!.pane;
  expect(neighbor(tree, "c", "row", -1)).toBe("a");
  expect(neighbor(tree, "c", "column", -1)).toBe("b");
  expect(neighbor(tree, "b", "column", 1)).toBe("c");
  expect(neighbor(tree, "c", "row", 1)).toBeNull();
  layout = added(layout, all, "d");
  expect(layout.tabs).toHaveLength(2);
  expect(layout.active).toBe("d");
  layout = select(layout, "b");
  expect(reconcile(layout, all.toReversed())).toEqual(layout);
  const remaining = reconcile(
    layout,
    all.filter((t) => t.id !== "b"),
  );
  expect(leaves(remaining.tabs[0]!.pane)).toEqual(["a", "c"]);
  expect(remaining.active).toBe("a");
  expect(reconcile(remaining, [])).toEqual(empty);
});
it("opens a tab when a split finishes after its original terminal exited", () => {
  expect(added(empty, all.slice(1, 2), "b", "column", "a")).toEqual({
    tabs: [{ pane: "b", focus: "b" }],
    active: "b",
  });
});
it("keeps the newest selection when an earlier split or tab finishes late", () => {
  const original = reconcile(empty, all.slice(0, 2));
  const picked = select(original, "b");
  const result = mergeCreation(picked, all.slice(0, 3), "c", false, "row", "a");
  expect(result.active).toBe("b");
  expect(mergeCreation(result, all, "d", false).active).toBe("b");
  expect(mergeCreation(result, all, "d", true).active).toBe("d");
});

it("preserves each pane's identity and screen area when nesting splits", () => {
  const tree: Pane = {
    axis: "row",
    first: "a",
    second: { axis: "column", first: "b", second: "c" },
  };
  expect(positions(tree)).toEqual([
    { id: "a", left: 0, top: 0, width: 50, height: 100 },
    { id: "b", left: 50, top: 0, width: 50, height: 50 },
    { id: "c", left: 50, top: 50, width: 50, height: 50 },
  ]);
});
