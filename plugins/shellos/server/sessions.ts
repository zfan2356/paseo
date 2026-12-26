import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { mkdir, readFile, rm } from "node:fs/promises";
import { z } from "zod";
import type { EditorRequest, Session, SessionAction, SessionList } from "../shared/contracts.js";
import { installIntegration, writePrivate } from "./integration.js";
import { EditorRequests } from "./requests.js";

type Api = PluginHandlerContext["paseo"];
const ownerKey = "shellos.terminalHost";
const terminalIdSchema = z.union([z.string().uuid(), z.string().regex(/^trm_[0-9a-f]{16}$/)]);
const receipts = z.array(z.tuple([terminalIdSchema, z.string()]));

interface Owner {
  id: string;
  root: string;
  created: Map<string, string>;
  requests: EditorRequests;
  missing: Set<string>;
}

export class ShellSessions {
  private readonly home = homedir();
  private readonly state = join(this.home, ".local/state/paseo-shellos");
  private readonly workspace = join(this.state, "workspace");
  private queue = Promise.resolve();
  private current?: Owner;
  private readonly launching = new Set<string>();

  // Owner discovery, creation and receipt updates must also be serialized when
  // the first message after reconnect is a subscription rather than an open.
  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async owner(paseo: Api, refresh = false): Promise<Owner> {
    if (this.current && !refresh) return this.current;
    await mkdir(this.workspace, { mode: 0o700, recursive: true });
    const candidates = await paseo.workspaces.list({
      filter: { cwd: this.workspace, includeBackground: true },
    });
    const existing = candidates.entries.find(
      (w) =>
        w.workspaceDirectory === this.workspace &&
        w.background &&
        w.metadata?.[ownerKey] === true &&
        !w.archivingAt,
    );
    const { id } =
      existing ??
      (await paseo.workspaces.create({
        source: { kind: "directory", path: this.workspace },
        title: "ShellOS",
        background: true,
        metadata: { [ownerKey]: true },
      }));
    if (this.current?.id === id) return this.current;
    const root = join(this.state, encodeURIComponent(id));
    const inbox = join(root, "open");
    await mkdir(inbox, { mode: 0o700, recursive: true });
    await installIntegration(root);
    const saved = await readFile(join(root, "sessions.json"), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return "[]";
      },
    );
    this.current?.requests.close();
    this.current = {
      id,
      root,
      missing: new Set(),
      created: new Map(receipts.parse(JSON.parse(saved))),
      requests: new EditorRequests(inbox),
    };
    return this.current;
  }

  environment(workspaceId: string, name: string | null) {
    const owner = this.current;
    if (!owner || workspaceId !== owner.id || !name || !this.launching.has(name)) return null;
    const env = { SHELLOS_DIR: owner.root };
    return basename(process.env.SHELL ?? "") === "zsh"
      ? { ...env, ZDOTDIR: owner.root, SHELLOS_ZDOTDIR: process.env.ZDOTDIR ?? "" }
      : env;
  }

  private async directory(owner: Owner, session: Session) {
    const current = await readFile(join(owner.root, `${session.id}.cwd`), "utf8").catch(() => "");
    return isAbsolute(current) ? current : session.cwd;
  }

  private save(owner: Owner) {
    return writePrivate(join(owner.root, "sessions.json"), JSON.stringify([...owner.created]));
  }

  private async forget(owner: Owner, id: string) {
    owner.created.delete(id);
    owner.missing.delete(id);
    await Promise.all([
      rm(join(owner.root, `${id}.cwd`), { force: true }),
      owner.requests.forget(id),
    ]);
  }

  private async list(paseo: Api, owner: Owner) {
    const { entries } = await paseo.terminals.list({ workspaceId: owner.id });
    const live = new Map(entries.filter((t) => t.workspaceId === owner.id).map((t) => [t.id, t]));
    const terminals: Session[] = [];
    for (const [id, name] of owner.created) {
      const current = live.get(id);
      if (current?.name === name) {
        terminals.push(current);
        owner.missing.delete(id);
      }
    }
    return terminals;
  }

  target(paseo: Api, id: string, path?: string, requestId?: string) {
    return this.serialize(async () => {
      const owner = await this.owner(paseo);
      const terminal = (await this.list(paseo, owner)).find((t) => t.id === id);
      if (!terminal) throw new Error("This ShellOS terminal has exited");
      const target = requestId ? await owner.requests.take(id, requestId) : path;
      if (target && isAbsolute(target)) return resolve(target);
      return resolve(await this.directory(owner, terminal), target ?? ".");
    });
  }

  run(paseo: Api, action: SessionAction): Promise<SessionList> {
    return this.serialize(() => this.update(paseo, action));
  }

  private async prune(owner: Owner, terminals: Session[], action: SessionAction) {
    if (owner.created.size !== terminals.length) {
      const live = new Set(terminals.map((t) => t.id));
      const original = owner.created.size;
      for (const id of owner.created.keys()) {
        if (live.has(id)) continue;
        if (
          (action.kind === "close" && id === action.id) ||
          (live.size > 0 && owner.missing.has(id))
        )
          await this.forget(owner, id);
        else owner.missing.add(id);
      }
      if (owner.created.size !== original) await this.save(owner);
    }
  }

  private async update(paseo: Api, action: SessionAction): Promise<SessionList> {
    const owner = await this.owner(paseo, action.kind === "open" || action.kind === "create");
    const workspaceId = owner.id;
    let terminals = await this.list(paseo, owner);
    // The SDK can return an empty list while a worker is being adopted. Never
    // erase ownership records on the strength of one empty snapshot.
    if (action.kind === "open" && !terminals.length && owner.created.size) {
      await delay(250);
      terminals = await this.list(paseo, owner);
    }
    let created: string | null = null;
    if (action.kind === "close") {
      const owned = terminals.find((t) => t.id === action.id && t.name === action.name);
      if (!owned) throw new Error("This terminal no longer belongs to ShellOS");
      await paseo.terminals.ref(owned.id).kill();
      terminals = terminals.filter((t) => t.id !== owned.id);
    }
    await this.prune(owner, terminals, action);
    if (action.kind === "create" || (action.kind === "open" && !terminals.length)) {
      const inherit = action.kind === "create" && action.inherit;
      const source = terminals.find((t) => t.id === inherit);
      if (inherit && !source) throw new Error("The original terminal has exited");
      const cwd = source ? await this.directory(owner, source) : this.home;
      const name = `ShellOS-${randomUUID()}`;
      const shell = process.env.SHELL || "/bin/bash";
      const useZsh = basename(shell) === "zsh";
      const command = useZsh ? shell : "/bin/bash";
      const args = useZsh ? [] : ["--rcfile", join(owner.root, "bashrc"), "-i"];
      this.launching.add(name);
      try {
        const handle = await paseo.terminals.create({ workspaceId, name, cwd, command, args });
        created = handle.id;
        owner.created.set(created, name);
        try {
          await this.save(owner);
        } catch (error) {
          owner.created.delete(created);
          await handle.kill();
          throw error;
        }
        terminals.push({ id: created, name, cwd });
      } finally {
        this.launching.delete(name);
      }
    }
    return { workspaceId, home: this.home, created, terminals };
  }

  subscribe(
    paseo: Api,
    terminalId: string,
    desktop: boolean,
    send: (event: EditorRequest) => Promise<void>,
  ) {
    return this.serialize(async () => {
      const owner = await this.owner(paseo);
      if (!owner.created.has(terminalId)) throw new Error("Unknown ShellOS terminal");
      return owner.requests.subscribe({ terminalId, desktop, send });
    });
  }

  dispose() {
    this.current?.requests.close();
  }
}
