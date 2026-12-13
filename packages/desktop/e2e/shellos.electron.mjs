import { mkdir, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { WebSocket } from "ws";

const require = createRequire(import.meta.url);
const { smokePackagedDesktopApp } = require("./packaged-app-smoke.js");
const filename = fileURLToPath(import.meta.url);
const plugin = path.resolve(path.dirname(filename), "../../../plugins/shellos");

// Shared by the packaged app journey and the two-daemon development check.
export async function verifyShellOS(page, folder) {
  const surface = page.getByTestId("terminal-surface").filter({ visible: true });
  const input = surface.locator("textarea");
  const guest = page.locator('[data-shellos-editor][aria-hidden="false"] webview');
  const invoke = async (text) => {
    await expect(input).toBeFocused({ timeout: 15000 });
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect(guest).toBeVisible({ timeout: 30000 });
  };
  const send = (keyCode, modifiers) =>
    guest.evaluate(
      async (view, key) => {
        view.focus();
        await view.sendInputEvent({ type: "keyDown", ...key });
        await view.sendInputEvent({ type: "keyUp", ...key });
      },
      { keyCode, modifiers },
    );
  await expect(input).toBeFocused({ timeout: 30000 });
  await surface.evaluate((node) => node.setAttribute("data-original-shell", "true"));
  await invoke("tode .");
  const identity = () =>
    guest.evaluate(async (view) => ({
      id: view.getWebContentsId(),
      started: await view.executeJavaScript("performance.timeOrigin"),
    }));
  await expect
    .poll(
      () =>
        guest.evaluate((view) =>
          view.executeJavaScript(`({
    workbench: !!document.querySelector('.monaco-workbench'),
    folder:new URL(location.href).searchParams.get('folder'),
    secure:isSecureContext,
    node:typeof require,
    login:!!document.querySelector('.login-form')
  })`),
        ),
      { timeout: 30000 },
    )
    .toEqual({ workbench: true, folder, secure: true, node: "undefined", login: false });
  const original = await identity();
  await send("T", ["meta"]);
  await expect(page.locator('[data-testid^="shellos-tab-"]')).toHaveCount(2);
  await expect(input).toBeFocused();
  await page.keyboard.press("Alt+1");
  await expect(surface).toHaveAttribute("data-original-shell", "true");
  await invoke("tode .");
  expect(await identity()).toEqual(original);
  await send("Q", ["control", "shift"]);
  await expect(guest).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(surface).toHaveAttribute("data-original-shell", "true");
}

if (process.argv[1] === filename) {
  const installation = process.env.PASEO_TEST_TODE_CODE_SERVER;
  if (!installation || !path.isAbsolute(installation))
    throw new Error(
      "Set PASEO_TEST_TODE_CODE_SERVER to the directory containing versioned code-server builds",
    );
  await smokePackagedDesktopApp({
    appPath: process.argv[2] || "/Applications/Paseo.app",
    async verifyRenderer(page) {
      const { home, listen } = await page.evaluate(() =>
        window.paseoDesktop.invoke("desktop_daemon_status"),
      );
      const root = path.join(home, ".local/share/tode");
      // Only the executable tree is shared. The app uses a disposable HOME,
      // fresh settings and no personal extensions, history or credentials.
      await mkdir(path.join(root, "vscode/user-data"), { recursive: true });
      await mkdir(path.join(root, "vscode/extensions"));
      await symlink(installation, path.join(root, "code-server"), "dir");
      await mkdir(path.join(home, "example"));
      await writeFile(path.join(home, "example/README.md"), "ShellOS\n");
      const client = new DaemonClient({
        url: `ws://${listen}/ws`,
        clientId: "shellos-packaged-smoke",
        webSocketFactory: (url, options) =>
          new WebSocket(url, options?.protocols, { headers: options?.headers }),
      });
      try {
        await client.connect();
        await client.patchDaemonConfig({ pluginsEnabled: true });
        await client.installDirectoryPlugin(plugin);
        await page.evaluate(() =>
          localStorage.setItem("@paseo:onboarding", JSON.stringify({ completedAt: "1970-01-01" })),
        );
        await page.reload();
        const entry = page.getByRole("button", { name: "ShellOS", exact: true });
        const allow = page.getByTestId("plugin-execution-approval-allow");
        for (let n = 0; n < 3; n++) {
          await expect(allow.or(entry).first()).toBeVisible({ timeout: 30000 });
          if (!(await allow.isVisible())) break;
          const name = page.getByTestId("plugin-execution-approval-plugin");
          const title = await name.innerText();
          expect(title).toMatch(/shellos|codex-theme/i);
          await allow.click();
          await expect(name).not.toHaveText(title);
        }
        await entry.click();
        const input = page.getByTestId("terminal-surface").locator("textarea");
        await expect(input).toBeFocused({ timeout: 30000 });
        await page.keyboard.type("cd example && ls");
        await page.keyboard.press("Enter");
        await verifyShellOS(page, path.join(home, "example"));
      } finally {
        await client.removePlugin("shellos").catch(() => {});
        await client.close();
      }
    },
  });
}
