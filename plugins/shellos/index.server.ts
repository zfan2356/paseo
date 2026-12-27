import type { PluginServerContext } from "@getpaseo/plugin/server";
import { ShellSessions } from "./server/sessions.js";
import { TodeEditor } from "./server/editor.js";
import { openEditor, requestEditor, sessions } from "./shared/contracts.js";

export default function contribute(server: PluginServerContext) {
  const shells = new ShellSessions();
  const editor = new TodeEditor();
  server.addHook("agent.open.before", async ({ request }) => {
    if (
      request.purpose !== "interactive" ||
      !request.capabilities.appendSystemPrompt ||
      request.capabilities.disabledTools.includes("update_agent")
    )
      return;
    return {
      ...request,
      appendSystemPrompt: [
        ...(request.appendSystemPrompt ?? []),
        "When you choose a local Git checkout for edits, use the paseo-session-projects skill to mark the actual worktree on your own Paseo agent for + → ShellOS. Skip read-only inspection. Update marks when targets change. If the skill is unavailable, continue the task.",
      ],
    };
  });
  server.addHook("terminal.create.before", async ({ request }) => {
    const env = shells.environment(request.workspaceId, request.name);
    if (env) return { ...request, env: { ...request.env, ...env } };
  });
  server.handle(sessions, async (action, { paseo }) => {
    const result = await shells.run(paseo, action);
    if (action.kind === "open" && action.desktop) editor.warm();
    return result;
  });
  server.handle(requestEditor, ({ terminalId, desktop }, { paseo, push }) =>
    shells.subscribe(paseo, terminalId, desktop, push),
  );
  server.handle(openEditor, async ({ terminalId, path, requestId, reuseId }, { paseo }) =>
    editor.open(await shells.target(paseo, terminalId, path, requestId), reuseId),
  );
  return () => {
    shells.dispose();
    return editor.dispose();
  };
}
