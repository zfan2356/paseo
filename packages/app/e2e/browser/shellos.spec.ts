import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect } from "../support/fixtures";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";

test.use({
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/145.0 Safari/537.36",
  e2eDaemonEnvironment: async ({ browserName }, provide) => {
    const home = await mkdtemp(path.join(tmpdir(), `shellos-${browserName}-`));
    try {
      await mkdir(path.join(home, "example"));
      await writeFile(path.join(home, "example", "sample.py"), "print(42)");
      await provide({ HOME: home, SHELL: "/bin/bash", PS1: "shell $ " });
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  },
});

test("ShellOS owns its shortcuts, restores the same shells and isolates the active pane", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const client = await connectDaemonClient<DaemonClient>({ clientIdPrefix: "shellos-e2e" });
  const plugin = path.resolve(__dirname, "../../../..", "plugins/shellos");
  const tabs = page.locator('[data-testid^="shellos-tab-"]');
  const panes = page.locator('[data-testid^="shellos-pane-"]:visible');
  const terminal = page.getByTestId("terminal-surface").filter({ visible: true });
  const ids = async () =>
    (await client.listTerminals()).terminals.filter((t) => t.name.startsWith("ShellOS-"));
  const text = async (id: string) =>
    (await client.captureTerminal(id, { stripAnsi: true })).lines.join("\n");
  const type = async (command: string) => {
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
  };
  try {
    await client.patchDaemonConfig({ pluginsEnabled: true });
    await client.installDirectoryPlugin(plugin);
    await page.goto("/");
    await approveClientPluginsInUi(page, ["shellos"]);
    const entry = page.getByRole("button", { name: "ShellOS", exact: true });
    await entry.click({ timeout: 12000 });
    await expect(page.getByTestId("shellos-screen")).toBeVisible();
    await expect(terminal).toBeVisible();
    await expect(terminal.locator("textarea")).toBeFocused();
    await expect(tabs).toHaveCount(1);
    const first = (await ids())[0]!;
    await type("cd example && export PROOF=preserved && ls");
    await expect.poll(() => text(first.id)).toContain("sample.py");
    await type("tode .");
    await expect(page.getByText("请在 Paseo 桌面端打开内嵌 Tode。")).toBeVisible();
    await expect(page.locator("webview")).toHaveCount(0);
    await page.getByRole("button", { name: "收起提示" }).click();
    await tabs.first().click();
    await expect(terminal.locator("textarea")).toBeFocused();
    await terminal.evaluate((node) => node.setAttribute("data-original-pty", "true"));
    await page.keyboard.press("Meta+t");
    await expect(tabs).toHaveCount(2);
    await expect(terminal.locator("textarea")).toBeFocused();
    const second = (await ids()).find((t) => t.id !== first.id)!;
    expect(second.cwd).toBe(first.cwd);
    await type("echo ${PROOF:-independent}-shell");
    await expect.poll(() => text(second.id)).toContain("independent-shell");
    await page.keyboard.press("Alt+1");
    await expect(page.getByTestId(`shellos-pane-${first.id}`)).toBeVisible();
    await expect(terminal).toHaveAttribute("data-original-pty", "true");
    await expect(terminal.locator("textarea")).toBeFocused();
    await page.keyboard.press("Meta+Shift+ArrowRight");
    await expect(page.getByTestId(`shellos-pane-${second.id}`).locator("textarea")).toBeFocused();
    await page.keyboard.press("Meta+Shift+ArrowLeft");
    await expect(page.getByTestId(`shellos-pane-${first.id}`).locator("textarea")).toBeFocused();
    await page.keyboard.press("Meta+Alt+t");
    await expect(tabs).toHaveCount(3);
    await expect
      .poll(async () => (await ids()).filter((t) => t.cwd?.endsWith("/example")).length)
      .toBe(1);
    await expect(terminal.locator("textarea")).toBeFocused();
    await terminal.evaluate((node) => node.setAttribute("data-kept-in-split", "true"));
    await page.keyboard.press("Meta+d");
    await expect(panes).toHaveCount(2);
    await expect(tabs).toHaveCount(3);
    await page.keyboard.press("Meta+ArrowLeft");
    await expect(panes.first().locator("textarea")).toBeFocused();
    await expect(panes.first().getByTestId("terminal-surface")).toHaveAttribute(
      "data-kept-in-split",
      "true",
    );
    const leftId = (await panes.first().getAttribute("data-testid"))!.slice("shellos-pane-".length);
    await type("pwd && ls");
    await expect.poll(() => text(leftId)).toContain("sample.py");
    await page.screenshot({ path: test.info().outputPath("shellos-split.png") });
    await page.keyboard.press("Meta+Shift+d");
    await expect(panes).toHaveCount(3);
    await expect(panes.nth(1).locator("textarea")).toBeFocused();
    await page.keyboard.press("Meta+ArrowUp");
    await expect(panes.first().locator("textarea")).toBeFocused();
    await page.keyboard.press("Meta+ArrowDown");
    await expect(panes.nth(1).locator("textarea")).toBeFocused();
    await type("exit");
    await expect(panes).toHaveCount(2);
    await page.reload();
    await expect(panes).toHaveCount(2);
    await expect(panes.first().locator("textarea")).toBeFocused();
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.keyboard.press("Meta+w");
    await expect(panes.first().locator("textarea")).toBeFocused();
    page.once("dialog", (dialog) => dialog.accept());
    await page.keyboard.press("Meta+w");
    await expect(panes).toHaveCount(1);
    await page.keyboard.press("Alt+1");
    await expect(page.getByTestId(`shellos-pane-${first.id}`)).toBeVisible();
    await page.getByTestId("plugin-surface-close").click();
    await expect(page.getByTestId("shellos-screen")).toBeHidden();
    await page.keyboard.press("Meta+t");
    await entry.click({ timeout: 12000 });
    await expect(page.getByTestId(`shellos-pane-${first.id}`)).toBeVisible();
    await expect(terminal.locator("textarea")).toBeFocused();
    await type("echo $PROOF-after-return");
    await expect.poll(() => text(first.id)).toContain("preserved-after-return");
    await expect(tabs).toHaveCount(3);
    await page.reload();
    await expect(page.getByTestId("shellos-screen")).toBeVisible();
    await expect(tabs).toHaveCount(3);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("shellos-new")).toBeVisible();
    await expect(terminal).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("shellos-compact.png") });
    expect(await ids()).toHaveLength(3);
  } finally {
    await client.removePlugin("shellos").catch(() => {});
    await client.close();
  }
});
