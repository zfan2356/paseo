import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";

// GPU compositing and out-of-tree snapshots for material evidence. See docs/fork/SYNC.md.
export function defineMaterialsConfig(base: PlaywrightTestConfig) {
  const snapshotDir = process.env.MATERIALS_SNAPSHOT_DIR;

  return defineConfig({
    ...base,
    ...(snapshotDir ? { snapshotPathTemplate: `${snapshotDir}/{arg}{ext}` } : {}),
    use: {
      ...base.use,
      launchOptions: {
        ...(process.env.E2E_CHROMIUM_EXECUTABLE_PATH
          ? { executablePath: process.env.E2E_CHROMIUM_EXECUTABLE_PATH }
          : {}),
        // Headless Linux otherwise accepts backdrop-filter without compositing the blur.
        ...(process.env.E2E_GPU_COMPOSITING === "1"
          ? {
              args: [
                "--enable-gpu",
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
              ],
            }
          : {}),
      },
      ...(process.env.E2E_PERFORMANCE === "1" ? { trace: "off", video: "off" } : {}),
    },
  });
}
