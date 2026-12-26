import { expect, test } from "../../app/e2e/support/fixtures";
import { openSettings } from "../../app/e2e/support/helpers/app";
import { openAttachmentMenu } from "../../app/e2e/support/helpers/composer";
import { seedMockAgentWorkspace } from "../../app/e2e/support/helpers/mock-agent";
import { getServerId } from "../../app/e2e/support/helpers/server-id";
import {
  checkComposerPills,
  checkDockedExplorer,
  checkWindowSkeleton,
} from "../../app/e2e/support/materials/smoke";
import { openMaterialWorkspace } from "../../app/e2e/support/materials/workspace";
import { mockMacMaterialBridge } from "./support/materials-bridge";

test.use({ e2eIncludeCodexTheme: true });

test.beforeEach(({ page }) => mockMacMaterialBridge(page));

test("composer pills stay above the floating composer (darwin)", ({ page }, testInfo) =>
  checkComposerPills(page, testInfo, "darwin"));

test("window skeleton floats the workspace panel (darwin)", ({ page }, testInfo) =>
  checkWindowSkeleton(page, testInfo, "darwin"));

test("docked Explorer mirrors the sidebar on the floor (darwin)", ({ page }, testInfo) =>
  checkDockedExplorer(page, testInfo, "darwin"));

// The stylesheet follows theme changes made while the App runs: picking a theme in Settings, and
// the system appearance changing under the System theme. Each step reads the floor and the
// floating panel against the theme the App renders with.
test("material stylesheet follows runtime theme changes (darwin)", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const lastPreference = () =>
    page.evaluate(() =>
      (window as unknown as { themePreferences: unknown[] }).themePreferences.at(-1),
    );
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-runtime-theme-",
    title: "Runtime theme",
    initialPrompt: "hello",
    featureValues: { mockAssistantResponse: "ok" },
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await openMaterialWorkspace(page, session);
    await page.evaluate(() =>
      localStorage.setItem("@paseo:app-settings", JSON.stringify({ theme: "dark" })),
    );
    await page.reload();
    await expect(page.getByTestId("message-input-root").filter({ visible: true })).toBeVisible({
      timeout: 60_000,
    });
    await openSettings(page);
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    const picker = page.getByRole("radiogroup", { name: "Theme" });
    await expect(picker).toBeVisible();
    // Scheme of each surface by luminance, and of the text the App renders.
    const schemes = () =>
      page.evaluate(() => {
        // Keep the one-pixel color probe off the screenshot compositor.
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const probe = canvas.getContext("2d", { willReadFrequently: true })!;
        const dark = (color: string) => {
          probe.clearRect(0, 0, 1, 1);
          probe.fillStyle = color;
          probe.fillRect(0, 0, 1, 1);
          const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
          return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? "dark" : "light";
        };
        const style = (selector: string) => {
          const el = document.querySelector(selector);
          return el ? getComputedStyle(el) : null;
        };
        const settings = '[data-material="settings"] > * > ';
        // The settings detail pane, or the workspace panel and its transcript.
        const settingsDetail = document.querySelector(`${settings}:last-child`);
        const detail = settingsDetail ?? document.querySelector('[data-material="panel"]');
        const textRoot =
          settingsDetail ?? document.querySelector('[data-testid="assistant-message"]');
        const walker = document.createTreeWalker(textRoot ?? document.body, NodeFilter.SHOW_TEXT);
        let text = "";
        for (let node = walker.nextNode(); node && !text; node = walker.nextNode()) {
          if (node.nodeValue?.trim() && node.parentElement) {
            text = getComputedStyle(node.parentElement).color;
          }
        }
        return {
          // Light text means the dark theme.
          text: dark(text) === "dark" ? "light" : "dark",
          floor: dark(style('[data-material="panel-frame"]')?.backgroundColor ?? ""),
          detail: dark(detail ? getComputedStyle(detail).backgroundColor : ""),
        };
      });
    const expectScheme = async (
      scheme: "light" | "dark",
      preference: "system" | "light" | "dark",
      step: string,
    ) => {
      await expect
        .poll(schemes, { message: step })
        .toEqual({ text: scheme, floor: scheme, detail: scheme });
      await expect.poll(lastPreference, { message: `${step} preference` }).toBe(preference);
      await page.screenshot({ path: testInfo.outputPath(`runtime-${step}.png`) });
    };
    await expectScheme("dark", "dark", "1-dark-on-light-system");
    // Vibrancy stays on: the floor lets the window material through.
    const floor = await page.evaluate(
      () =>
        getComputedStyle(document.querySelector('[data-material="panel-frame"]')!).backgroundColor,
    );
    expect(floor).toMatch(/\/\s*0?\.\d+\)$/);
    await picker.getByRole("radio", { name: "Light", exact: true }).click();
    await expectScheme("light", "light", "2-light");
    await picker.getByRole("radio", { name: "Dark", exact: true }).click();
    await expectScheme("dark", "dark", "3-dark-again");
    await picker.getByRole("radio", { name: "System", exact: true }).click();
    await expectScheme("light", "system", "4-system-light");
    await page.emulateMedia({ colorScheme: "dark" });
    // Upstream settings content does not refresh on an adaptive switch; read the workspace.
    await page.getByTestId("settings-back-to-workspace").click();
    await expect(page.getByTestId("message-input-root").filter({ visible: true })).toBeVisible();
    await expectScheme("dark", "system", "5-system-turns-dark");
  } finally {
    await session.cleanup();
  }
});

