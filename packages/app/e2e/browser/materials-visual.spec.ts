import { test } from "../support/fixtures";
import { compareMaterialSnapshots } from "../support/materials/visual";

test.use({ e2eIncludeCodexTheme: true });

// Pixel comparison between revisions. See docs/fork/SYNC.md.
test.skip(process.env.MATERIALS_VISUAL !== "1", "Explicit before/after visual comparison");

for (const theme of ["light", "dark"] as const) {
  test(`material visual matrix (web, ${theme})`, async ({ page }) => {
    test.setTimeout(300_000);
    await compareMaterialSnapshots(page, "web", theme);
  });
}
