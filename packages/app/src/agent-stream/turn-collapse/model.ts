import {
  continuesProjectedTrigger,
  isTurnBoundary,
  isTurnTrigger,
  turnSource,
} from "../turn-membership";
import {
  getStreamItemMessageId,
  getAssistantReply,
  type StreamItem,
  type ThoughtItem,
  type TimelinePosition,
  type ToolCallItem,
  type TurnSummaryItem,
} from "@/types/stream";
import { summarizeToolCalls, type OverviewSummary } from "@/tool-calls/detail-level/overview/model";

export interface ProcessExpansion {
  expanded: boolean;
  phase: "active" | "complete";
}

/** The turn still running, and the ids of the calls the reader could have opened inside it. */
export interface LiveTurnInfo {
  /** Identifies this running visual segment even when steered prompts share a runtime turnId. */
  segmentKey: string;
  callIds: readonly string[];
}

export interface TurnCollapse {
  tail: StreamItem[];
  /** Rows of expanded turns, which render inside the turn's indent rail. */
  nestedItemIds: ReadonlySet<string>;
  /** Maps a folded message ID to its turn's disclosure key (for setTurnExpanded). */
  disclosureKeyByFoldedMessageId: ReadonlyMap<string, string>;
  /** Maps a hidden row's ID to the mounted row ID that replaced it (for scroll restoration). */
  replacementRowIdByHiddenRowId: ReadonlyMap<string, string>;
  /**
   * The summary rows by disclosure key. A mounted row renders again only when its item changes,
   * so a fold keeps the previous row object for a turn whose work and open state are unchanged.
   */
  summaryRowsByHostId: ReadonlyMap<string, TurnSummaryItem>;
  /** The latest turn while it is running. Its rows render flat and fold when it ends. */
  liveTurn: LiveTurnInfo | null;
}

