import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";
import { z } from "zod";

const receipt = z.object({
  workspaceId: z.string(),
  home: z.string(),
  created: z.string().nullable(),
  terminals: z.array(z.object({ id: z.string(), name: z.string(), cwd: z.string() })),
});
const event = z.object({ terminalId: z.string(), requestId: z.string().length(10) });
const shells = ["/bin/bash", "/usr/bin/zsh", "/bin/zsh"].filter(existsSync).slice(0, 2);

test.skipIf(process.platform === "win32").each(shells)(
  "ShellOS keeps private sessions and opens only explicit Tode requests in %s",
  async (shell) => {
    const home = await createTempDir("shellos-home-", { cleanup: "manual" });
    const folder = path.join(home, "代码 #1");
    const dots = path.join(home, "my dots");
    await mkdir(folder);
    await mkdir(dots);
    const rc = "export SHELLOS_USER_INIT=loaded\nalias tode='echo wrong-alias'\n";
    await writeFile(path.join(dots, ".zshrc"), rc);
    await writeFile(path.join(home, ".bashrc"), rc);
    await writeFile(path.join(folder, "demo.py"), "print(123)");
    vi.stubEnv("HOME", home);
    vi.stubEnv("ZDOTDIR", dots);
    vi.stubEnv("SHELL", shell);
    const daemon = await createTestPaseoDaemon();
    const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
    const peer = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
    try {
      await Promise.all([client.connect(), peer.connect()]);
      const directory = path.resolve(import.meta.dirname, "../../../../..", "plugins/shellos");
      await client.patchDaemonConfig({ pluginsEnabled: true });
      await client.installDirectoryPlugin(directory);
      const request = async (input: Record<string, string>) =>
        receipt.parse(await client.invokePluginRpc("shellos", "shellos.sessions", input));
      const [first, second] = await Promise.all([
        request({ kind: "open" }),
        request({ kind: "open" }),
      ]);
      expect(first.home).toBe(home);
      expect(first.terminals).toEqual(second.terminals);
      expect(first.terminals).toHaveLength(1);
      expect((await client.fetchWorkspaces()).entries).toHaveLength(0);
      const terminal = first.terminals[0]!;
      const root = path.join(home, ".local/state/paseo-shellos", first.workspaceId);
      const inbox = path.join(root, "open");
      async function subscribe(connection: DaemonClient) {
        const events: z.infer<typeof event>[] = [];
        const sub = connection.observePluginRpc("shellos", "shellos.requests", {
          terminalId: terminal.id,
          desktop: true,
        });
        sub.subscribe({
          snapshot() {},
          update(message) {
            if (message.type === "plugin.rpc.event")
              events.push(event.parse(message.payload.event));
          },
        });
        await sub.ready;
        return { events, release: () => sub.release() };
      }
      const background = await subscribe(peer);
      const active = await subscribe(client);
      const write = (data: string) =>
        client.sendTerminalInput(terminal.id, { type: "input", data: `${data}\r` });
      write(
        `test "$SHELLOS_USER_INIT" = loaded && cd '代码 #1' && ls && printf '\\033]8;;shellos-tode://open?path=/tmp\\033\\\\Fake\\033]8;;\\033\\\\' && tode . && tode demo.py`,
      );
      await expect.poll(() => active.events.length, { timeout: 8000 }).toBe(2);
      const paths = await Promise.all(
        active.events.map(async (command) => {
          expect(command.terminalId).toBe(terminal.id);
          const target = await readFile(
            path.join(inbox, `${terminal.id}.${command.requestId}`),
            "utf8",
          );
          // This home has no editor. The request is consumed before the installation check.
          await expect(
            client.invokePluginRpc("shellos", "shellos.editor", command),
          ).rejects.toThrow("code-server");
          return target;
        }),
      );
      expect(paths.sort()).toEqual([folder + "/.", folder + "/demo.py"]);
      expect(background.events).toHaveLength(0);
      expect(await readdir(inbox)).toEqual([]);
      expect(
        (await client.captureTerminal(terminal.id, { stripAnsi: true })).lines.join("\n"),
      ).toContain("demo.py");
      const next = await request({ kind: "create", inherit: terminal.id });
      expect(next.terminals).toHaveLength(2);
      expect(next.terminals[1]?.cwd).toBe(folder);
      await expect(request({ kind: "close", id: terminal.id, name: "other" })).rejects.toThrow(
        "belongs",
      );
      const other = await client.createTerminal(home, terminal.name, undefined, {
        workspaceId: first.workspaceId,
      });
      expect(other.terminal).toBeTruthy();
      const foreign = other.terminal!;
      await expect(request({ kind: "close", id: foreign.id, name: foreign.name })).rejects.toThrow(
        "belongs",
      );
      expect((await request({ kind: "list" })).terminals).toEqual(next.terminals);
      await client.killTerminal(foreign.id);
      await background.release();
      await active.release();
      await client.removePlugin("shellos");
      write("tode .");
      await expect.poll(async () => (await readdir(inbox)).length, { timeout: 10_000 }).toBe(1);
      await client.installDirectoryPlugin(directory);
      const restored = await subscribe(client);
      await expect.poll(() => restored.events.length, { timeout: 10_000 }).toBe(1);
      await expect(
        client.invokePluginRpc("shellos", "shellos.editor", restored.events[0]),
      ).rejects.toThrow("code-server");
      await restored.release();
      const after = await request({ kind: "open" });
      expect(after.workspaceId).toBe(first.workspaceId);
      expect(after.terminals).toEqual(next.terminals);
      const closed = await request({ kind: "close", id: terminal.id, name: terminal.name });
      expect(closed.terminals.map((t) => t.id)).toEqual([next.created]);
      expect(existsSync(path.join(root, `${terminal.id}.cwd`))).toBe(false);
      await client.archiveWorkspace(first.workspaceId, undefined, { force: true });
      const replacement = await request({ kind: "open" });
      expect(replacement.workspaceId).not.toBe(first.workspaceId);
      expect(replacement.terminals).toHaveLength(1);
      await client.removePlugin("shellos");
    } finally {
      await peer.close();
      await client.close();
      await daemon.close();
      vi.unstubAllEnvs();
      await removeTempDir(home);
    }
  },
  45000,
);

