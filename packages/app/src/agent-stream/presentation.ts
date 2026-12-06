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
import type { StreamItem, UserMessageItem } from "@/types/stream";
import { collapseTurns, type TurnCollapse, type ProcessExpansion } from "./turn-collapse/model";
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
  isTurnActive: boolean;
  activeTurnId?: string | null;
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

const NO_COLLAPSED_TURNS: StreamPresentation["turns"] = collapseTurns({
  tail: [],
  isLatestTurnOpen: false,
  expandedHostIds: new Set(),
  getGroupedCalls: () => undefined,
  previousSummaryRowsByHostId: new Map(),
});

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
  let historyTransform: TimelineItemTransform | undefined;
  let historyRows: StreamItem[] = [];
  let preparedTail: StreamItem[] | undefined;
  let preparedAutoExpandReasoning: boolean | undefined;
  let preparedLevel: ToolCallDetailLevel | undefined;
  let preparedHistory: PreparedToolCallHistory | null = null;
  let historyGroupHosts: ReadonlyMap<string, string> = new Map();
  let collapsedSource: StreamItem[] | undefined;
  let collapsedIsLatestTurnOpen = false;
  let collapsedExpandedHostIds: ReadonlySet<string> | undefined;
  let collapsed: TurnCollapse | undefined;
  let summaryRowsByHostId = NO_COLLAPSED_TURNS.summaryRowsByHostId;
  let processTail: StreamItem[] = [];
  let processSummaryRows = NO_COLLAPSED_TURNS.summaryRowsByHostId;

  function presentRow(item: StreamItem): StreamItem {
    return item.kind === "user_message" ? presentUserMessage(item) : item;
  }

  function collapse(
    projection: ToolCallDetailProjection,
    input: PresentationInput,
  ): Omit<StreamPresentation, "readingRowReplacements" | "reportHosts"> {
    if (input.display === "collapseProcess") {
      const result = collapseProcess(projection, input, processSummaryRows);
      processSummaryRows = result.turns.summaryRowsByHostId;
      if (!sameRows(processTail, result.tail)) processTail = result.tail;
      return { ...result, tail: processTail };
    }
    if (input.display !== "collapseTurns") {
      return { ...projection, turns: NO_COLLAPSED_TURNS };
    }
    // Live text updates reach the head only, so the folded history is reused until the
    // retained rows, the latest turn's liveness, or the reader's expanded turns change.
    const last = projection.tail.at(-1) ?? null;
    const first = projection.head[0] ?? null;
    const activeTurnIsAnother = Boolean(
      input.activeTurnId && last?.turnId && input.activeTurnId !== last.turnId,
    );
    // Without head rows, the latest retained turn is live only while the active run is that
    // turn. A run that has not opened yet carries no id and belongs to the next turn.
    const isLatestTurnOpen = first
      ? !isTurnBoundary(last, first) && !activeTurnIsAnother
      : input.isTurnActive && (last?.turnId === undefined || input.activeTurnId === last.turnId);
    if (
      !collapsed ||
      collapsedSource !== projection.tail ||
      collapsedIsLatestTurnOpen !== isLatestTurnOpen ||
      collapsedExpandedHostIds !== input.expandedTurnHostIds
    ) {
      collapsed = collapseTurns({
        tail: projection.tail,
        isLatestTurnOpen,
        expandedHostIds: input.expandedTurnHostIds,
        getGroupedCalls: (itemId) => projection.groupsByHostId.get(itemId)?.run.calls,
        previousSummaryRowsByHostId: summaryRowsByHostId,
      });
      summaryRowsByHostId = collapsed.summaryRowsByHostId;
      collapsedSource = projection.tail;
      collapsedIsLatestTurnOpen = isLatestTurnOpen;
      collapsedExpandedHostIds = input.expandedTurnHostIds;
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
    // Retained history is not reprojected or regrouped on each live text update.
    if (historySource !== input.tail || historyTransform !== input.transform) {
      historyRows = projectPluginTimelineItems(input.tail, input.transform).map(presentRow);
      historySource = input.tail;
      historyTransform = input.transform;
    }
    const head = projectPluginTimelineItems(input.head, input.transform, "streaming").map(
      presentRow,
    );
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
      isTurnActive: input.isTurnActive,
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
            result.turns.hostIdByHiddenRowId.get(reportHost) ??
            result.turns.hostIdByHiddenRowId.get(groupHost) ??
            (groupHost === id ? undefined : groupHost)
          );
        },
      },
    };
  };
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
    getGroupedCalls: (id) => projection.groupsByHostId.get(id)?.run.calls,
    process: true,
    processExpansion: input.processExpansion,
    previousSummaryRowsByHostId,
  });
  const headIds = new Set(projection.head.map((item) => item.id));
  const firstLiveRow = rows.findIndex((item) =>
    headIds.has(item.kind === "turn_summary" ? item.hostId : item.id),
  );
  return {
    ...projection,
    tail: firstLiveRow === -1 ? rows : rows.slice(0, firstLiveRow),
    head: firstLiveRow === -1 ? [] : rows.slice(firstLiveRow),
    turns,
  };
}
