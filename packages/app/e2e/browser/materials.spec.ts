import { getServerId } from "../support/helpers/server-id";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";
import { openAttachmentMenu } from "../support/helpers/composer";
import { openChangesPanel } from "../support/helpers/workspace-tabs";
import { openSettingsSection } from "../support/helpers/settings";
import {
  checkComposerPills,
  checkDockedExplorer,
  checkWindowSkeleton,
} from "../support/materials/smoke";
import { openMaterialWorkspace } from "../support/materials/workspace";

test.use({ e2eIncludeCodexTheme: true });

async function expectCompactHeaderGlyphs(page: Page) {
  const menu = page.getByRole("button", { name: "Open menu", exact: true });
  const switcher = page.getByTestId("workspace-tab-switcher-trigger");
  await expect(menu).toBeVisible();
  await expect(switcher).toBeVisible();
  const lines = await menu.locator("div:empty").evaluateAll(
    (nodes) =>
      nodes.filter((node) => {
        const box = node.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          getComputedStyle(node).backgroundColor !== "rgba(0, 0, 0, 0)"
        );
      }).length,
  );
  expect(lines).toBe(3);
  const outline = switcher.locator("svg rect");
  await expect(outline).toBeVisible();
  await expect(outline).toHaveCSS("stroke", /^rgb\(/);
  await expect(outline).toHaveCSS("stroke-width", /^[1-9]/);
  await expect(switcher.getByText(/^\d+\+?$/)).toBeVisible();
}

for (const scenario of [
  {
    theme: "codex",
    system: "light",
    background: "rgb(23, 30, 27)",
    foreground: "rgb(250, 250, 250)",
  },
  {
    theme: "light",
    system: "dark",
    background: "rgb(247, 249, 246)",
    foreground: "rgb(26, 26, 30)",
  },
] as const) {
  test(`materials follow saved ${scenario.theme} on a ${scenario.system} system`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scenario.system });
    await page.addInitScript((theme) => {
      localStorage.setItem("@paseo:app-settings", JSON.stringify({ theme }));
    }, scenario.theme);
    const session = await seedMockAgentWorkspace({
      repoPrefix: "material-theme-",
      title: "Readable theme",
      initialPrompt: "Check the theme.",
      featureValues: { mockAssistantResponse: "The conversation remains readable." },
    });
    try {
      await session.client.waitForFinish(session.agentId, 30_000);
      await openMaterialWorkspace(page, session);
      await expect(page.getByTestId("message-input-root")).toBeVisible();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator('[data-material="transcript"]:visible')).toHaveCSS(
          "background-color",
          scenario.background,
        );
        await expect(
          page.getByText("The conversation remains readable.", { exact: true }),
        ).toHaveCSS("color", scenario.foreground);
        if (width === 390) await expectCompactHeaderGlyphs(page);
        await page.screenshot({ path: testInfo.outputPath(`saved-theme-${width}.png`) });
      }
    } finally {
      await session.cleanup();
    }
  });
}

