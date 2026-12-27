import { isTurnBoundary } from "./turn-membership";
import type { ChatDisplay } from "@/hooks/use-settings";
import type { TimelineItemTransform } from "@/plugins/timeline/model";
import { projectPluginTimelineItems } from "@/plugins/timeline/projection";
import {
  prepareToolCallHistory,
  projectToolCallDetailLevel,
  type PreparedToolCallHistory,
  type ToolCallDetailLevel,
  type ToolCallDetailProjection,
} from "@/tool-calls/detail-level/projection";
import {
  getStreamItemMessageId,
  finalizeActiveThoughts,
  type StreamItem,
  type UserMessageItem,
} from "@/types/stream";
import { collapseTurns, type ProcessExpansion, type TurnCollapse } from "./turn-collapse/model";
import type { ReadingRowReplacements } from "./reading-anchor";
import { createAgentReportProjection } from "./agent-reports/model";

interface PresentationInput {
  tail: StreamItem[];
  head: StreamItem[];
  transform: TimelineItemTransform | undefined;
  display: ChatDisplay;
  autoExpandReasoning?: boolean;
  /** User messages whose collapsed turn the reader opened. */
  expandedTurnHostIds: ReadonlySet<string>;
  processExpansion?: ReadonlyMap<string, ProcessExpansion>;
  /** Call IDs from turns that ended with a tool call or group open and stay as they ran. */
  unfoldedCallIds?: ReadonlySet<string>;
  isTurnActive: boolean;
  activeTurnId?: string | null;
  hasPendingPermission?: boolean;
  /** True when older rows exist above the loaded timeline. */
  hasOlderHistory?: boolean;
}

export interface StreamPresentation extends ToolCallDetailProjection {
  turns: Omit<TurnCollapse, "tail">;
  readingRowReplacements: ReadingRowReplacements;
  reportHosts: ReadingRowReplacements;
}

function groupedRowHosts(
  rows: readonly StreamItem[],
  groups: ToolCallDetailProjection["groupsByHostId"],
): ReadonlyMap<string, string> {
  const hosts = new Map<string, string>();
  for (const row of rows) {
    const group = groups.get(row.id);
    if (!group) continue;
    for (const call of group.run.calls) {
      if (call.id !== row.id) hosts.set(call.id, row.id);
    }
  }
  return hosts;
}

const NO_HOSTS: ReadonlySet<string> = new Set();

const NO_COLLAPSED_TURNS: StreamPresentation["turns"] = collapseTurns({
  tail: [],
  isLatestTurnOpen: false,
  expandedHostIds: NO_HOSTS,
  unfoldedCallIds: NO_HOSTS,
  getGroupedCalls: () => undefined,
  previousSummaryRowsByHostId: new Map(),
});

function isLatestTurnOpenInStream(
  tail: readonly StreamItem[],
  head: readonly StreamItem[],
  isTurnActive: boolean,
  activeTurnId: string | null | undefined,
): boolean {
  const last = tail.at(-1) ?? null;
  const first = head[0] ?? null;
  const activeTurnIsAnother = Boolean(activeTurnId && last?.turnId && activeTurnId !== last.turnId);
  if (first) {
    return !isTurnBoundary(last, first) && !activeTurnIsAnother;
  }
  return isTurnActive && (last?.turnId === undefined || activeTurnId === last.turnId);
}

function resolveThoughtActivity(input: PresentationInput) {
  const latest = input.head.at(-1) ?? input.tail.at(-1);
  const thoughtTurn = latest?.kind === "thought" ? latest.turnId : undefined;
  const identified = thoughtTurn !== undefined && input.activeTurnId !== undefined;
  const replaced = identified && thoughtTurn !== input.activeTurnId;
  const active = input.isTurnActive && !replaced;
  const streaming = active && !input.hasPendingPermission;
  // Cache restore puts the former live head in history. A directory-only
  // completion still has to reach plugins before they project those rows.
  const retained = input.tail.at(-1);
  const cachedThinking = retained?.kind === "thought" && retained.status === "loading";
  const historyIsLatest = input.head.length === 0;
  const keepLatest = streaming && cachedThinking && historyIsLatest;
  return { active, streaming, activeHistoryThought: keepLatest ? retained : undefined };
}

