import type { Page } from "@playwright/test";

export async function mockMacMaterialBridge(page: Page) {
  await page.addInitScript(() => {
    const themePreferences: unknown[] = [];
    Object.assign(window, {
      themePreferences,
      paseoDesktop: {
        platform: "darwin",
        windowChromeMode: "native-mac",
        events: { on: () => () => {} },
        getPendingOpenProject: async () => null,
        invoke: async (command: string) =>
          command === "get_desktop_settings"
            ? {
                releaseChannel: "stable",
                daemon: { manageBuiltInDaemon: false, keepRunningAfterQuit: true },
              }
            : null,
        window: {
          getCurrentWindow: () => ({
            isFullscreen: async () => false,
            onResized: async () => () => undefined,
            updateChrome: async ({ themePreference }: { themePreference?: unknown }) => {
              if (themePreference) themePreferences.push(themePreference);
            },
          }),
        },
      },
    });
  });
}