export interface CollapseTurnsInput {
  tail: StreamItem[];
  /** The latest turn is still producing output, so it stays unfolded. */
  isLatestTurnOpen: boolean;
  /** True when older rows exist above the start of `tail`, making a leading promptless turn partial. */
  hasOlderHistory?: boolean;
  expandedHostIds: ReadonlySet<string>;
  /** Call IDs from turns that ended with a tool call or group open; those turns stay as they ran. */
  unfoldedCallIds: ReadonlySet<string>;
  /** The calls a tool-call group row stands for; undefined for a single call. */
  getGroupedCalls: (itemId: string) => readonly (ToolCallItem | ThoughtItem)[] | undefined;
  process?: boolean;
  processExpansion?: ReadonlyMap<string, ProcessExpansion>;
  /** The previous fold of the same history, whose unchanged summary rows are reused. */
  previousSummaryRowsByHostId: ReadonlyMap<string, TurnSummaryItem>;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();
const EMPTY_ROWS: ReadonlyMap<string, TurnSummaryItem> = new Map();
const EMPTY_HOSTS: ReadonlyMap<string, string> = new Map();

function summarizeTurn(
  items: readonly StreamItem[],
  getGroupedCalls: CollapseTurnsInput["getGroupedCalls"],
): OverviewSummary {
  const calls: (ToolCallItem | ThoughtItem)[] = [];
  const countedSources = new Set<string>();
  for (const item of items) {
    const source = item.kind === "plugin" ? item.source : item;
    if (!source || (source.kind !== "tool_call" && source.kind !== "thought")) continue;
    if (isTurnTrigger(source) || countedSources.has(source.id)) continue;
    // One source tool call can render as several plugin cards.
    countedSources.add(source.id);
    calls.push(...(getGroupedCalls(source.id) ?? [source]));
  }
  return summarizeToolCalls(calls);
}

function hasWork(tools: OverviewSummary): boolean {
  const { paseoActions, thoughtCount: _thoughtCount, ...counts } = tools;
  return Object.keys(paseoActions).length > 0 || Object.values(counts).some((count) => count > 0);
}

function hasSameWork(a: OverviewSummary, b: OverviewSummary): boolean {
  const { paseoActions: actionsA, ...countsA } = a;
  const { paseoActions: actionsB, ...countsB } = b;
  return hasSameCounts(countsA, countsB) && hasSameCounts(actionsA, actionsB);
}

function hasSamePosition(a: TimelinePosition | undefined, b: TimelinePosition | undefined) {
  return a === b || (a !== undefined && b !== undefined && a.epoch === b.epoch && a.seq === b.seq);
}

function hasSameCounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function hasSameProcess(a: TurnSummaryItem["process"], b: TurnSummaryItem["process"]): boolean {
  return a?.active === b?.active && a?.hasError === b?.hasError && a?.stepCount === b?.stepCount;
}

function summaryRow(input: {
  turnKey: string;
  anchor: StreamItem;
  turnId: string | undefined;
  expanded: boolean;
  isPartial: boolean;
  tools: OverviewSummary;
  process?: TurnSummaryItem["process"];
  previous: TurnSummaryItem | undefined;
}): TurnSummaryItem {
  const { turnKey, anchor, turnId, expanded, isPartial, tools, process, previous } = input;
  const id = `turn-summary:${turnKey}`;
  if (
    previous &&
    previous.id === id &&
    previous.turnId === turnId &&
    hasSameProcess(previous.process, process) &&
    previous.expanded === expanded &&
    Boolean(previous.isPartial) === isPartial &&
    hasSameWork(previous.tools, tools) &&
    hasSamePosition(previous.timelineCursor, anchor.timelineCursor)
  ) {
    return previous;
  }
  return {
    kind: "turn_summary",
    id,
    // The row stands at its anchor's place in the timeline, so the reading position over it
    // resolves to the turn's prompt (or first loaded row for a split turn).
    ...(anchor.timelineCursor !== undefined ? { timelineCursor: anchor.timelineCursor } : {}),
    ...(turnId !== undefined ? { turnId } : {}),
    timestamp: anchor.timestamp,
    hostId: turnKey,
    expanded,
    ...(isPartial ? { isPartial: true } : {}),
    tools,
    ...(process ? { process } : {}),
  };
}

function staysOutsideFold(item: StreamItem, process: boolean): boolean {
  const { kind } = turnSource(item);
  return kind === "provider_switch" || (!process && (isTurnTrigger(item) || kind === "compaction"));
}

function resolveSummaryHost(item: StreamItem | undefined): StreamItem | undefined {
  if (!item) return undefined;
  return item.kind === "user_message" ||
    ((item.kind === "tool_call" || item.kind === "plugin") && isTurnTrigger(item))
    ? item
    : undefined;
}

function findLastReplyIndex(tail: StreamItem[], start: number, end: number): number {
  for (let index = end - 1; index >= start; index -= 1) {
    const item = tail[index]!;
    if (!getAssistantReply(item)) continue;
    const messageId = getStreamItemMessageId(item);
    // A transformer can split one reply into several cards; keep the whole reply visible.
    while (index > start) {
      const previous = tail[index - 1]!;
      if (!getAssistantReply(previous) || getStreamItemMessageId(previous) !== messageId) break;
      index -= 1;
    }
    return index;
  }
  return -1;
}

function collectCallIds(
  items: readonly StreamItem[],
  getGroupedCalls: CollapseTurnsInput["getGroupedCalls"],
): string[] {
  const ids = new Set<string>();
  for (const item of items) {
    if (item.kind !== "tool_call" && item.kind !== "thought") continue;
    if (isTurnTrigger(item)) continue;
    ids.add(item.id);
    for (const call of getGroupedCalls(item.id) ?? []) ids.add(call.id);
  }
  return [...ids];
}

function resolveTurnKey(input: {
  turnId: string | undefined;
  replyId: string;
  nextItem: StreamItem | undefined;
}): string {
  const { turnId, replyId, nextItem } = input;
  if (turnId === undefined) return replyId;
  // A steered visual turn can share a runtime turnId with a later visual turn in the same run;
  // disambiguate earlier segments while keeping the final segment's key stable as `turn:<turnId>`.
  return nextItem?.turnId === turnId ? `turn:${turnId}:${replyId}` : `turn:${turnId}`;
}

function resolveLiveSegmentKey(input: {
  summaryHost: StreamItem | undefined;
  turnId: string | undefined;
  firstItemId: string | undefined;
}): string | undefined {
  const { summaryHost, turnId, firstItemId } = input;
  // A prompt/trigger row uniquely identifies its visual segment even when a steered follow-up
  // prompt shares the same runtime turnId. Promptless live runs fall back to `turn:<turnId>`
  // so an open disclosure survives if older pages later prepend the prompt.
  if (summaryHost) return summaryHost.id;
  if (turnId !== undefined) return `turn:${turnId}`;
  return firstItemId;
}

function isTurnUnfolded(
  unfoldedCallIds: ReadonlySet<string>,
  folded: readonly StreamItem[],
  getGroupedCalls: CollapseTurnsInput["getGroupedCalls"],
): boolean {
  if (unfoldedCallIds.size === 0) return false;
  return collectCallIds(folded, getGroupedCalls).some((id) => unfoldedCallIds.has(id));
}

function resolveLiveTurnInfo(input: {
  summaryHost: StreamItem | undefined;
  runItems: readonly StreamItem[];
  getGroupedCalls: CollapseTurnsInput["getGroupedCalls"];
}): LiveTurnInfo | null {
  const { summaryHost, runItems, getGroupedCalls } = input;
  const first = runItems[0];
  const segmentKey = resolveLiveSegmentKey({
    summaryHost,
    turnId: summaryHost?.turnId ?? first?.turnId,
    firstItemId: first?.id,
  });
  if (!segmentKey) return null;
  return {
    segmentKey,
    callIds: collectCallIds(runItems, getGroupedCalls),
  };
}

function expandFoldedRows(
  folded: readonly StreamItem[],
  expanded: boolean,
  getGroupedCalls: CollapseTurnsInput["getGroupedCalls"],
): StreamItem[] {
  if (!expanded) return [...folded];
  return folded.flatMap<StreamItem>((item) =>
    item.kind === "tool_call" || item.kind === "thought"
      ? [...(getGroupedCalls(item.id) ?? [item])]
      : [item],
  );
}

function recordFoldedRowMappings(input: {
  revealed: readonly StreamItem[];
  turnKey: string;
  expanded: boolean;
  process: boolean;
  replacementRowId: string;
  disclosureKeyByFoldedMessageId: Map<string, string>;
  nestedItemIds: Set<string>;
  replacementRowIdByHiddenRowId: Map<string, string>;
}): void {
  const {
    revealed,
    turnKey,
    expanded,
    replacementRowId,
    disclosureKeyByFoldedMessageId,
    nestedItemIds,
    replacementRowIdByHiddenRowId,
  } = input;
  for (const item of revealed) {
    if (staysOutsideFold(item, input.process)) continue;
    disclosureKeyByFoldedMessageId.set(getStreamItemMessageId(item), turnKey);
    if (expanded) nestedItemIds.add(item.id);
    else replacementRowIdByHiddenRowId.set(item.id, replacementRowId);
  }
}

function hasFoldableWork(tools: OverviewSummary, folded: readonly StreamItem[]): boolean {
  return hasWork(tools) || folded.some((item) => getAssistantReply(item));
}

function visibleFoldedRows(
  folded: readonly StreamItem[],
  revealed: readonly StreamItem[],
  expanded: boolean,
  process: boolean,
): StreamItem[] {
  return expanded ? [...revealed] : folded.filter((item) => staysOutsideFold(item, process));
}

function summarizeRun(run: {
  input: CollapseTurnsInput;
  summaryHost: StreamItem | undefined;
  folded: StreamItem[];
  tools: OverviewSummary;
  runStart: number;
  runEnd: number;
  end: number;
  isClosed: boolean;
}): TurnSummaryItem {
  const { input, summaryHost, folded, tools, runStart, runEnd, end, isClosed } = run;
  const { tail, process } = input;
  const anchor = summaryHost ?? folded[0]!;
  const final = tail[process ? runEnd - 1 : end]!;
  const turnId = final.turnId ?? summaryHost?.turnId ?? folded[0]!.turnId;
  const turnKey = isClosed
    ? resolveTurnKey({
        turnId,
        replyId: getStreamItemMessageId(final),
        nextItem: tail[runEnd],
      })
    : anchor.id;
  const expanded = process
    ? processExpanded(input.processExpansion, turnKey, folded, !isClosed)
    : input.expandedHostIds.has(turnKey);
  return summaryRow({
    turnKey,
    anchor,
    process: process ? describeProcess(folded, !isClosed) : undefined,
    turnId,
    expanded,
    isPartial: Boolean(!summaryHost && runStart === 0 && input.hasOlderHistory),
    tools,
    previous: input.previousSummaryRowsByHostId.get(turnKey),
  });
}

/**
 * Folds every finished turn that has a reply and work behind a summary row, whether or not its
 * prompt is loaded. A summary row carries a stable key (`turn:<turnId>` or the reply's message id)
 * so open/fold state survives older pages arriving. When a leading promptless turn sits below
 * unloaded history (`hasOlderHistory`), the summary row marks itself partial.
 */
export function collapseTurns(input: CollapseTurnsInput): TurnCollapse {
  const { tail } = input;
  const output: StreamItem[] = [];
  const summaryRowsByHostId = new Map<string, TurnSummaryItem>();
  const nestedItemIds = new Set<string>();
  const disclosureKeyByFoldedMessageId = new Map<string, string>();
  const replacementRowIdByHiddenRowId = new Map<string, string>();
  let liveTurn: LiveTurnInfo | null = null;

  let runStart = 0;
  const flushRun = (runEnd: number) => {
    const process = input.process === true;
    const prior = tail[runStart - 1];
    const summaryHost =
      process && prior && isTurnTrigger(prior) ? prior : resolveSummaryHost(prior);
    const isClosed = runEnd < tail.length || !input.isLatestTurnOpen;
    if (!process && !isClosed && (summaryHost || runEnd > runStart)) {
      liveTurn = resolveLiveTurnInfo({
        summaryHost,
        runItems: tail.slice(runStart, runEnd),
        getGroupedCalls: input.getGroupedCalls,
      });
    }
    const end = process
      ? processEnd(tail, runStart, runEnd)
      : findLastReplyIndex(tail, runStart, runEnd);
    if ((!process && !isClosed) || end <= runStart) {
      output.push(...tail.slice(runStart, runEnd));
      return;
    }
    const folded = tail.slice(runStart, end);
    const tools = summarizeTurn(folded, input.getGroupedCalls);
    if (
      !process &&
      (isTurnUnfolded(input.unfoldedCallIds, folded, input.getGroupedCalls) ||
        !hasFoldableWork(tools, folded))
    ) {
      output.push(...tail.slice(runStart, runEnd));
      return;
    }
    const summary = summarizeRun({
      input,
      summaryHost,
      folded,
      tools,
      runStart,
      runEnd,
      end,
      isClosed,
    });
    const { hostId: turnKey, expanded } = summary;
    summaryRowsByHostId.set(turnKey, summary);
    const revealed = expandFoldedRows(folded, expanded, input.getGroupedCalls);
    recordFoldedRowMappings({
      revealed,
      turnKey,
      expanded,
      process,
      replacementRowId: summaryHost?.id ?? summary.id,
      disclosureKeyByFoldedMessageId,
      nestedItemIds,
      replacementRowIdByHiddenRowId,
    });
    output.push(
      summary,
      ...visibleFoldedRows(folded, revealed, expanded, process),
      ...tail.slice(end, runEnd),
    );
  };

  for (let index = 0; index < tail.length; index += 1) {
    const item = tail[index]!;
    const previous = tail[index - 1] ?? null;
    if (index === runStart && previous && continuesProjectedTrigger(previous, item)) {
      output.push(item);
      runStart = index + 1;
      continue;
    }
    if (!(index === 0 && isTurnTrigger(item)) && !isTurnBoundary(previous, item)) continue;
    flushRun(index);
    if (isTurnTrigger(item)) {
      output.push(item);
      runStart = index + 1;
    } else {
      // A turn boundary without a trigger (for example, a new turnId starting directly with a
      // work row after a preceding turn's reply) begins a promptless run at `item`.
      runStart = index;
    }
  }
  flushRun(tail.length);

  if (summaryRowsByHostId.size === 0) {
    return {
      tail,
      nestedItemIds: EMPTY_IDS,
      disclosureKeyByFoldedMessageId: EMPTY_HOSTS,
      replacementRowIdByHiddenRowId: EMPTY_HOSTS,
      summaryRowsByHostId: EMPTY_ROWS,
      liveTurn,
    };
  }
  return {
    tail: output,
    nestedItemIds,
    disclosureKeyByFoldedMessageId,
    replacementRowIdByHiddenRowId,
    summaryRowsByHostId,
    liveTurn,
  };
}

function processStep(item: StreamItem) {
  const source = item.kind === "plugin" ? item.source : item;
  return source?.kind === "thought" || source?.kind === "tool_call" || source?.kind === "todo_list"
    ? source
    : null;
}

function processEnd(items: StreamItem[], start: number, end: number): number {
  let foldedEnd = start;
  let hasReplyAfterStep = false;
  for (let index = start; index < end; index++) {
    const item = items[index]!;
    if (processStep(item)) {
      foldedEnd = index + 1;
      hasReplyAfterStep = false;
    } else if (getAssistantReply(item)) {
      hasReplyAfterStep = true;
    } else if (foldedEnd > start && !hasReplyAfterStep && turnSource(item).kind === "compaction") {
      foldedEnd = index + 1;
    }
  }
  return foldedEnd;
}

function describeProcess(folded: StreamItem[], active: boolean) {
  const steps = folded.map(processStep).filter((item) => item !== null);
  return {
    active,
    hasError: steps.some(
      (item) => item.kind === "tool_call" && item.payload.data.status === "failed",
    ),
    stepCount: new Set(steps.map((item) => item.id)).size,
  };
}

function processExpanded(
  expansion: CollapseTurnsInput["processExpansion"],
  key: string,
  folded: StreamItem[],
  active: boolean,
): boolean {
  const override = expansion?.get(key);
  if (override?.phase === (active ? "active" : "complete")) return override.expanded;
  // A live prompt can arrive on an older page after the reader toggled the first loaded row.
  if (active && expansion?.size) {
    for (const item of folded) {
      const prior = expansion.get(item.id);
      if (prior?.phase === "active") return prior.expanded;
    }
  }
  return active;
}