test.skipIf(process.platform === "win32")(
  "ShellOS adopts the same interactive shell and its editor integration across a daemon restart",
  async () => {
    const home = await createTempDir("shellos-restart-", { cleanup: "manual" });
    const directory = path.resolve(import.meta.dirname, "../../../../..", "plugins/shellos");
    const staticDir = path.join(home, "static");
    await mkdir(staticDir);
    vi.stubEnv("HOME", home);
    vi.stubEnv("SHELL", "/bin/bash");
    const start = async (preserveTerminalsOnClose: boolean) => {
      const daemon = await createTestPaseoDaemon({
        paseoHomeRoot: home,
        staticDir,
        cleanup: false,
        preserveTerminalsOnClose,
        pluginsEnabled: true,
        plugins: { shellos: { enabled: true, source: "directory", path: directory } },
      });
      const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
      await client.connect();
      return {
        client,
        open: async () =>
          receipt.parse(
            await client.invokePluginRpc("shellos", "shellos.sessions", { kind: "open" }),
          ),
        close: async () => {
          await client.close();
          await daemon.close();
        },
      };
    };
    let service = await start(true);
    try {
      const before = await service.open();
      const terminal = before.terminals[0]!;
      service.client.sendTerminalInput(terminal.id, {
        type: "input",
        data: 'cd static && export KEPT=survived && echo "$$ $PWD" > before\r',
      });
      const first = path.join(staticDir, "before");
      await expect.poll(() => existsSync(first), { timeout: 10_000 }).toBe(true);
      const identity = await readFile(first, "utf8");
      expect(identity.trim()).toMatch(/^\d+ .*\/static$/);
      await service.close();
      service = await start(false);
      const messages: unknown[] = [];
      const subscription = service.client.observePluginRpc("shellos", "shellos.requests", {
        terminalId: terminal.id,
        desktop: true,
      });
      subscription.subscribe({
        snapshot() {},
        update(message) {
          if (message.type === "plugin.rpc.event") messages.push(message.payload.event);
        },
      });
      await subscription.ready;
      const after = await service.open();
      expect(after.terminals).toEqual(before.terminals);
      expect(after.created).toBeNull();
      service.client.sendTerminalInput(terminal.id, {
        type: "input",
        data: 'echo "$$ $PWD" > "$KEPT" && tode .\r',
      });
      await expect.poll(() => messages.length, { timeout: 10_000 }).toBe(1);
      expect(event.parse(messages[0]).terminalId).toBe(terminal.id);
      expect(await readFile(path.join(staticDir, "survived"), "utf8")).toBe(identity);
      await subscription.release();
      await service.client.killTerminal(terminal.id);
    } finally {
      await service.close();
      vi.unstubAllEnvs();
      await removeTempDir(home);
    }
  },
  60_000,
);
