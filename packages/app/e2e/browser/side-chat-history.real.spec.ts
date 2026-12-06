import { expect, test } from "../support/fixtures";
import { openAgentRoute } from "../support/helpers/mock-agent";
import { seedWorkspace } from "../support/helpers/seed-client";

test.use({ e2eForkProviders: ["codex"] });

test("side chat history survives close, refresh and continuation without implicit forks", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const workspace = await seedWorkspace({ repoPrefix: "side-chat-history-" });
  try {
    const agent = await workspace.client.createAgent({
      provider: "codex",
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: "Side chat history parent",
      model: "auto/gpt-6.1-sol",
      modeId: "full-access",
      initialPrompt: "Reply with exactly MAIN_HISTORY_READY.",
    });
    expect((await workspace.client.waitForFinish(agent.id, 90_000)).status).toBe("idle");
    await openAgentRoute(page, { workspaceId: workspace.workspaceId, agentId: agent.id });
    await expect(page.getByText("MAIN_HISTORY_READY", { exact: true })).toBeVisible();
    const toggle = page.getByTestId("workspace-toggle-side-chat");
    await expect(toggle).toBeVisible({ timeout: 30_000 });
    await toggle.click();
    const history = page.getByTestId("side-chat-history");
    const rows = history.locator('[data-testid^="side-chat-history-"]');
    await expect(history).toContainText("No side conversations yet");
    await expect(rows).toHaveCount(0);
    await page.getByTestId("side-chat-new").click();
    const panel = page.getByTestId("side-chat-panel");
    const composer = panel.getByRole("textbox", { name: "Message agent..." });
    await expect(composer).toBeEditable({ timeout: 30_000 });
    await page.setViewportSize({ width: 390, height: 900 });
    const sideModel = panel.getByTestId("combined-model-selector");
    const mainModelName = "Select model (GPT-6.1 Sol)";
    const sideModelLabel = "GPT-6 Astra";
    const sideModelName = `Select model (${sideModelLabel})`;
    await expect(sideModel).toHaveAccessibleName(mainModelName);
    await sideModel.click();
    const modelSheet = page.getByTestId("agent-controls-model-sheet");
    const settings = page.getByTestId("agent-controls-settings-list");
    await expect(settings.getByTestId("agent-controls-thinking-section")).toBeVisible();
    await expect(settings.getByTestId("mode-control")).toBeVisible();
    const modelSetting = settings.getByTestId("agent-controls-model").getByRole("button");
    const sideModelRowId = "model-row-codex-auto/gpt-6-astra";
    await modelSetting.click();
    await page.getByTestId("model-search-all-input").fill(sideModelLabel);
    await page.getByTestId(sideModelRowId).click();
    await expect(modelSetting).toHaveAccessibleName(sideModelName);
    await modelSheet.getByRole("button", { name: "Close", exact: true }).click();
    await expect(modelSheet).toBeHidden();
    await expect(sideModel).toHaveAccessibleName(sideModelName);
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(page.getByRole("button", { name: mainModelName, exact: true })).toBeVisible();
    await composer.fill("Reply with exactly SIDE_HISTORY_ONE");
    await composer.press("Enter");
    await expect(panel.getByText("SIDE_HISTORY_ONE", { exact: true })).toBeVisible({
      timeout: 90_000,
    });
    await expect(panel.getByText("MAIN_HISTORY_READY", { exact: true })).toHaveCount(0);
    await page.getByTestId("side-chat-back").click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Reply with exactly SIDE_HISTORY_ONE");
    const originalRowId = await rows.first().getAttribute("data-testid");
    expect(originalRowId).toBeTruthy();
    await rows.first().click();
    await expect(panel.getByText("SIDE_HISTORY_ONE", { exact: true })).toBeVisible();
    await expect(sideModel).toHaveAccessibleName(sideModelName);
    const sideAgentId = originalRowId!.slice("side-chat-history-".length);
    await expect(page.getByTestId(`workspace-tab-agent_${sideAgentId}`)).toHaveCount(0);
    await page.getByTestId(`workspace-tab-side_chat_${agent.id}`).hover();
    await page.getByTestId(`workspace-side-chat-close-${agent.id}`).click({ timeout: 10_000 });
    await expect(panel).toHaveCount(0);
    await toggle.click();
    await expect(rows).toHaveCount(1);
    await page.getByTestId(originalRowId!).click();
    await expect(panel.getByText("SIDE_HISTORY_ONE", { exact: true })).toBeVisible();
    await page.reload();
    await expect(history).toBeVisible({ timeout: 30_000 });
    await expect(rows).toHaveCount(1);
    await page.getByTestId(originalRowId!).click();
    await expect(panel.getByText("SIDE_HISTORY_ONE", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(composer).toBeEditable();
    await expect(sideModel).toHaveAccessibleName(sideModelName);
    await expect(panel.getByTestId("agent-thinking-selector")).toBeVisible();
    await expect(panel.getByTestId("mode-control")).toBeVisible();
    await sideModel.click();
    await page.getByTestId("model-search-input").fill(sideModelLabel);
    const sideModelOption = page.getByTestId(sideModelRowId);
    await expect(sideModelOption).toHaveAttribute("aria-selected", "true");
    const screenshot = testInfo.outputPath("side-chat-controls-restored.png");
    await page.screenshot({ path: screenshot });
    await testInfo.attach("Side Chat controls after refresh", {
      path: screenshot,
      contentType: "image/png",
    });
    await sideModelOption.click();
    await composer.fill(
      "Repeat the exact reply you gave in this side conversation, with no other text.",
    );
    await composer.press("Enter");
    await expect(panel.getByText("SIDE_HISTORY_ONE", { exact: true })).toHaveCount(2, {
      timeout: 90_000,
    });
    await page.getByTestId("side-chat-back").click();
    await expect(rows).toHaveCount(1);
    await page.getByTestId("side-chat-new").click();
    await expect(composer).toBeEditable({ timeout: 30_000 });
    await expect(panel.getByText("SIDE_HISTORY_ONE", { exact: true })).toHaveCount(0);
    await page.getByTestId("side-chat-back").click();
    await expect(rows).toHaveCount(2);
    await expect(page.getByTestId(originalRowId!)).toBeVisible();
  } finally {
    await workspace.cleanup();
  }
});
