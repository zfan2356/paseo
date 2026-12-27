import { useCallback, useEffect, useRef, useState } from "react";
import { prepareBrowserPartition } from "@getpaseo/plugin/client/ui";
import { useHosts, useRpc, useTerminals } from "@getpaseo/plugin/client";
import { sessions, type SessionAction, type SessionList } from "../shared/contracts.js";
import { mergeCreation, reconcile, type Axis, type Layout } from "./layout.js";
import { restoreLayout, saveLayout } from "./persistence.js";
import type { EditorTab } from "./tabs.js";
import { canEmbedEditor } from "./web.js";

interface Deck {
  layout: Layout;
  list: SessionList | null;
  editors: EditorTab[];
  editor: string | null;
  recent: string[];
}
const saved = new Map<string, Deck>();
function load(host: string): Deck {
  return (
    saved.get(host) ?? {
      layout: restoreLayout(host),
      list: null,
      editors: [],
      editor: null,
      recent: [],
    }
  );
}
export function displayError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function useDeck(host: string, active: boolean) {
  const online = useHosts().some((h) => h.serverId === host && h.status === "online");
  const invoke = useRpc(sessions);
  const [deck, render] = useState<Deck>(() => load(host));
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState(false);
  const order = useRef(0);
  const queue = useRef(Promise.resolve());
  const workspaceId = deck.list?.workspaceId;
  const live = useTerminals({
    hosts: [host],
    where: (t) => t.workspace.id === workspaceId && !t.isScript,
    orderBy: "createdAt",
  });
  const commit = useCallback(
    (change: (before: Deck) => Deck) => {
      const before = load(host);
      const next = change(before);
      const id = next.layout.active;
      if (id && id !== before.recent[0])
        next.recent = [id, ...before.recent.filter((item) => item !== id)].slice(0, 3);
      if (next.layout !== before.layout) saveLayout(host, next.layout);
      saved.set(host, next);
      render(next);
    },
    [host],
  );
  const request = useCallback(
    (action: SessionAction, axis?: Axis) => {
      const token = order.current;
      if (action.kind !== "list") setProblem("");
      if (action.kind === "open") setFailed(false);
      if (action.kind === "create") setPending((n) => n + 1);
      const run = async () => {
        try {
          const next = await invoke(action);
          if ("projects" in next) throw new Error("Expected ShellOS terminal sessions");
          commit((before) => {
            const created = action.kind === "create" ? next.created : null;
            const activate = token === order.current;
            const layout =
              created && action.kind === "create"
                ? mergeCreation(
                    before.layout,
                    next.terminals,
                    created,
                    activate,
                    axis,
                    action.inherit,
                  )
                : reconcile(before.layout, next.terminals);
            return {
              ...before,
              layout,
              list: next,
              editor: created && activate ? null : before.editor,
            };
          });
        } catch (error) {
          if (action.kind === "open") setFailed(true);
          setProblem(displayError(error));
        } finally {
          if (action.kind === "create") setPending((n) => n - 1);
        }
      };
      queue.current = queue.current.then(run);
      return queue.current;
    },
    [invoke, commit],
  );
  const open = useCallback(() => request({ kind: "open", desktop: canEmbedEditor() }), [request]);
  useEffect(() => {
    if (!active || !online) return;
    void open();
    if (canEmbedEditor()) void prepareBrowserPartition(host).catch(() => {});
  }, [host, active, online, open]);
  // A host snapshot can include unrelated terminals in this workspace. A
  // mismatch triggers one refresh per change, never a polling loop.
  const observed = live
    .map((ref) => ref.id)
    .sort()
    .join(",");
  const owned = deck.list?.terminals
    .map((t) => t.id)
    .sort()
    .join(",");
  useEffect(() => {
    if (!online || !active || !workspaceId || observed === owned) return;
    const timer = setTimeout(() => void request({ kind: "list" }), 150);
    return () => clearTimeout(timer);
  }, [active, online, workspaceId, observed, owned, request]);
  return { deck, online, commit, order, problem, setProblem, failed, pending, request, open, live };
}
