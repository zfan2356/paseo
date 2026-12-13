import type { Session } from "../shared/contracts.js";

export type Axis = "row" | "column";
export type Pane = string | { axis: Axis; first: Pane; second: Pane };
export interface Tab {
  pane: Pane;
  focus: string;
}
export interface Layout {
  tabs: Tab[];
  active: string | null;
}
export const empty: Layout = { tabs: [], active: null };

export function leaves(pane: Pane): string[] {
  return typeof pane === "string" ? [pane] : [...leaves(pane.first), ...leaves(pane.second)];
}

function prune(pane: Pane, live: Set<string>): Pane | null {
  if (typeof pane === "string") return live.delete(pane) ? pane : null;
  const first = prune(pane.first, live);
  const second = prune(pane.second, live);
  if (!first || !second) return first ?? second;
  if (pane.first === first && pane.second === second) return pane;
  return { axis: pane.axis, first, second };
}

export function reconcile(layout: Layout, sessions: Session[]): Layout {
  const live = new Set(sessions.map((item) => item.id));
  const tabs: Tab[] = [];
  let index = 0;
  for (const tab of layout.tabs) {
    if (tab.focus === layout.active) index = tabs.length;
    const pane = prune(tab.pane, live);
    if (pane === null) continue;
    const ids = leaves(pane);
    tabs.push({ pane, focus: ids.includes(tab.focus) ? tab.focus : ids[0]! });
  }
  for (const id of live) tabs.push({ pane: id, focus: id });
  return { tabs, active: tabs[Math.min(index, tabs.length - 1)]?.focus ?? null };
}

export function select(layout: Layout, id: string): Layout {
  if (layout.active === id || !layout.tabs.some((tab) => leaves(tab.pane).includes(id)))
    return layout;
  const tabs = layout.tabs.map((tab) =>
    leaves(tab.pane).includes(id) ? { ...tab, focus: id } : tab,
  );
  return { tabs, active: id };
}

function split(pane: Pane, source: string, axis: Axis, id: string): Pane {
  if (typeof pane === "string") return pane === source ? { axis, first: pane, second: id } : pane;
  return {
    axis: pane.axis,
    first: split(pane.first, source, axis, id),
    second: split(pane.second, source, axis, id),
  };
}

export function added(
  layout: Layout,
  sessions: Session[],
  id: string,
  axis?: Axis,
  source?: string,
): Layout {
  const base = reconcile(
    layout,
    sessions.filter((s) => s.id !== id),
  );
  if (!axis || !source || !base.tabs.some((t) => leaves(t.pane).includes(source))) {
    return { tabs: [...base.tabs, { pane: id, focus: id }], active: id };
  }
  const tabs = base.tabs.map((tab) => {
    if (!leaves(tab.pane).includes(source)) return tab;
    return { pane: split(tab.pane, source, axis, id), focus: id };
  });
  return { tabs, active: id };
}

export function neighbor(pane: Pane, from: string, axis: Axis, step: -1 | 1): string | null {
  if (typeof pane === "string") return null;
  const inFirst = leaves(pane.first).includes(from);
  const deeper = neighbor(inFirst ? pane.first : pane.second, from, axis, step);
  if (deeper || pane.axis !== axis || inFirst !== (step === 1)) return deeper;
  const adjacent = leaves(inFirst ? pane.second : pane.first);
  return step === 1 ? adjacent[0]! : adjacent[adjacent.length - 1]!;
}

interface Area {
  left: number;
  top: number;
  width: number;
  height: number;
}
// Keep the React parent of every PTY stable when splitting or collapsing a pane.
export function positions(
  pane: Pane,
  area: Area = { left: 0, top: 0, width: 100, height: 100 },
): Array<Area & { id: string }> {
  if (typeof pane === "string") return [{ id: pane, ...area }];
  const first = { ...area };
  const second = { ...area };
  if (pane.axis === "row") {
    first.width = second.width = area.width / 2;
    second.left += first.width;
  } else {
    first.height = second.height = area.height / 2;
    second.top += first.height;
  }
  return [...positions(pane.first, first), ...positions(pane.second, second)];
}

export function mergeCreation(
  layout: Layout,
  sessions: Session[],
  id: string,
  activate: boolean,
  axis?: Axis,
  source?: string,
) {
  const next = added(layout, sessions, id, axis, source);
  if (activate || !layout.active) return next;
  return select(next, layout.active);
}
