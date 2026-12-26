import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createCodexKeyringLogins } from "./server/keyring-login.js";
import { discover, fetchUsage } from "./server/usage.js";
import { MagpieCodexUsage, usageInputSchema } from "./server/magpie.js";

export default function contribute(server: PluginServerContext) {
  const magpie = new MagpieCodexUsage();
  const keyring = createCodexKeyringLogins();
  server.registerUsageSource({
    id: "codex",
    label: "Codex",
    icon: "icon.svg",
    provider: "codex",
    providers: ["codex", "opencode", "pi"],
    locatorEnvKeys: ["CODEX_HOME", "OPENCODE_DB", "PI_CODING_AGENT_DIR"],
    input: usageInputSchema,
    discover: async (scope) => magpie.discover(scope, await discover(scope, { keyring })),
    fetch: (input) => {
      const { route } = usageInputSchema.parse(input);
      return route.store === "magpie"
        ? magpie.fetch(route)
        : fetchUsage({ route }, fetch, { keyring });
    },
  });
  return () => {};
}
