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
        invoke: async (command: string) => {
          switch (command) {
            case "get_desktop_settings":
              return {
                releaseChannel: "stable",
                daemon: { manageBuiltInDaemon: false, keepRunningAfterQuit: true },
              };
            case "desktop_daemon_status":
              return { status: "stopped", desktopManaged: false, ownedByDesktop: false };
            case "desktop_daemon_logs":
              return { logPath: "", contents: "" };
            case "get_cli_install_status":
              return { installed: false };
            case "desktop_get_system_idle_time":
              return 0;
            case "check_app_update":
              return { hasUpdate: false, readyToInstall: false };
            default:
              return null;
          }
        },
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
