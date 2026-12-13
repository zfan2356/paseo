import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "../support/fixtures";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";

const lines = Array.from({ length: 180 }, (_, i) => `sample-${i + 1} text`);
lines[5] = "复制中文";
lines[6] = "    indented → text";
const original = lines.join("\n") + "\n";
const multiLine = lines.slice(5, 7).join("\n") + "\n";

test.use({
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/145.0 Safari/537.36",
  e2eDaemonEnvironment: async ({ browserName }, provide) => {
    const home = await mkdtemp(path.join(tmpdir(), `shellos-vim-${browserName}-`));
    try {
      await writeFile(path.join(home, "scroll.txt"), original);
      // Reproduce a vimrc that leaves mouse selection and scrollback to the terminal.
      await writeFile(
        path.join(home, ".vimrc"),
        'set nocompatible noswapfile viminfo= nonumber mouse=\nlet &t_ti = ""\nlet &t_te = ""\nlet &t_ts = ""\n',
      );
      await provide({ HOME: home, SHELL: "/bin/bash", PS1: "shell $ " });
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  },
});

test("ShellOS Vim scrolls the file and copies Visual selections through the clipboard", async ({
  page,
  context,
  e2eDaemonEnvironment,
}) => {
  const probe = spawnSync("vim", [
    "-Nu",
    "NONE",
    "-i",
    "NONE",
    "-es",
    "-c",
    "if !exists('*getregion') || !exists('*echoraw') | cquit | endif",
    "-c",
    "quit",
  ]);
  test.skip(probe.status !== 0, "Requires Vim with getregion() and echoraw()");
  const client = await connectDaemonClient<DaemonClient>({ clientIdPrefix: "shellos-vim" });
  const pane = page.getByTestId("terminal-surface").filter({ visible: true });
  const firstLine = () =>
    page.evaluate(() => {
      const buffer = window.__paseoTerminal!.buffer.active;
      return buffer.getLine(buffer.viewportY)?.translateToString(true);
    });
  const copy = async (expected: string) => {
    await page.keyboard.press("Meta+c");
    await expect
      .poll(() =>
        page.evaluate(async (text) => (await navigator.clipboard.readText()) === text, expected),
      )
      .toBe(true);
  };
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await client.patchDaemonConfig({ pluginsEnabled: true });
    await client.installDirectoryPlugin(path.resolve(__dirname, "../../../..", "plugins/shellos"));
    await page.goto("/");
    await approveClientPluginsInUi(page, ["shellos"]);
    await page.getByRole("button", { name: "ShellOS", exact: true }).click();
    await expect(pane.locator("textarea")).toBeFocused();
    const home = e2eDaemonEnvironment.HOME;
    await page.keyboard.type("vim -n scroll.txt");
    await page.keyboard.press("Enter");
    await expect.poll(firstLine).toBe(lines[0]);
    const grid = await pane.locator(".xterm-screen").evaluate((screen) => {
      const { x, y, width, height } = screen.getBoundingClientRect();
      const { cols, rows } = window.__paseoTerminal!;
      return { x, y, cell: width / cols, line: height / rows };
    });
    const x = grid.x + grid.cell * 0.4;
    const y = grid.y + grid.line * 1.5;
    await page.mouse.move(x + grid.cell * 5, y);
    await page.mouse.wheel(0, 100);
    await expect.poll(async () => lines.indexOf((await firstLine()) ?? "")).toBeGreaterThan(0);
    await page.mouse.wheel(0, -100);
    await expect.poll(firstLine).toBe(lines[0]);
    await expect(page.locator('[data-testid^="shellos-tab-"]').first()).toContainText(
      "Vim · scroll.txt",
    );
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + grid.cell * 7, y, { steps: 7 });
    await page.mouse.up();
    await copy("sample-2");
    await page.keyboard.press("Escape");
    await page.keyboard.type("6ggVj");
    await copy(multiLine);
    await page.keyboard.press("Escape");
    await page.keyboard.type("Go");
    // Cmd+C without a selection must not insert a literal function key.
    await page.keyboard.press("Meta+c");
    await page.keyboard.press("ControlOrMeta+v");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":wq");
    await page.keyboard.press("Enter");
    const file = path.join(home, "scroll.txt");
    await expect.poll(() => readFile(file, "utf8")).toBe(original + multiLine + "\n");
    await expect
      .poll(() => page.evaluate(() => window.__paseoTerminal!.buffer.active.type))
      .toBe("normal");
    await expect(page.locator('[data-testid^="shellos-tab-"]').first()).not.toContainText("Vim · ");
    await page.keyboard.type("echo ready > waiting && sleep 30");
    await page.keyboard.press("Enter");
    await expect
      .poll(() => readFile(path.join(home, "waiting"), "utf8").catch(() => ""))
      .toBe("ready\n");
    await page.keyboard.press("Control+c");
    await page.keyboard.type("echo shell-ok > after-vim");
    await page.keyboard.press("Enter");
    await expect
      .poll(() => readFile(path.join(home, "after-vim"), "utf8").catch(() => ""))
      .toBe("shell-ok\n");
  } finally {
    await client.removePlugin("shellos").catch(() => {});
    await client.close();
  }
});