/** Source messages reach plugins before display projection. */
export function createStreamPresentation() {
  const userMessageCache = new WeakMap<UserMessageItem, UserMessageItem>();
  const projectReports = createAgentReportProjection();

  function presentUserMessage(item: UserMessageItem): UserMessageItem {
    const cached = userMessageCache.get(item);
    if (cached) return cached;

    // Recognize the complete voice envelope, including older messages without the
    // instruction suffix. Leave quoted examples and unrelated XML untouched.
    const spokenInput =
      /^\s*<spoken-input>([\s\S]*?)<\/spoken-input>(?:\s*<instruction>This message was spoken by the user\.[\s\S]*?<\/instruction>)?\s*$/.exec(
        item.text,
      );
    const projected = spokenInput ? { ...item, text: spokenInput[1].trim() } : item;
    userMessageCache.set(item, projected);
    return projected;
  }

  let historySource: StreamItem[] | undefined;
  let historyThought: StreamItem | undefined;
  let historyTransform: TimelineItemTransform | undefined;
  let historyRows: StreamItem[] = [];
  let preparedTail: StreamItem[] | undefined;
  let preparedAutoExpandReasoning: boolean | undefined;
  let preparedLevel: ToolCallDetailLevel | undefined;
  let preparedHistory: PreparedToolCallHistory | null = null;
  let historyGroupHosts: ReadonlyMap<string, string> = new Map();
  let collapsedSource: StreamItem[] | undefined;
  let collapsedIsLatestTurnOpen = false;
  let collapsedHasOlderHistory = false;
  let collapsedExpandedHostIds: ReadonlySet<string> | undefined;
  let collapsedUnfoldedCallIds: ReadonlySet<string> | undefined;
  let collapsed: TurnCollapse | undefined;
  let summaryRowsByHostId = NO_COLLAPSED_TURNS.summaryRowsByHostId;
  let processCache:
    | {
        tail: StreamItem[];
        head: StreamItem[];
        expansion: PresentationInput["processExpansion"];
        hasOlderHistory?: boolean;
        active: boolean;
        turnId: PresentationInput["activeTurnId"];
        result: ReturnType<typeof collapseProcess>;
      }
    | undefined;

  function presentRow(item: StreamItem): StreamItem {
    return item.kind === "user_message" ? presentUserMessage(item) : item;
  }

  function projectProcess(
    projection: ToolCallDetailProjection,
    input: PresentationInput,
  ): ReturnType<typeof collapseProcess> {
    // Text deltas cannot change fold boundaries. Keep the virtual history and its indexes
    // intact, including when the streaming thought is hidden by a manual collapse.
    const previous = processCache?.result;
    const last = projection.head.at(-1);
    if (
      processCache &&
      processCache.tail === projection.tail &&
      processCache.expansion === input.processExpansion &&
      processCache.hasOlderHistory === input.hasOlderHistory &&
      processCache.active === input.isTurnActive &&
      processCache.turnId === input.activeTurnId &&
      last &&
      (last.kind === "assistant_message" || last.kind === "thought") &&
      !processCache.result.turns.summaryRowsByHostId.has(last.id) &&
      sameHeadBeforeTextDelta(processCache.head, projection.head, last)
    ) {
      const { result } = processCache;
      if (result.head.at(-1)?.id !== last.id) return result;
      return { ...result, head: [...result.head.slice(0, -1), last] };
    }
    const result = collapseProcess(
      projection,
      input,
      previous?.turns.summaryRowsByHostId ?? NO_COLLAPSED_TURNS.summaryRowsByHostId,
    );
    if (previous && sameRows(previous.tail, result.tail)) result.tail = previous.tail;
    processCache = {
      tail: projection.tail,
      head: projection.head,
      expansion: input.processExpansion,
      hasOlderHistory: input.hasOlderHistory,
      active: input.isTurnActive,
      turnId: input.activeTurnId,
      result,
    };
    return result;
  }

  function collapse(
    projection: ToolCallDetailProjection,
    input: PresentationInput,
  ): Omit<StreamPresentation, "readingRowReplacements" | "reportHosts"> {
    if (input.display === "collapseProcess") return projectProcess(projection, input);
    if (input.display !== "collapseTurns") {
      return { ...projection, turns: NO_COLLAPSED_TURNS };
    }
    const isLatestTurnOpen = isLatestTurnOpenInStream(
      projection.tail,
      projection.head,
      input.isTurnActive,
      input.activeTurnId,
    );
    const hasOlderHistory = Boolean(input.hasOlderHistory);
    if (
      !collapsed ||
      collapsedSource !== projection.tail ||
      collapsedIsLatestTurnOpen !== isLatestTurnOpen ||
      collapsedHasOlderHistory !== hasOlderHistory ||
      collapsedExpandedHostIds !== input.expandedTurnHostIds ||
      collapsedUnfoldedCallIds !== (input.unfoldedCallIds ?? NO_HOSTS)
    ) {
      collapsed = collapseTurns({
        tail: projection.tail,
        isLatestTurnOpen,
        hasOlderHistory,
        expandedHostIds: input.expandedTurnHostIds,
        unfoldedCallIds: input.unfoldedCallIds ?? NO_HOSTS,
        getGroupedCalls: (itemId) => projection.groupsByHostId.get(itemId)?.run.calls,
        previousSummaryRowsByHostId: summaryRowsByHostId,
      });
      summaryRowsByHostId = collapsed.summaryRowsByHostId;
      collapsedSource = projection.tail;
      collapsedIsLatestTurnOpen = isLatestTurnOpen;
      collapsedHasOlderHistory = hasOlderHistory;
      collapsedExpandedHostIds = input.expandedTurnHostIds;
      collapsedUnfoldedCallIds = input.unfoldedCallIds ?? NO_HOSTS;
    }
    const { tail, ...turns } = collapsed;
    if (turns.nestedItemIds.size === 0) return { ...projection, tail, turns };
    // Opening a turn reveals its raw calls; those rows must not become group hosts again.
    const withoutExpandedRows = (groups: StreamPresentation["groupsByHostId"]) => ({
      size: groups.size - [...turns.nestedItemIds].filter((id) => groups.has(id)).length,
      get: (id: string) => (turns.nestedItemIds.has(id) ? undefined : groups.get(id)),
      has: (id: string) => !turns.nestedItemIds.has(id) && groups.has(id),
    });
    return {
      ...projection,
      tail,
      turns,
      groupsByHostId: withoutExpandedRows(projection.groupsByHostId),
      historyGroupUpdatesByHostId: withoutExpandedRows(projection.historyGroupUpdatesByHostId),
    };
  }

  return (input: PresentationInput): StreamPresentation => {
    const level: ToolCallDetailLevel =
      input.display === "full" || input.display === "collapseProcess" ? "detailed" : "overview";
    const { active, streaming, activeHistoryThought } = resolveThoughtActivity(input);
    const historyChanged = historySource !== input.tail || historyTransform !== input.transform;
    if (historyChanged || historyThought !== activeHistoryThought) {
      const history = finalizeActiveThoughts(input.tail, activeHistoryThought);
      historyRows = projectPluginTimelineItems(history, input.transform).map(presentRow);
      historySource = input.tail;
      historyTransform = input.transform;
      historyThought = activeHistoryThought;
    }
    let live = input.head;
    if (!streaming) live = finalizeActiveThoughts(live);
    const head = projectPluginTimelineItems(
      live,
      input.transform,
      input.isTurnActive ? "streaming" : "complete",
    ).map(presentRow);
    const reports = projectReports(historyRows, head);
    if (
      preparedTail !== reports.tail ||
      preparedLevel !== level ||
      preparedAutoExpandReasoning !== input.autoExpandReasoning
    ) {
      preparedHistory = prepareToolCallHistory(level, reports.tail, input.autoExpandReasoning);
      historyGroupHosts = preparedHistory
        ? groupedRowHosts(preparedHistory.grouped.tail, preparedHistory.grouped.groupsByHostId)
        : new Map();
      preparedTail = reports.tail;
      preparedLevel = level;
      preparedAutoExpandReasoning = input.autoExpandReasoning;
    }
    const projection = projectToolCallDetailLevel({
      level,
      tail: reports.tail,
      head: reports.head,
      preparedHistory,
      isTurnActive: active,
    });
    const result = collapse(projection, input);
    // Only the trailing retained group can absorb head rows. Reuse the retained
    // index across streaming updates rather than walking the full history again.
    const last = projection.tail.at(-1);
    const liveGroupHosts = groupedRowHosts(
      last ? [last, ...projection.head] : projection.head,
      projection.groupsByHostId,
    );
    const retainedGroupHosts = historyGroupHosts;
    return {
      ...result,
      reportHosts: reports.hosts,
      readingRowReplacements: {
        get(id) {
          const reportHost = reports.hosts.get(id) ?? id;
          if (result.turns.nestedItemIds.has(reportHost))
            return reportHost === id ? undefined : reportHost;
          const groupHost =
            liveGroupHosts.get(reportHost) ?? retainedGroupHosts.get(reportHost) ?? reportHost;
          return (
            result.turns.replacementRowIdByHiddenRowId.get(reportHost) ??
            result.turns.replacementRowIdByHiddenRowId.get(groupHost) ??
            (groupHost === id ? undefined : groupHost)
          );
        },
      },
    };
  };
}

