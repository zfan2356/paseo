import { expect, test } from "../support/fixtures";
import { openAgentRoute } from "../support/helpers/mock-agent";
import { installDaemonWebSocketGate } from "../support/helpers/daemon-websocket-gate";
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

test("side chat retains its focused draft and IME composition while reconnecting", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const gate = await installDaemonWebSocketGate(page);
  const subscriptionErrors: string[] = [];
  page.on("console", (entry) => {
    if (entry.type() === "error" && entry.text().includes("Subscription failed")) {
      subscriptionErrors.push(entry.text());
    }
  });
  const workspace = await seedWorkspace({ repoPrefix: "side-chat-draft-" });
  try {
    const parent = await workspace.client.createAgent({
      provider: "codex",
      cwd: workspace.repoPath,
      workspaceId: workspace.workspaceId,
      title: "Side chat draft parent",
      model: "auto/gpt-6.1-sol",
      modeId: "full-access",
      initialPrompt: "Reply with exactly READY. Do not use tools.",
    });
    expect((await workspace.client.waitForFinish(parent.id, 90_000)).status).toBe("idle");
    await openAgentRoute(page, { workspaceId: workspace.workspaceId, agentId: parent.id });
    const mainComposer = page.getByRole("textbox", { name: "Message agent..." });
    await mainComposer.fill("Unsent main draft");
    await page.getByTestId("workspace-toggle-side-chat").click();
    await page.getByTestId("side-chat-new").click();
    const panel = page.getByTestId("side-chat-panel");
    const composer = panel.getByRole("textbox", { name: "Message agent..." });
    await expect(composer).toBeEditable({ timeout: 30_000 });
    await composer.fill("Unsent side draft: ");
    await composer.evaluate((element) => element.setAttribute("data-draft-editor", "original"));
    const cdp = await page.context().newCDPSession(page);
    const candidate = "还没发送";
    await cdp.send("Input.imeSetComposition", {
      text: candidate,
      selectionStart: candidate.length,
      selectionEnd: candidate.length,
    });
    await expect(composer).toHaveValue(`Unsent side draft: ${candidate}`);

    const reconnecting = panel.getByTestId("side-chat-reconnecting");
    await gate.drop();
    await gate.waitForBlockedConnection();
    gate.holdNextClientRequest("agent.side_question.ask.request");
    gate.restore();
    await gate.waitForHeldClientRequest();
    await expect(reconnecting).toBeVisible();
    await expect(composer).toBeVisible();
    await expect(composer).toHaveAttribute("data-draft-editor", "original");
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(`Unsent side draft: ${candidate}`);
    gate.releaseHeldClientRequest();
    await expect(reconnecting).toHaveCount(0);
    await expect(panel.getByTestId("side-chat-reconnect-error")).toHaveCount(0);
    await expect(composer).toHaveAttribute("data-draft-editor", "original");
    await cdp.send("Input.insertText", { text: candidate });
    await expect(composer).toHaveValue(`Unsent side draft: ${candidate}`);
    await composer.press("End");
    await composer.pressSequentially(" continues");
    const draft = `Unsent side draft: ${candidate} continues`;
    await expect(composer).toHaveValue(draft);
    await expect(page.getByRole("textbox", { name: "Message agent..." }).first()).toHaveValue(
      "Unsent main draft",
    );
    const history = await workspace.client.listAgentSideChats(parent.id);
    expect(history.sideChats).toHaveLength(1);
    const sideAgentId = history.sideChats![0]!.sideAgentId;
    await expect
      .poll(() => gate.getClientRequests("agent.queue.sync.request"))
      .toContainEqual(expect.objectContaining({ args: { agentId: sideAgentId } }));
    await page.getByTestId("side-chat-back").click();
    await page.getByTestId(`side-chat-history-${sideAgentId}`).click();
    await expect(composer).toHaveValue(draft);
    await page.reload();
    await page.getByTestId(`side-chat-history-${sideAgentId}`).click();
    await expect(composer).toHaveValue(draft);
    expect(subscriptionErrors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath("side-chat-draft-restored.png") });
  } finally {
    gate.restore();
    await workspace.cleanup();
  }
});