test("materials follow theme changes without reloading", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings");
  await approveClientPluginsInUi(page, ["codex-theme"]);
  await openSettingsSection(page, "appearance");
  const window = page.getByTestId("wide-shell");
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await expect(window).toHaveCSS("background-color", "rgb(247, 249, 246)");

  await page.getByRole("radio", { name: "Codex", exact: true }).click();
  await expect(window).toHaveCSS("background-color", "rgb(23, 30, 27)");
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  await expect(window).toHaveCSS("background-color", "rgb(247, 249, 246)");

  await page.getByRole("radio", { name: "System", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(window).toHaveCSS("background-color", "rgb(23, 30, 27)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(window).toHaveCSS("background-color", "rgb(247, 249, 246)");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
  await expect(page.locator("style[data-material-styles]")).toHaveCount(1);
});

// Real renderer/daemon coverage and raw scroll samples for default materials.
test("default material evidence", async ({ page }, testInfo) => {
  test.skip(process.env.E2E_PERFORMANCE !== "1", "Explicit visual/performance evidence capture");
  test.setTimeout(480_000);
  const { mkdir, writeFile, readFile } = await import("node:fs/promises");
  const out = testInfo.outputPath("materials") + "/";
  await mkdir(out, { recursive: true });
  const browser = page.context().browser();
  if (!browser) throw new Error("Chromium is required for material evidence");
  const browserCdp = await browser.newBrowserCDPSession();
  const { gpu } = await browserCdp.send("SystemInfo.getInfo");
  expect(gpu.featureStatus?.gpu_compositing).toBe("enabled");
  const os = await import("node:os");
  await writeFile(
    `${out}environment.json`,
    JSON.stringify(
      {
        os: os.platform(),
        release: os.release(),
        arch: os.arch(),
        cpu: os.cpus()[0].model,
        logicalCpus: os.cpus().length,
        browser: browser.version(),
        gpu,
      },
      null,
      2,
    ),
  );
  await browserCdp.detach();
  const wallpaper = await readFile("../../docs/qa-evidence/materials/wallpaper.svg", "utf8");
  await page.route("https://material-study.test/wallpaper.svg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: wallpaper }),
  );
  const source = Array.from(
    { length: 18 },
    (_, index) =>
      `## ${index + 1}. A quieter place to work\n\nReview the coastal illustration and the next set of changes. Keep the colors, typography and spacing consistent across the workspace.\n\n![Coastal illustration](https://material-study.test/wallpaper.svg)\n\nThe warm sky and cool water stay distinct. **Preserve the contrast** as the content moves beneath the controls.\n\n| Detail | Direction |\n| --- | --- |\n| Palette | Teal, amber, slate |\n| Composition | Space to read and act |\n\n`,
  ).join("\n\n");
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-study-",
    title: "Refine workspace surfaces",
    initialPrompt: "Review the workspace surfaces and explain the implementation.",
    featureValues: { mockAssistantResponse: source },
  });
  try {
    await session.client.waitForFinish(session.agentId, 30_000);
    await openMaterialWorkspace(page, session);
    const paintEvidence = [];
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(
        (theme) =>
          localStorage.setItem(
            "@paseo:app-settings",
            JSON.stringify({ theme, chatDisplay: "full" }),
          ),
        scheme,
      );
      await page.reload();
      await expect(page.getByTestId("message-input-root")).toBeVisible({ timeout: 60_000 });
      await page.waitForFunction(() => document.querySelector("[data-material-styles]"));
      const input = page.getByRole("textbox", { name: "Message agent..." }).first();
      await input.fill("Keep the transcript crisp; soften only the floating surfaces.");
      await input.blur();
      await page.addStyleTag({
        content: `body { isolation: isolate; background: transparent; } body::before { content: ""; position: fixed; inset: -40px; z-index: -1; filter: blur(32px); background: url("data:image/svg+xml;base64,${Buffer.from(wallpaper).toString("base64")}") left center / cover fixed; }`,
      });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForTimeout(500);
        const scroll = page.getByTestId("agent-chat-scroll").filter({ visible: true });
        await scroll.hover();
        await page.mouse.wheel(0, -1400);
        await page.waitForTimeout(400);
        await scroll.evaluate((el) => {
          el.scrollTop = el.scrollHeight * 0.45 + 60;
        });
        await page.waitForTimeout(400);
        const jump = page.getByTestId("scroll-to-bottom-button").filter({ visible: true });
        await expect(jump).toBeVisible();
        await jump.click({ trial: true });
        const jumpBounds = await jump.boundingBox();
        const composerBounds = await page
          .locator('[data-material="composer"]:visible')
          .first()
          .boundingBox();
        if (!jumpBounds || !composerBounds) throw new Error("Missing timeline controls");
        expect(jumpBounds.y + jumpBounds.height).toBeLessThan(composerBounds.y);
        const scrollTop = await scroll.evaluate((el) => el.scrollTop);
        const capture = async (scene: string) => {
          for (const mode of ["default"]) {
            await page.waitForTimeout(350);
            await scroll.evaluate((el, top) => {
              el.scrollTop = top;
            }, scrollTop);
            const blur = await page
              .locator('[data-material="composer"]:visible')
              .first()
              .evaluate((el) => getComputedStyle(el).backdropFilter);
            expect(blur).toBe("blur(20px) saturate(1.3)");
            if (scene === "conversation" && width === 1440 && mode === "default") {
              const overlap = await page.evaluate(() => {
                const rectangles = Array.from(
                  document.querySelectorAll('[data-testid="agent-chat-scroll"] img'),
                ).map((image) => image.getBoundingClientRect());
                const matches = [];
                for (const role of ["chrome", "composer"]) {
                  const surface = document
                    .querySelector(`[data-material="${role}"]`)
                    ?.getBoundingClientRect();
                  matches.push(
                    Boolean(
                      surface &&
                      rectangles.some(
                        (rect) =>
                          Math.min(rect.bottom, surface.bottom) - Math.max(rect.top, surface.top) >
                          15,
                      ),
                    ),
                  );
                }
                return matches;
              });
              expect(overlap).toEqual([true, true]);
            }
            if (width === 1440 && mode === "default") {
              const roles =
                scene === "conversation" ? ["chrome", "composer", "secondary", "banner"] : [scene];
              for (const role of roles) {
                const surface = page.locator(`[data-material="${role}"]:visible`).first();
                if (await surface.count())
                  await captureSurface(page, surface, `${out}detail-${scheme}-${role}-${mode}.png`);
              }
            }
            await page.screenshot({ path: `${out}${scheme}-${width}-${scene}-${mode}.png` });
          }
        };
        await capture("conversation");

        paintEvidence.push({
          scheme,
          width,
          ancestors: await page
            .locator('[data-material="composer"]:visible')
            .first()
            .evaluate((element) => {
              const rows = [];
              for (let node: Element | null = element; node; node = node.parentElement) {
                const css = getComputedStyle(node);
                rows.push({
                  tag: node.tagName,
                  material: node.getAttribute("data-material"),
                  background: css.backgroundColor,
                  opacity: css.opacity,
                  filter: css.filter,
                  backdropFilter: css.backdropFilter,
                  isolation: css.isolation,
                  mask: css.maskImage,
                  willChange: css.willChange,
                  contain: css.contain,
                });
              }
              return rows;
            }),
        });
        await openAttachmentMenu(page);
        await page.waitForTimeout(500);
        await capture("menu");
        await page.keyboard.press("Escape");
        await page.mouse.click(width - 25, 220);
        await page.keyboard.press("Shift+?");
        await expect(page.getByTestId("keyboard-shortcuts-dialog")).toBeVisible();
        await page.waitForTimeout(500);
        await capture("dialog");
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: scheme },
            { name: "prefers-reduced-transparency", value: "reduce" },
          ],
        });
        expect(
          await page.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches),
        ).toBe(true);
        await expect(page.locator('[data-material="composer"]:visible').first()).toHaveCSS(
          "backdrop-filter",
          "none",
        );
        await expect(
          page.locator('[data-material="dialog"]:visible, [data-material="sheet"]:visible').first(),
        ).toHaveCSS("backdrop-filter", "none");
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${out}${scheme}-${width}-reduced-transparency.png` });
        await cdp.send("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-color-scheme", value: scheme }],
        });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("keyboard-shortcuts-dialog")).toBeHidden();
        await cdp.detach();
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(350);
        await jump.click();
        await expect(jump).toHaveCount(0);
        await expect
          .poll(() =>
            scroll.evaluate((el) => Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop)),
          )
          .toBeLessThan(2);
      }
    }
    await writeFile(`${out}paint.json`, JSON.stringify(paintEvidence, null, 2));
    await page.setViewportSize({ width: 1440, height: 1000 });
    const perf = [];
    for (const strength of ["default"]) {
      for (let trial = 0; trial < 3; trial++) {
        for (const blur of trial % 2 ? [true, false] : [false, true]) {
          const override = blur
            ? null
            : await page.addStyleTag({
                content: "[data-material] { backdrop-filter: none !important; }",
              });
          const feed = page.getByTestId("agent-chat-scroll").filter({ visible: true });
          await feed.hover();
          await page.mouse.wheel(0, -400);
          await page.waitForTimeout(200);
          const sample = await page
            .getByTestId("agent-chat-scroll")
            .filter({ visible: true })
            .evaluate(async (element) => {
              const frames: number[] = [];
              const writes: number[] = [];
              const positions: number[] = [];
              const composer = document.querySelector('[data-material="composer"]');
              const effectiveFilter = composer
                ? getComputedStyle(composer).backdropFilter
                : "missing";
              element.scrollTop = element.scrollHeight * 0.3;
              let previous = await new Promise<number>(requestAnimationFrame);
              for (let i = 0; i < 180; i++) {
                const now = await new Promise<number>(requestAnimationFrame);
                positions.push(element.scrollTop);
                const start = performance.now();
                element.scrollTop += i < 90 ? 12 : -12;
                writes.push(performance.now() - start);
                if (i >= 30) frames.push(now - previous);
                previous = now;
              }
              return {
                frames,
                writes,
                positions,
                effectiveFilter,
                scrollHeight: element.scrollHeight,
                viewportHeight: element.clientHeight,
                nodes: document.querySelectorAll("*").length,
              };
            });
          expect(new Set(sample.positions).size).toBeGreaterThan(60);
          expect(sample.effectiveFilter.startsWith("blur(")).toBe(blur);
          perf.push({ strength, trial, blur, ...sample });
          await override?.evaluate((element) => element.parentNode?.removeChild(element));
        }
      }
    }
    await writeFile(
      `${out}frames.json`,
      JSON.stringify(
        {
          browser: page.context().browser()?.version(),
          viewport: { width: 1440, height: 1000 },
          sections: 18,
          characters: source.length,
          samples: perf,
        },
        null,
        2,
      ),
    );

    await testInfo.attach("materials", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  } finally {
    await session.cleanup();
  }
});

test("floating inventory captures", async ({ page }, testInfo) => {
  test.skip(process.env.E2E_PERFORMANCE !== "1", "Explicit visual evidence capture");
  test.setTimeout(180_000);
  page.setDefaultTimeout(12_000);
  const { writeFile, readFile } = await import("node:fs/promises");
  const out = testInfo.outputPath("materials") + "/";
  await (await import("node:fs/promises")).mkdir(out, { recursive: true });
  const wallpaper = await readFile("../../docs/qa-evidence/materials/wallpaper.svg", "utf8");
  await page.route("https://material-study.test/wallpaper.svg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: wallpaper }),
  );
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "floating-study-",
    title: "Surface inventory",
    initialPrompt: "Show the coastal study",
    featureValues: {
      mockAssistantResponse:
        "# Coastal study\n\n![Coast](https://material-study.test/wallpaper.svg)\n\nKeep temporary controls distinct from the work beneath them.",
    },
  });
  await writeFile(session.cwd + "/material-notes.md", "Coastal study notes\n");
  try {
    await session.client.waitForFinish(session.agentId, 30_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openMaterialWorkspace(page, session);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(
        (value) =>
          localStorage.setItem(
            "@paseo:app-settings",
            JSON.stringify({ theme: value, chatDisplay: "full" }),
          ),
        theme,
      );
      await page.reload();
      await expect(page.getByTestId("message-input-root")).toBeVisible({ timeout: 60_000 });

      const shoot = async (name: string, selector: string, prepare?: () => Promise<void>) => {
        for (const mode of ["default"]) {
          if (prepare) await prepare();
          const surface = page.locator(selector).filter({ visible: true }).first();
          await expect(surface).toBeVisible({ timeout: 10_000 });
          await page.waitForTimeout(250);
          await captureSurface(page, surface, `${out}floating-${theme}-${name}-${mode}.png`);
        }
      };
      const attach = page
        .getByTestId("message-input-attach-button")
        .filter({ visible: true })
        .first();
      await shoot("tooltip", '[role="tooltip"]', () => attach.hover());
      await page.mouse.move(700, 400);
      const meter = page.getByTestId("context-window-meter").filter({ visible: true }).first();
      await shoot("hover-card", '[data-testid="context-window-details"]', () => meter.hover());
      await page.mouse.move(700, 400);
      await page.waitForTimeout(400);
      await page.getByTestId("sidebar-hosts-trigger").filter({ visible: true }).first().click();
      await shoot("combobox", '[data-testid="combobox-desktop-container"]');
      await page.keyboard.press("Escape");
      const input = page.getByRole("textbox", { name: "Message agent..." }).first();
      await input.fill("@");
      await expect(page.getByTestId("composer-autocomplete-popover")).toBeVisible();
      await shoot("autocomplete", '[data-material="autocomplete"]');
      await input.fill("");
      await input.blur();
      await page.getByTestId(`workspace-tab-agent_${session.agentId}`).click({ button: "right" });
      await expect(page.getByRole("menuitem", { name: /Copy agent id/ })).toBeVisible();
      await shoot("context-menu", '[data-material="menu"]');
      await page.getByRole("menuitem", { name: /Copy agent id/ }).click();
      await expect(page.getByTestId("app-toast-message")).toBeVisible();
      await page.getByTestId("app-toast-message").hover();
      await shoot("toast", '[data-material="toast"]');
      await page.mouse.move(700, 400);
      await page.keyboard.press("Control+k");
      await expect(page.getByTestId("command-center-panel")).toBeVisible();
      await shoot("command-center", '[data-testid="command-center-panel"]');
      await page.keyboard.press("Escape");
      await page.locator('img[src*="material-study.test"]').first().click();
      await expect(page.locator('[data-material="fullscreen"]')).toBeVisible();
      await shoot("lightbox", '[data-material="fullscreen"]');
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "Add project", exact: true })
        .filter({ visible: true })
        .first()
        .click();
      const addProject = page.getByTestId("add-project-flow");
      await expect(addProject.getByRole("dialog")).toHaveAttribute("data-material", "dialog");
      await shoot("add-project", '[data-testid="add-project-flow"] [role="dialog"]');
      await addProject.getByLabel("Dismiss", { exact: true }).click({ position: { x: 5, y: 5 } });
    }
    await writeFile(
      `${out}floating-console.json`,
      JSON.stringify({ consoleErrors, pageErrors }, null, 2),
    );
    expect(pageErrors).toEqual([]);
  } finally {
    await session.cleanup();
  }
});

async function captureSurface(page: Page, surface: Locator, path: string) {
  const rect = await surface.boundingBox();
  const viewport = page.viewportSize();
  if (!rect || !viewport) throw new Error("Visible surface and fixed viewport required");
  const x = Math.max(0, rect.x - 24);
  const y = Math.max(0, rect.y - 24);
  await page.screenshot({
    path,
    timeout: 30_000,
    clip: {
      x,
      y,
      width: Math.min(viewport.width, rect.x + rect.width + 24) - x,
      height: Math.min(viewport.height, rect.y + rect.height + 24) - y,
    },
  });
}

test("hovering a sidebar row keeps style recalculation smaller than the transcript", async ({
  page,
  browser,
}) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-hover-",
    title: "Long conversation",
    initialPrompt: "List the items.",
    featureValues: {
      mockAssistantResponse: Array.from(
        { length: 200 },
        (_, i) => `- **Item ${i}** with a [link](https://example.com) and some _details_.`,
      ).join("\n"),
    },
  });
  try {
    await session.client.waitForFinish(session.agentId, 30_000);
    await openMaterialWorkspace(page, session);
    const message = page.getByTestId("assistant-message");
    await expect(message).toContainText("Item 199");
    const elements = await message.locator("*").count();
    const row = page.getByTestId(`sidebar-workspace-row-${getServerId()}:${session.workspaceId}`);
    const card = page.getByTestId("workspace-hover-card");
    await row.hover();
    await expect(card).toBeVisible();
    await page.mouse.move(800, 400);
    await expect(card).toHaveCount(0);

    // Count the elements Chromium restyles, independent of frame rate and host load.
    await browser.startTracing(page, { categories: ["devtools.timeline"] });
    let trace: Buffer;
    try {
      await row.hover();
      await expect(card).toBeVisible();
      await page.mouse.move(800, 400);
      await expect(card).toHaveCount(0);
    } finally {
      trace = await browser.stopTracing();
    }
    const { traceEvents }: { traceEvents: { name: string; args: { elementCount?: number } }[] } =
      JSON.parse(trace.toString());
    const counts = traceEvents
      .filter((event) => event.name === "UpdateLayoutTree")
      .map((event) => event.args.elementCount ?? 0);
    expect(Math.max(...counts)).toBeGreaterThan(0);
    expect(Math.max(...counts)).toBeLessThan(elements);
  } finally {
    await session.cleanup();
  }
});

