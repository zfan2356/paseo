import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect } from "../support/fixtures";
import { seedWorkspace } from "../support/helpers/seed-client";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { openAgentRoute } from "../support/helpers/mock-agent";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";
import { pluginRequirements } from "../support/helpers/plugin-fixture";

test.use({
  e2eDaemonConfig: {
    version: 1,
    agents: {
      providers: {
        codex: {
          enabled: true,
          command: [process.execPath, path.resolve("e2e/fixtures/catalog-codex.mjs")],
        },
      },
    },
  },
});

test("Magpie pills use plugin RPC and remain available after reload on compact layouts", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(path.join(tmpdir(), "magpie-composer-"));
  const source = path.resolve(__dirname, "../../../..", "plugins/magpie");
  const client = await connectDaemonClient<DaemonClient>({ clientIdPrefix: "magpie-composer" });
  const workspace = await seedWorkspace({ repoPrefix: "magpie-composer-" });
  const id = "magpie-composer-e2e";
  try {
    await cp(path.join(source, "client"), path.join(directory, "client"), { recursive: true });
    await cp(path.join(source, "shared"), path.join(directory, "shared"), { recursive: true });
    await writeFile(
      path.join(directory, "paseo-plugin.json"),
      JSON.stringify({ id, requirements: pluginRequirements }),
    );
    await writeFile(
      path.join(directory, "index.client.ts"),
      `
      import { registerComposerControls } from "./client/composer-extension";
      export default function contribute(client) { return registerComposerControls(client); }
    `,
    );
    await writeFile(
      path.join(directory, "index.server.ts"),
      `
      import { snapshotRpc, sourceRpc, ultraRpc } from "./shared/magpie";
      function route(id, ref) {
        return { id, ref, name: "GPT-6.1 Sol", routing: "order", affinity: "session",
          ready: true, members: ["codex", "ichat"].map(provider => ({id: provider + "/gpt-6.1-sol", ready: true})),
          source: "auto", controllable: true, ultraAvailable: true, ultraEnabled: false };
      }
      const snapshot = { available: true, checkedAt: "2026-10-29", speedControlReady: true,
        providers: [], quotas: [], signIn: null, groups: [
          route("codex-unified", "group/codex-unified"),
          route("gpt-6.1-sol", "group/gpt-6.1-sol"),
          route("auto-gpt-6-1-sol", "auto/gpt-6.1-sol"),
        ] };
      function group(id) {
        const match = snapshot.groups.find(item => item.id === id);
        if (!match) throw new Error("Unexpected Magpie group ID: " + id);
        return match;
      }
      export default function(server) {
        server.handle(snapshotRpc, () => snapshot);
        server.handle(sourceRpc, ({groupId, source}) => { group(groupId).source = source; return snapshot; });
        server.handle(ultraRpc, ({groupId, enabled}) => { group(groupId).ultraEnabled = enabled; return snapshot; });
        return () => {};
      }
    `,
    );
    await client.patchDaemonConfig({ pluginsEnabled: true });
    await client.installDirectoryPlugin(directory);
    const agent = await workspace.client.createAgent({
      provider: "codex",
      model: "gpt-6.1-sol",
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      initialPrompt: "Ready",
    });
    await workspace.client.waitForFinish(agent.id, 30_000);
    await openAgentRoute(page, { workspaceId: workspace.workspaceId, agentId: agent.id });
    await approveClientPluginsInUi(page, [id]);
    const sourcePill = page.getByRole("button", { name: "Magpie 账号来源", exact: true });
    await expect(sourcePill).toBeVisible();
    await sourcePill.click();
    await page.getByText("个人账号", { exact: true }).click();
    await expect(sourcePill).toContainText("个人账号");
    const speedPill = page.getByRole("button", { name: "Magpie 推理速度", exact: true });
    await speedPill.click();
    await page.getByText("开启 Ultra fast", { exact: true }).click();
    await expect(speedPill).toContainText("Ultra fast");
    await client.setAgentModel(agent.id, "auto/gpt-6.1-sol");
    await expect(sourcePill).toContainText("个人优先");
    await sourcePill.click();
    await page.getByText("iChat", { exact: true }).click();
    await expect(sourcePill).toContainText("iChat");
    await client.setAgentModel(agent.id, "group/codex-unified");
    await expect(sourcePill).toContainText("个人优先");
    await client.setAgentModel(agent.id, "auto/gpt-6.3-astra");
    await expect(sourcePill).toHaveCount(0);
    await expect(speedPill).toHaveCount(0);
    await client.setAgentModel(agent.id, "gpt-6.1-sol");
    await expect(sourcePill).toContainText("个人账号");
    await expect(speedPill).toContainText("Ultra fast");
    await page.getByTestId("workspace-toggle-side-chat").click();
    await page.getByTestId("side-chat-new").click();
    await expect(
      page.getByTestId("side-chat-panel").getByRole("button", {
        name: "Magpie 账号来源",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByTestId(`workspace-tab-side_chat_${agent.id}`).hover();
    await page.getByTestId(`workspace-side-chat-close-${agent.id}`).click();
    await page.reload();
    await expect(speedPill).toContainText("Ultra fast");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sourcePill).toBeVisible();
    await sourcePill.click();
    await expect(page.getByText("iChat", { exact: true })).toBeVisible();
  } finally {
    await client.removePlugin(id).catch(() => {});
    await workspace.cleanup();
    await client.close();
    await rm(directory, { recursive: true, force: true });
  }
});
