import type { Page } from "@playwright/test";
import { openAgentRoute } from "../helpers/mock-agent";
import { approveClientPluginsInUi } from "../helpers/plugin-execution-approval";

export async function openMaterialWorkspace(
  page: Page,
  session: Parameters<typeof openAgentRoute>[1],
): Promise<void> {
  await openAgentRoute(page, session);
  await approveClientPluginsInUi(page, ["codex-theme"]);
}