test("sidebar material preserves status, pin, context menu and hover archive", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const out = testInfo.outputPath("materials");
  await (await import("node:fs/promises")).mkdir(out, { recursive: true });
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-sidebar-",
    title: "Material session",
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openMaterialWorkspace(page, session);
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.evaluate(
        (value) => localStorage.setItem("@paseo:app-settings", JSON.stringify({ theme: value })),
        theme,
      );
      await page.reload();
      const row = page
        .getByTestId(`sidebar-workspace-row-${getServerId()}:${session.workspaceId}`)
        .filter({ visible: true });
      await expect(row).toBeVisible();
      await expect(row.getByTestId("workspace-status-indicator-done")).toBeVisible();
      await expect(row).toHaveCSS("min-height", "36px");
      await row.hover();
      await expect(
        row.getByTestId(`sidebar-workspace-archive-button-${getServerId()}:${session.workspaceId}`),
      ).toBeVisible();
      await expect(row).toHaveAttribute("aria-selected", "true");
      await row.click({ button: "right" });
      await expect(
        page.getByTestId(`sidebar-workspace-menu-pin-${getServerId()}:${session.workspaceId}`),
      ).toBeVisible();
      await page.screenshot({ path: `${out}/sidebar-${theme}-1440-context.png` });
      await page
        .getByTestId(`sidebar-workspace-menu-pin-${getServerId()}:${session.workspaceId}`)
        .click();
      await expect(
        page
          .getByTestId("sidebar-pinned-section")
          .getByTestId(`sidebar-workspace-row-${getServerId()}:${session.workspaceId}`),
      ).toBeVisible();
      await page.mouse.move(800, 400);
      await page.screenshot({ path: `${out}/sidebar-${theme}-1440-selected.png` });
      await page.setViewportSize({ width: 390, height: 1000 });
      await page.getByRole("button", { name: "Open menu", exact: true }).click();
      await expect(row).toBeVisible();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${out}/sidebar-${theme}-390-selected.png` });
      await page
        .getByTestId(`sidebar-workspace-kebab-${getServerId()}:${session.workspaceId}`)
        .click();
      await expect(
        page.getByTestId(`sidebar-workspace-menu-pin-${getServerId()}:${session.workspaceId}`),
      ).toBeVisible();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${out}/sidebar-${theme}-390-menu.png` });
      await page
        .getByTestId(`sidebar-workspace-menu-pin-${getServerId()}:${session.workspaceId}`)
        .click();
      await expect(
        page
          .getByTestId("sidebar-pinned-section")
          .getByTestId(`sidebar-workspace-row-${getServerId()}:${session.workspaceId}`),
      ).toHaveCount(0);
      await page.getByTestId("sidebar-close").click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const row = page
      .getByTestId(`sidebar-workspace-row-${getServerId()}:${session.workspaceId}`)
      .filter({ visible: true });
    await row.hover();
    await row
      .getByTestId(`sidebar-workspace-archive-button-${getServerId()}:${session.workspaceId}`)
      .click();
    await expect(row).toHaveCount(0);
    await expect
      .poll(async () =>
        (await session.client.fetchWorkspaces()).entries.some(
          (workspace) => workspace.id === session.workspaceId,
        ),
      )
      .toBe(false);
  } finally {
    await session.cleanup();
  }
});

