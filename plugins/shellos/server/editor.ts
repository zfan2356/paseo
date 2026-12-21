import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import { openInFolder } from "./open-file.js";

interface Endpoint {
  port: number;
  host: string;
  password: string;
}

interface Running {
  endpoint: Endpoint;
  runtime: string;
  // Only a single known folder may accept the CLI handoff. A second window
  // makes ownership ambiguous until the next code-server process starts.
  folder?: { id: string; path: string } | null;
}

async function findExecutable(root: string) {
  const base = path.join(root, "code-server");
  const versions = await readdir(base).catch(() => []);
  for (const version of versions
    .filter((v) => /^\d+(?:\.\d+)*$/.test(v))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))) {
    const executable = path.join(base, version, "bin/code-server");
    try {
      await access(executable, constants.X_OK);
      if ((await stat(executable)).isFile()) return executable;
    } catch {
      continue;
    }
  }
  throw new Error(
    `Install ShellOS code-server under ${base}/<version>/bin/code-server and check execute permissions.`,
  );
}

function stop(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  // The standalone launcher forks the HTTP server in our private process group.
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

export class TodeEditor {
  private readonly root: string;
  private current?: Promise<Running>;
  private shutdown?: () => Promise<void>;
  private disposed = false;
  constructor(root = path.join(homedir(), ".local/share/tode")) {
    this.root = root;
  }

  // The unprivileged first GET loads the VS Code server before it redirects to
  // login. Don't hold up the terminal, and surface startup errors only on use.
  warm() {
    if (this.current || this.disposed) return;
    void this.running()
      .then(async ({ endpoint: { port } }) => {
        const response = await fetch(`http://127.0.0.1:${port}/`, {
          redirect: "manual",
          signal: AbortSignal.timeout(10000),
        });
        return response.body?.cancel();
      })
      .catch(() => {});
  }

  private running(): Promise<Running> {
    if (this.disposed) throw new Error("ShellOS editor disposed");
    this.current ??= this.start().catch((error) => {
      this.current = undefined;
      throw error;
    });
    return this.current;
  }

  async open(
    target: string,
    reuseId?: string,
  ): Promise<Endpoint & { path: string; kind: "folder" | "file"; reuseId?: string }> {
    const absolute = path.resolve(target);
    const info = await stat(absolute);
    if (!info.isFile() && !info.isDirectory())
      throw new Error(`Select a file or folder: ${absolute}`);
    const server = await this.running();
    const folder = server.folder;
    if (folder && reuseId === folder.id) {
      const reuse = info.isDirectory()
        ? absolute === folder.path
        : await openInFolder(server.runtime, folder.path, absolute).catch(() => false);
      if (reuse) return { ...server.endpoint, path: folder.path, kind: "folder", reuseId };
    }
    if (server.folder === undefined && info.isDirectory()) {
      server.folder = { id: randomUUID(), path: absolute };
    } else {
      server.folder = null;
    }
    return {
      ...server.endpoint,
      path: absolute,
      kind: info.isDirectory() ? "folder" : "file",
      reuseId: server.folder?.id,
    };
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.shutdown) await this.shutdown();
    else await this.current?.catch(() => undefined);
  }

  private async start(): Promise<Running> {
    const executable = await findExecutable(this.root);
    const profile = path.join(this.root, "vscode/user-data");
    const extensions = path.join(this.root, "vscode/extensions");
    for (const dir of [profile, extensions]) {
      if (!(await stat(dir).catch(() => null))?.isDirectory())
        throw new Error(`Open the ShellOS editor once to initialize ${dir}, then retry.`);
    }
    // Leave room for vscode-ipc-<uuid>.sock under Darwin's Unix socket limit.
    const base = Buffer.byteLength(tmpdir()) > 36 ? "/tmp" : tmpdir();
    const runtime = await mkdtemp(path.join(base, "shellos-"));
    const config = path.join(runtime, "config.yaml");
    const password = randomBytes(32).toString("hex");
    const host = `shellos-${randomBytes(16).toString("hex")}.localhost`;
    try {
      await writeFile(config, "{}\n", { mode: 0o600 });
      if (this.disposed) throw new Error("ShellOS editor disposed");
      const { PATH, HOME, USER, SHELL, LANG } = process.env;
      const child = spawn(
        executable,
        [
          "--bind-addr",
          "127.0.0.1:0",
          "--auth",
          "password",
          "--config",
          config,
          "--session-socket",
          path.join(runtime, "session.sock"),
          "--user-data-dir",
          profile,
          "--extensions-dir",
          extensions,
          "--disable-proxy",
          "--disable-update-check",
          "--disable-telemetry",
          // ShellOS runs on a trusted host and should open every selected
          // folder with the full workbench enabled.
          "--disable-workspace-trust",
          "--ignore-last-opened",
          "--disable-getting-started-override",
        ],
        {
          cwd: this.root,
          detached: true,
          stdio: ["ignore", "pipe", "ignore"],
          env: { PATH, HOME, USER, SHELL, LANG, TMPDIR: runtime, PASSWORD: password },
        },
      );
      let exited = false;
      // The plugin process exits synchronously if its daemon disappears.
      const onParentExit = () => {
        if (!exited) stop(child, "SIGKILL");
      };
      process.once("exit", onParentExit);
      child.once("exit", () => {
        exited = true;
        stop(child, "SIGKILL");
      });
      const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
      let force: NodeJS.Timeout | undefined;
      const cleanup = closed.then(() => {
        process.off("exit", onParentExit);
        clearTimeout(force);
        return rm(runtime, { recursive: true, force: true });
      });
      this.shutdown = () => {
        if (!exited && !force && child.pid) {
          stop(child, "SIGTERM");
          force = setTimeout(() => {
            if (!exited) stop(child, "SIGKILL");
          }, 1200);
        }
        return cleanup;
      };
      const port = await waitForPort(child);
      child.once("close", () => {
        this.current = undefined;
        this.shutdown = undefined;
      });
      void cleanup.catch(() => undefined);
      return { endpoint: { port, host, password }, runtime };
    } catch (error) {
      if (this.shutdown) await this.shutdown();
      else await rm(runtime, { recursive: true, force: true });
      this.shutdown = undefined;
      throw error;
    }
  }
}

function waitForPort(child: ChildProcess & { stdout: NodeJS.ReadableStream }): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("ShellOS code-server startup timed out")),
      30000,
    );
    child.once("error", reject);
    child.once("close", () => {
      clearTimeout(timer);
      reject(new Error("ShellOS code-server exited during startup. Check the installation."));
    });
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      const match = /HTTP server listening on http:\/\/127\.0\.0\.1:(\d+)\//.exec(line);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
  });
}
