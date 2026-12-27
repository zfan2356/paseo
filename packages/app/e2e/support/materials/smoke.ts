import { expect, type Page, type TestInfo } from "@playwright/test";
import { openSettings } from "../helpers/app";
import { seedMockAgentWorkspace } from "../helpers/mock-agent";
import {
  ensureExplorerSidebar,
  openChangesTreePanel,
  openFilesPanel,
} from "../helpers/workspace-tabs";
import { openMaterialWorkspace } from "./workspace";

type MaterialPlatform = "darwin" | "web";

// The dock composer floats over the transcript, so the pill track must lift by the same clearance.
export async function checkComposerPills(
  page: Page,
  testInfo: TestInfo,
  platform: MaterialPlatform,
) {
  testInfo.setTimeout(180_000);
  const { writeFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-pills-",
    title: "Composer pills",
    initialPrompt: "Review the workspace",
    featureValues: { mockAssistantResponse: "A paragraph for scrolling.\n\n".repeat(60) },
    repo: { withRemote: true, files: [{ path: ".gitignore", content: "/remote.git/\n" }] },
  });
  try {
    await writeFile(path.join(session.cwd, "README.md"), "# Temp Repo\nexport const one = 1;\n");
    await session.client.checkoutRefresh(session.cwd);
    await session.client.waitForFinish(session.agentId, 30_000);
    await page.setViewportSize({ width: 1200, height: 900 });
    await openMaterialWorkspace(page, session);
    const pill = page.getByTestId("composer-diff-stat-pill").filter({ visible: true });
    await expect(pill).toBeVisible({ timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector("[data-material-styles]"));
    const composer = page.locator('[data-material="composer"]:visible').first();
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath(`pills-${platform}.png`) });
    await expect
      .poll(
        async () => {
          const pillBox = await pill.boundingBox();
          const composerBox = await composer.boundingBox();
          if (!pillBox || !composerBox) return Number.NEGATIVE_INFINITY;
          return composerBox.y - (pillBox.y + pillBox.height);
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThanOrEqual(0);
    const hit = await pill.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return Boolean(target && el.contains(target));
    });
    expect(hit).toBe(true);
    // Transcript text scrolls under the pill, so the pill takes the hint material:
    // a protected fill, a blur of what passes beneath, and the hint border and shadow.
    const material = await pill.evaluate((el) => {
      const style = getComputedStyle(el);
      return { blur: style.backdropFilter, shadow: style.boxShadow, fill: style.backgroundColor };
    });
    expect(material.blur).toContain("blur(8px)");
    expect(material.shadow).not.toBe("none");
    expect(material.fill).toMatch(/\/ 0\.96\)$/);
    // The shadow keeps the pill's radius: no clipping ancestor cuts it to the pill's box.
    // Reach of 0 4px 16px: 12px above, 16px to the sides, 20px below.
    const room = await pill.evaluate((el) => {
      const box = el.getBoundingClientRect();
      for (let node = el.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const clip = node.getBoundingClientRect();
        return {
          top: Math.round(box.top - clip.top),
          left: Math.round(box.left - clip.left),
          bottom: Math.round(clip.bottom - box.bottom),
        };
      }
      return null;
    });
    expect(room?.top).toBeGreaterThanOrEqual(12);
    expect(room?.left).toBeGreaterThanOrEqual(16);
    expect(room?.bottom).toBeGreaterThanOrEqual(20);
    const pillBox = await pill.boundingBox();
    if (pillBox) {
      await page.screenshot({
        path: testInfo.outputPath(`pill-zoom-${platform}.png`),
        clip: { x: pillBox.x - 40, y: pillBox.y - 30, width: 240, height: 100 },
      });
    }
  } finally {
    await session.cleanup();
  }
}