test("material header leaves terminal content below workspace chrome", async ({
  page,
}, testInfo) => {
  const { clickNewTerminal } = await import("../support/helpers/launcher");
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-terminal-",
    title: "Chrome geometry",
    initialPrompt: "Find the matching paragraph",
    featureValues: { mockAssistantResponse: "A material search target." },
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openMaterialWorkspace(page, session);
    await session.client.waitForFinish(session.agentId, 30_000);
    await clickNewTerminal(page);
    const terminal = page.getByTestId("terminal-surface").filter({ visible: true }).first();
    await expect(terminal).toBeVisible();
    await expect
      .poll(async () => {
        const content = await terminal.boundingBox();
        const chrome = await page
          .locator('[data-material="chrome"], [data-material="chrome-static"]')
          .filter({ visible: true })
          .first()
          .boundingBox();
        if (!content || !chrome) throw new Error("Missing workspace frame");
        return content.y - (chrome.y + chrome.height);
      })
      .toBeGreaterThanOrEqual(0);
    const out = testInfo.outputPath("materials");
    await (await import("node:fs/promises")).mkdir(out, { recursive: true });
    await page.screenshot({ path: `${out}/terminal-after-fix.png` });
    await page
      .getByTestId(`workspace-tab-agent_${session.agentId}`)
      .filter({ visible: true })
      .first()
      .click();
    await expect(
      page.locator('[data-material="chrome"]').filter({ visible: true }).first(),
    ).toHaveCSS("position", "absolute");
    await page.getByTestId("assistant-message").filter({ visible: true }).last().click();
    await page.keyboard.press("ControlOrMeta+f");
    const find = page.getByRole("textbox", { name: "Find in pane", exact: true });
    await expect(find).toBeFocused();
    await find.fill("material");
    const widget = await page.locator('[data-chat-find-widget="true"]').boundingBox();
    const header = await page
      .locator('[data-material="chrome"]')
      .filter({ visible: true })
      .first()
      .boundingBox();
    if (!widget || !header) throw new Error("Missing find widget or header");
    expect(widget.y).toBeGreaterThanOrEqual(header.y + header.height);
    await find.click({ trial: true });
    await page.screenshot({ path: `${out}/chat-find-after-fix.png` });
  } finally {
    await session.cleanup();
  }
});

