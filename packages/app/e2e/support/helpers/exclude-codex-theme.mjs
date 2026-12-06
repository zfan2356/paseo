import { fileURLToPath } from "node:url";

const sourceDir = new URL("../../../../server/src/server/", import.meta.url);
const builtDir = new URL("../../../../server/dist/server/server/", import.meta.url);
const sourceWorker = fileURLToPath(new URL("daemon-worker.ts", sourceDir));
const builtWorker = fileURLToPath(new URL("daemon-worker.js", builtDir));
const entry = process.argv[1];

// Keep the checkout's real supervisor and plugin approvals for all other plugins.
if (entry === sourceWorker || entry === builtWorker) {
  const source = entry === sourceWorker;
  if (source) await import("tsx");
  const loader = new URL(
    source ? "plugins/builtin/index.ts" : "plugins/builtin/index.js",
    source ? sourceDir : builtDir,
  );
  const { BuiltinPluginLoader } = await import(loader.href);
  const load = BuiltinPluginLoader.prototype.load;
  BuiltinPluginLoader.prototype.load = function (start) {
    return load.call(this, (plugin) => {
      if (plugin.id !== "codex-theme") return start(plugin);
    });
  };
}