// Every surface follows the App theme, not the system appearance the page starts in. The material
// stylesheet mounts before the persisted theme is applied, so a mismatch is the case that breaks.
// Backgrounds are composited down to the system appearance's backdrop: the worst case for the
// translucent macOS surfaces, whose vibrancy would otherwise sample it.
test("material surfaces follow the App theme against the system appearance (darwin)", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-appearance-",
    title: "Appearance mismatch",
    initialPrompt: "Review the workspace",
    featureValues: { mockAssistantResponse: "Body text has to stay readable.\n\n".repeat(30) },
  });
  try {
    await session.client.waitForFinish(session.agentId, 30_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMaterialWorkspace(page, session);
    for (const [app, system] of [
      ["dark", "light"],
      ["light", "dark"],
      ["light", "light"],
      ["dark", "dark"],
    ] as const) {
      await page.emulateMedia({ colorScheme: system });
      await page.evaluate(
        (theme) =>
          localStorage.setItem(
            "@paseo:app-settings",
            JSON.stringify({ theme, chatDisplay: "full" }),
          ),
        app,
      );
      await page.reload();
      await expect(page.getByTestId("message-input-root").filter({ visible: true })).toBeVisible({
        timeout: 60_000,
      });
      await page.waitForFunction(() => document.querySelector("[data-material-styles]"));
      await page.getByRole("textbox", { name: "Message agent..." }).first().fill("Draft reply");
      await page.mouse.move(0, 0);
      await page.screenshot({ path: testInfo.outputPath(`app-${app}-system-${system}.png`) });
      const surfaces = {
        transcript: '[data-testid="assistant-message"]',
        sidebar: `[data-testid="sidebar-workspace-row-${getServerId()}:${session.workspaceId}"]`,
        header: '[data-material="header"]',
        composer: '[data-material="composer"] [role="textbox"]',
      };
      const measure = (targets: Record<string, string>) =>
        page.evaluate(
          ({ selectors, backdrop }) => {
            type Rgba = [number, number, number, number];
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const probe = canvas.getContext("2d", { willReadFrequently: true })!;
            const parse = (color: string): Rgba => {
              probe.clearRect(0, 0, 1, 1);
              probe.fillStyle = color;
              probe.fillRect(0, 0, 1, 1);
              const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
              return [r, g, b, a / 255];
            };
            const over = (top: Rgba, bottom: Rgba): Rgba => [
              top[0] * top[3] + bottom[0] * (1 - top[3]),
              top[1] * top[3] + bottom[1] * (1 - top[3]),
              top[2] * top[3] + bottom[2] * (1 - top[3]),
              1,
            ];
            const luminance = ([r, g, b]: Rgba) =>
              [r, g, b]
                .map((channel) => {
                  const value = channel / 255;
                  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
                })
                .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
            const textOf = (root: Element) => {
              const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (node.nodeValue?.trim() && node.parentElement?.checkVisibility()) {
                  return node.parentElement;
                }
              }
              return root;
            };
            const result: Record<string, number> = {};
            for (const [name, selector] of Object.entries(selectors)) {
              const root = Array.from(document.querySelectorAll(selector)).find((el) =>
                el.checkVisibility(),
              );
              if (!root) continue;
              const text = root instanceof HTMLTextAreaElement ? root : textOf(root);
              const layers: Rgba[] = [];
              for (let node: Element | null = text; node; node = node.parentElement) {
                const color = parse(getComputedStyle(node).backgroundColor);
                if (color[3] > 0) layers.push(color);
                if (color[3] === 1) break;
              }
              const background = layers.reduceRight<Rgba>(
                (below, layer) => over(layer, below),
                parse(backdrop),
              );
              const foreground = over(parse(getComputedStyle(text).color), background);
              const [lighter, darker] = [luminance(foreground), luminance(background)].sort(
                (a, b) => b - a,
              );
              result[name] = Math.round(((lighter + 0.05) / (darker + 0.05)) * 10) / 10;
            }
            return result;
          },
          { selectors: targets, backdrop: system === "light" ? "#ffffff" : "#000000" },
        );
      const contrast = await measure(surfaces);
      await openAttachmentMenu(page);
      Object.assign(contrast, await measure({ menu: '[data-material="menu"] [role="menuitem"]' }));
      await page.keyboard.press("Escape");
      expect(Object.keys(contrast).sort()).toEqual([
        "composer",
        "header",
        "menu",
        "sidebar",
        "transcript",
      ]);
      for (const [surface, ratio] of Object.entries(contrast)) {
        expect(ratio, `${surface} (App ${app}, system ${system})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  } finally {
    await session.cleanup();
  }
});