test("composer pills stay above the floating composer (web)", ({ page }, testInfo) =>
  checkComposerPills(page, testInfo, "web"));

test("header icon sizing leaves the tab close scrim at full width", async ({ page }) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-tab-scrim-",
    title: "A fairly long tab title for hover",
    initialPrompt: "hello",
    featureValues: { mockAssistantResponse: "ok" },
  });
  try {
    await page.setViewportSize({ width: 1200, height: 900 });
    await openMaterialWorkspace(page, session);
    const tab = page
      .getByTestId(`workspace-tab-agent_${session.agentId}`)
      .filter({ visible: true })
      .first();
    await expect(tab).toBeVisible({ timeout: 60_000 });
    await tab.hover();
    const close = page
      .getByTestId(`workspace-agent-close-${session.agentId}`)
      .filter({ visible: true })
      .first();
    await expect(close).toBeVisible();
    const sizes = await close.evaluate((button) => {
      const overlay = button.parentElement!;
      const scrim = overlay.querySelector("svg")!;
      const a = overlay.getBoundingClientRect();
      const b = scrim.getBoundingClientRect();
      return { overlay: [a.width, a.height], scrim: [b.width, b.height] };
    });
    expect(sizes.scrim).toEqual(sizes.overlay);
  } finally {
    await session.cleanup();
  }
});

