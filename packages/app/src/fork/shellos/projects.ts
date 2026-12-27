import { getParentAddressFromLabels } from "@getpaseo/protocol/agent-labels";
import type { Agent } from "@/stores/session-store";

type ProjectAgent = Pick<Agent, "id" | "serverId" | "workspaceId" | "labels" | "archivedAt">;
export interface SessionProject {
  path: string;
  title: string;
}

function localParent(agent: ProjectAgent) {
  const parent = getParentAddressFromLabels(agent.labels, agent.serverId);
  return parent?.serverId === agent.serverId ? parent.agentId : null;
}

function validProjectRoot(path: string): boolean {
  if (!path.startsWith("/") || /\p{Cc}/u.test(path)) return false;
  return path
    .slice(1)
    .split("/")
    .every((part) => part && part !== "." && part !== "..");
}

function conversationRoot(
  agents: ReadonlyMap<string, ProjectAgent>,
  agentId: string,
  workspaceId: string,
) {
  let root = agents.get(agentId);
  if (!root || root.archivedAt || root.workspaceId !== workspaceId) return null;
  const ancestors = new Set<string>();
  for (;;) {
    if (ancestors.has(root.id)) return null;
    ancestors.add(root.id);
    const parentId = localParent(root);
    const parent = parentId ? agents.get(parentId) : undefined;
    if (!parent || parent.archivedAt || parent.serverId !== root.serverId) return root;
    root = parent;
  }
}

export function sessionProjects(
  agents: ReadonlyMap<string, ProjectAgent>,
  agentId: string,
  workspaceId: string,
): SessionProject[] {
  const root = conversationRoot(agents, agentId, workspaceId);
  if (!root) return [];
  const children = new Map<string, ProjectAgent[]>();
  for (const agent of agents.values()) {
    if (agent.archivedAt || agent.serverId !== root.serverId) continue;
    const parentId = localParent(agent);
    if (!parentId) continue;
    const siblings = children.get(parentId) ?? [];
    siblings.push(agent);
    children.set(parentId, siblings);
  }
  const projects = new Map<string, SessionProject>();
  const queue = [root];
  for (const agent of queue) {
    // Include the writer's id so a fork inheriting labels starts with an empty list.
    const prefix = `shellos.project.${agent.id}:`;
    for (const [key, title] of Object.entries(agent.labels)) {
      if (!key.startsWith(prefix) || !title.trim()) continue;
      const path = key.slice(prefix.length);
      if (validProjectRoot(path) && !projects.has(path)) projects.set(path, { path, title });
    }
    queue.push(...(children.get(agent.id) ?? []));
  }
  return [...projects.values()];
}

// Screen params survive reloads and host switches. Only a local click can supply a path.
let pending: { serverId: string; request: string; path: string; expires: number } | null = null;

export function stageProject(serverId: string, path: string) {
  const request = globalThis.crypto.randomUUID();
  pending = { serverId, request, path, expires: Date.now() + 60_000 };
  return request;
}

export function takeShellOSProject(serverId: string, request: string): string | null {
  if (!pending || pending.serverId !== serverId || pending.request !== request) return null;
  const { path, expires } = pending;
  pending = null;
  return Date.now() < expires ? path : null;
}