function sameHeadBeforeTextDelta(previous: StreamItem[], next: StreamItem[], last: StreamItem) {
  const prior = previous.at(-1);
  return (
    prior?.id === last.id &&
    prior.kind === last.kind &&
    prior.turnId === last.turnId &&
    previous.length === next.length &&
    previous.every((item, index) => index === next.length - 1 || item === next[index])
  );
}

function sameRows(previous: StreamItem[], next: StreamItem[]): boolean {
  return previous.length === next.length && previous.every((item, index) => item === next[index]);
}

function collapseProcess(
  projection: ToolCallDetailProjection,
  input: PresentationInput,
  previousSummaryRowsByHostId: TurnCollapse["summaryRowsByHostId"],
): Omit<StreamPresentation, "readingRowReplacements" | "reportHosts"> {
  const all = [...projection.tail, ...projection.head];
  const latestId = all.at(-1)?.turnId;
  const isLatestTurnOpen =
    input.isTurnActive && (latestId === undefined || latestId === input.activeTurnId);
  const { tail: rows, ...turns } = collapseTurns({
    tail: all,
    isLatestTurnOpen,
    expandedHostIds: input.expandedTurnHostIds,
    hasOlderHistory: input.hasOlderHistory,
    unfoldedCallIds: NO_HOSTS,
    getGroupedCalls: (id) => projection.groupsByHostId.get(id)?.run.calls,
    process: true,
    processExpansion: input.processExpansion,
    previousSummaryRowsByHostId,
  });
  const headIds = new Set(projection.head.map((item) => item.id));
  // A promptless run starting in the head can replace its very first row with a summary.
  const first = projection.head[0];
  if (first && (!projection.tail.length || isTurnBoundary(projection.tail.at(-1)!, first))) {
    const key = turns.disclosureKeyByFoldedMessageId.get(getStreamItemMessageId(first));
    if (key) headIds.add(`turn-summary:${key}`);
  }
  const firstLiveRow = rows.findIndex((item) => headIds.has(item.id));
  return {
    ...projection,
    tail: firstLiveRow === -1 ? rows : rows.slice(0, firstLiveRow),
    head: firstLiveRow === -1 ? [] : rows.slice(firstLiveRow),
    turns,
  };
}