test("window skeleton floats the workspace panel (web)", ({ page }, testInfo) =>
  checkWindowSkeleton(page, testInfo, "web"));

test("docked Explorer mirrors the sidebar on the floor (web)", ({ page }, testInfo) =>
  checkDockedExplorer(page, testInfo, "web"));

// The diff pane header is one row: the checkout path lives in the directory selector's tooltip,
// and every directory action starts its title on the same rail after a leading icon.
test("diff pane keeps a single header row with aligned directory actions", async ({ page }) => {
  test.setTimeout(180_000);
  const { writeFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-diff-header-",
    title: "Diff header",
    initialPrompt: "hello",
    featureValues: { mockAssistantResponse: "ok" },
    repo: { withRemote: true, files: [{ path: ".gitignore", content: "/remote.git/\n" }] },
  });
  try {
    await writeFile(path.join(session.cwd, "README.md"), "# Temp Repo\nexport const one = 1;\n");
    await session.client.checkoutRefresh(session.cwd);
    await session.client.waitForFinish(session.agentId, 30_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMaterialWorkspace(page, session);
    await openChangesPanel(page);
    const panel = page.getByTestId("working-diff-panel").filter({ visible: true }).first();
    const toolbar = panel.getByTestId("session-directory-toolbar");
    await expect(toolbar).toBeVisible();
    // The pane toolbar below draws the only divider between the header and the diff.
    expect(await toolbar.evaluate((el) => getComputedStyle(el).borderBottomWidth)).toBe("0px");
    await expect(panel.getByText(/^Checkout: /)).toHaveCount(0);
    await expect(panel.getByText("Directory changes can include work")).toHaveCount(0);

    // The checkout path and the shared-changes hint head the directory menu.
    const expectCheckoutInMenu = async () => {
      await page
        .getByTestId("working-diff-panel")
        .filter({ visible: true })
        .first()
        .getByTestId("session-directory-select")
        .click();
      const checkout = page.getByTestId("session-directory-checkout").filter({ visible: true });
      await expect(checkout).toContainText(`Checkout: ${session.cwd}`);
      await expect(checkout).toContainText("Directory changes can include work");
      return checkout;
    };
    const checkout = await expectCheckoutInMenu();
    await page.keyboard.press("Escape");
    await expect(checkout).toHaveCount(0);

    await panel.getByTestId("session-directory-actions").click();
    const items = page.getByRole("menuitem").filter({ visible: true });
    await expect(items.first()).toBeVisible();
    const rows = await items.evaluateAll((elements) =>
      elements.map((item) => {
        const icon = item.querySelector("svg");
        const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
        const text = walker.nextNode();
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        return {
          label: text?.nodeValue ?? "",
          icon: icon ? Math.round(icon.getBoundingClientRect().left) : null,
          title: Math.round(range.getBoundingClientRect().left),
        };
      }),
    );
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.icon, row.label).not.toBeNull();
      expect(row.label.startsWith("+"), row.label).toBe(false);
    }
    expect(new Set(rows.map((row) => row.icon)).size).toBe(1);
    expect(new Set(rows.map((row) => row.title)).size).toBe(1);
    await page.keyboard.press("Escape");

    // Compact layouts open the same menu as a sheet; the checkout stays reachable there.
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(page.getByTestId("working-diff-panel").filter({ visible: true })).toBeVisible();
    await expectCheckoutInMenu();
  } finally {
    await session.cleanup();
  }
});