// Window skeleton: the workspace panel is flush with the window's top, right and bottom edges and
// floats off the sidebar-material floor only beside the pinned sidebar, with no line between the
// two. See docs/fork/design-materials.md.
export async function checkWindowSkeleton(
  page: Page,
  testInfo: TestInfo,
  platform: MaterialPlatform,
) {
  testInfo.setTimeout(180_000);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-skeleton-",
    title: "Window skeleton",
    initialPrompt: "hello",
    featureValues: { mockAssistantResponse: "ok" },
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMaterialWorkspace(page, session);
    await expect(page.getByTestId("message-input-root").filter({ visible: true })).toBeVisible({
      timeout: 60_000,
    });
    await page.waitForFunction(() => document.querySelector("[data-material-styles]"));
    const panelGeometry = () =>
      page.evaluate(() => {
        const panel = document.querySelector('[data-material="panel"]');
        const frame = document.querySelector('[data-material="panel-frame"]');
        if (!panel || !frame) return null;
        const p = panel.getBoundingClientRect();
        const f = frame.getBoundingClientRect();
        const style = getComputedStyle(panel);
        return {
          left: Math.round(p.left - f.left),
          top: Math.round(p.top),
          bottom: Math.round(window.innerHeight - p.bottom),
          right: Math.round(window.innerWidth - p.right),
          radius: [style.borderTopLeftRadius, style.borderTopRightRadius],
          border: [style.borderLeftWidth, style.borderTopWidth],
          shadow: style.boxShadow !== "none",
          floor: getComputedStyle(frame).backgroundColor,
        };
      });
    const sidebarGeometry = () =>
      page.evaluate(() => {
        const sidebar = document.querySelector('[data-material="sidebar"]');
        const panel = document.querySelector('[data-material="panel"]');
        if (!sidebar || !panel) return null;
        const style = getComputedStyle(sidebar);
        return {
          gap: Math.round(
            panel.getBoundingClientRect().left - sidebar.getBoundingClientRect().right,
          ),
          rule: style.borderRightWidth,
          floor: style.backgroundColor,
        };
      });
    const floating = {
      left: 8,
      top: 0,
      bottom: 0,
      right: 0,
      radius: ["12px", "0px"],
      border: ["1px", "0px"],
      shadow: true,
    };
    const flush = {
      left: 0,
      top: 0,
      bottom: 0,
      right: 0,
      radius: ["0px", "0px"],
      border: ["0px", "0px"],
      shadow: false,
    };
    await expect.poll(panelGeometry).toMatchObject(floating);
    const floor = (await panelGeometry())?.floor;
    await expect.poll(sidebarGeometry).toEqual({ gap: 8, rule: "0px", floor });

    // Collapsed sidebar: the panel is flush on all four sides.
    await page.getByTestId("menu-button").filter({ visible: true }).first().click();
    await expect.poll(() => page.locator('[data-material="sidebar"]:visible').count()).toBe(0);
    await expect.poll(panelGeometry).toMatchObject(flush);
    await page.getByTestId("menu-button").filter({ visible: true }).first().click();
    await expect.poll(sidebarGeometry).toMatchObject({ gap: 8, rule: "0px" });

    if (platform === "web") {
      // Focus mode is content only: the workspace fills the window.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("ControlOrMeta+Shift+F");
      await expect(page.getByRole("button", { name: "Exit focus mode" })).toBeVisible();
      await expect.poll(() => page.locator('[data-material="panel"]').count()).toBe(0);
      await page.getByRole("button", { name: "Exit focus mode" }).click();
      await expect.poll(panelGeometry).toMatchObject(floating);
    }

    // Off macOS the floor is opaque; on macOS it lets the window vibrancy through.
    // Reduce Transparency turns it opaque and keeps the geometry.
    const translucent = (color: string | undefined) => /\/\s*0?\.\d+\)$/.test(color ?? "");
    expect(translucent(floor)).toBe(platform === "darwin");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    await expect.poll(async () => translucent((await panelGeometry())?.floor)).toBe(false);
    await expect.poll(panelGeometry).toMatchObject(floating);
    await cdp.send("Emulation.setEmulatedMedia", { features: [] });

    // Settings takes the same skeleton: navigation on the floor, the detail pane floating off it.
    await openSettings(page);
    await expect(page.getByTestId("settings-sidebar")).toBeVisible();
    const settingsSkeleton = () =>
      page.evaluate(() => {
        const sidebar = document.querySelector<HTMLElement>('[data-testid="settings-sidebar"]');
        const frame = document.querySelector('[data-material="panel-frame"]');
        const detail = document.querySelector('[data-testid="settings-detail-pane"]');
        if (!sidebar || !frame || !detail) return null;
        // Every layer between the sidebar and the panel frame lets the floor through.
        const opaque: string[] = [];
        for (let node: HTMLElement | null = sidebar; node && node !== frame; ) {
          const color = getComputedStyle(node).backgroundColor;
          if (color !== "rgba(0, 0, 0, 0)") opaque.push(color);
          node = node.parentElement;
        }
        const style = getComputedStyle(detail);
        return {
          opaque,
          rule: getComputedStyle(sidebar).borderRightWidth,
          floor: getComputedStyle(frame).backgroundColor,
          gap: Math.round(
            detail.getBoundingClientRect().left - sidebar.getBoundingClientRect().right,
          ),
          radius: [style.borderTopLeftRadius, style.borderTopRightRadius],
          shadow: style.boxShadow !== "none",
        };
      });
    await expect.poll(settingsSkeleton).toEqual({
      opaque: [],
      rule: "0px",
      floor,
      gap: 8,
      radius: ["12px", "0px"],
      shadow: true,
    });
    await page.screenshot({ path: testInfo.outputPath(`settings-${platform}.png`) });
    await page.goBack();
    await expect(page.getByTestId("settings-sidebar")).toHaveCount(0);

    // Compact layouts keep the full-screen workspace.
    await page.setViewportSize({ width: 390, height: 900 });
    await expect.poll(() => page.locator('[data-material="panel"]').count()).toBe(0);
  } finally {
    await session.cleanup();
  }
}

