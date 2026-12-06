import { test } from "../../app/e2e/support/fixtures";
import { compareMaterialSnapshots } from "../../app/e2e/support/materials/visual";
import { mockMacMaterialBridge } from "./support/materials-bridge";

test.use({ e2eIncludeCodexTheme: true });

// Pixel comparison between revisions. See docs/fork/SYNC.md.
test.skip(process.env.MATERIALS_VISUAL !== "1", "Explicit before/after visual comparison");

test.beforeEach(({ page }) => mockMacMaterialBridge(page));

for (const theme of ["light", "dark"] as const) {
  test(`material visual matrix (darwin, ${theme})`, async ({ page }) => {
    test.setTimeout(300_000);
    await compareMaterialSnapshots(page, "darwin", theme);
  });
}