// The docked Explorer sits on the floor like the pinned sidebar, so only the workspace column
// floats between them. Both resize handles centre on their gap, where the dividing line reads.
export async function checkDockedExplorer(
  page: Page,
  testInfo: TestInfo,
  platform: MaterialPlatform,
) {
  testInfo.setTimeout(180_000);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "material-explorer-",
    title: "Explorer skeleton",
    initialPrompt: "hello",
    featureValues: { mockAssistantResponse: "ok" },
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMaterialWorkspace(page, session);
    await expect(page.getByTestId("message-input-root").filter({ visible: true })).toBeVisible({
      timeout: 60_000,
    });
    await page.waitForFunction(() => document.querySelector("[data-material-styles]"));
    const skeleton = () =>
      page.evaluate(() => {
        const visible = (selector: string) =>
          [...document.querySelectorAll(selector)].find(
            (el) => el.getBoundingClientRect().width > 0,
          ) ?? null;
        const frame = document.querySelector('[data-material="panel-frame"]');
        const column = document.querySelector('[data-material="workspace-column"]');
        if (!frame || !column) return null;
        const sidebar = document.querySelector('[data-material="sidebar"]');
        const explorer = visible('[data-testid="workspace-explorer-sidebar"]');
        // The floating box: the column beside a docked Explorer, otherwise the whole panel.
        const floating = explorer ? column : document.querySelector('[data-material="panel"]')!;
        const c = floating.getBoundingClientRect();
        const style = getComputedStyle(floating);
        // Distance from a handle's hit area centre to its gap centre, and whether a pointer at
        // the gap centre lands on the handle.
        const handle = (target: Element | null, gapStart: number, gapEnd: number) => {
          if (!target) return null;
          const box = target.getBoundingClientRect();
          const centre = (gapStart + gapEnd) / 2;
          const hit = document.elementFromPoint(centre, window.innerHeight / 2);
          return {
            offset: Math.round((box.left + box.right) / 2 - centre) || 0,
            hit: hit !== null && (hit === target || target.contains(hit)),
          };
        };
        // Any opaque surface in the Explorer (its tab rail, the Files or Changes toolbar and
        // content) or between it and the panel frame would cover the floor. A surface spans
        // the Explorer's width; rows (≤ 28px), chips and 1px rules stay out.
        const fill = (node: Element) => getComputedStyle(node).backgroundColor;
        const clear = (node: Element) => fill(node) === "rgba(0, 0, 0, 0)";
        const opaqueIn = (root: Element) => {
          const width = root.getBoundingClientRect().width;
          const found: string[] = [];
          for (let node: Element | null = root; node && node !== frame; node = node.parentElement) {
            if (!clear(node)) found.push(fill(node));
          }
          for (const node of root.querySelectorAll("*")) {
            const box = node.getBoundingClientRect();
            const surface = box.width >= width * 0.9 && box.height >= 32;
            if (!surface || clear(node)) continue;
            const name = node.getAttribute("data-testid") ?? node.tagName;
            found.push(`${name} ${Math.round(box.height)}px ${fill(node)}`);
          }
          return found;
        };
        const separator = document.querySelector(
          '[data-testid="workspace-explorer-sidebar-resize-handle"][role="separator"]',
        );
        const rule = visible('[data-testid="dock-divider-left"]');
        const s = sidebar?.getBoundingClientRect();
        const e = explorer?.getBoundingClientRect();
        return {
          left: s ? Math.round(c.left - s.right) : Math.round(c.left),
          right: e ? Math.round(e.left - c.right) : Math.round(window.innerWidth - c.right),
          top: Math.round(c.top),
          bottom: Math.round(window.innerHeight - c.bottom),
          radius: [
            style.borderTopLeftRadius,
            style.borderTopRightRadius,
            style.borderBottomRightRadius,
            style.borderBottomLeftRadius,
          ],
          border: [style.borderLeftWidth, style.borderRightWidth],
          shadow: style.boxShadow !== "none",
          explorerOpaque: explorer ? opaqueIn(explorer) : null,
          // The Explorer's resize handle used to draw the dividing line.
          explorerRule: rule ? fill(rule) : null,
          floor: fill(frame),
          leftHandle: s
            ? handle(
                document.querySelector('[data-testid="left-sidebar-resize-handle"]'),
                s.right,
                c.left,
              )
            : null,
          rightHandle: e ? handle(separator, c.right, e.left) : null,
        };
      });
    const centred = { offset: 0, hit: true };
    const translucent = (color: string | undefined) => /\/\s*0?\.\d+\)$/.test(color ?? "");
    const layout = async () => {
      const { floor: _floor, ...rest } = (await skeleton()) ?? {};
      return rest;
    };

    // Sidebar only: the panel floats beside the sidebar, and the handle sits in the gap.
    await expect.poll(skeleton).toMatchObject({ left: 8, right: 0, leftHandle: centred });

    // Both open: the column floats 8px off each sidebar with four rounded corners.
    await ensureExplorerSidebar(page);
    await openFilesPanel(page);
    const both = {
      left: 8,
      right: 8,
      top: 0,
      bottom: 0,
      radius: ["12px", "12px", "12px", "12px"],
      border: ["1px", "1px"],
      shadow: true,
      explorerOpaque: [],
      explorerRule: "rgba(0, 0, 0, 0)",
      leftHandle: centred,
      rightHandle: centred,
    };
    await expect.poll(layout).toEqual(both);
    expect(translucent((await skeleton())?.floor)).toBe(platform === "darwin");

    // Changes renders its own toolbar and tree; they show the floor too.
    await openChangesTreePanel(page);
    await expect.poll(layout).toEqual(both);

    // Explorer only: flush on the left, floating on the right.
    const sidebarToggle = page.getByTestId("menu-button").filter({ visible: true }).first();
    await sidebarToggle.click();
    await expect.poll(() => page.locator('[data-material="sidebar"]:visible').count()).toBe(0);
    await expect.poll(skeleton).toMatchObject({
      left: 0,
      right: 8,
      radius: ["0px", "12px", "12px", "0px"],
      border: ["0px", "1px"],
      explorerOpaque: [],
      explorerRule: "rgba(0, 0, 0, 0)",
      rightHandle: centred,
    });
    await sidebarToggle.click();
    await expect.poll(layout).toEqual(both);

    // Reduce Transparency keeps the geometry and turns the floor opaque.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    await expect.poll(layout).toEqual(both);
    await expect.poll(async () => translucent((await skeleton())?.floor)).toBe(false);
    await cdp.send("Emulation.setEmulatedMedia", { features: [] });

    if (platform === "web") {
      // Focus mode hides the Explorer and drops the panel.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("ControlOrMeta+Shift+F");
      await expect(page.getByRole("button", { name: "Exit focus mode" })).toBeVisible();
      await expect.poll(() => page.locator('[data-material="panel"]').count()).toBe(0);
      await page.getByRole("button", { name: "Exit focus mode" }).click();
      await expect.poll(layout).toEqual(both);
    }

    // Compact layouts keep the full-screen workspace.
    await page.setViewportSize({ width: 390, height: 900 });
    await expect.poll(() => page.locator('[data-material="panel"]').count()).toBe(0);
  } finally {
    await session.cleanup();
  }
}
