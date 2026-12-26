import { watch, type FSWatcher } from "node:fs";
import { readdir, readFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { EditorRequest } from "../shared/contracts.js";

interface Subscriber {
  terminalId: string;
  desktop: boolean;
  send(request: EditorRequest): Promise<void>;
}

const filename = /^(trm_[a-f0-9]{16}|[a-f0-9-]{36})\.([a-zA-Z0-9]{10})$/;
const maxAge = 60_000;

// One watcher per owner. The last focused desktop for this PTY gets first
// refusal. A short disconnect leaves the request on disk until its RPC arrives.
export class EditorRequests {
  private readonly subscribers = new Set<Subscriber>();
  private readonly sent = new Map<string, Subscriber>();
  private watcher?: FSWatcher;
  private deliveries = Promise.resolve();

  constructor(private readonly inbox: string) {}

  subscribe(subscriber: Subscriber) {
    if (!this.watcher) {
      this.watcher = watch(this.inbox, (_, name) => {
        if (!name || filename.test(name)) this.deliver();
      });
      this.watcher.on("error", () => this.close());
    }
    this.subscribers.add(subscriber);
    this.deliver();
    return () => {
      this.subscribers.delete(subscriber);
      for (const [name, recipient] of this.sent) {
        if (recipient === subscriber) this.sent.delete(name);
      }
      if (this.subscribers.size) this.deliver();
      else this.close();
    };
  }

  close() {
    this.watcher?.close();
    this.watcher = undefined;
    this.subscribers.clear();
    this.sent.clear();
  }

  async take(terminalId: string, requestId: string) {
    const name = `${terminalId}.${requestId}`;
    if (!filename.test(name)) throw new Error("Invalid Tode request");
    const file = join(this.inbox, name);
    const target = await readFile(file, "utf8");
    await unlink(file);
    this.sent.delete(name);
    return target;
  }

  async forget(terminalId: string) {
    for (const name of await readdir(this.inbox)) {
      if (!name.startsWith(`${terminalId}.`) && !name.startsWith(`.${terminalId}.`)) continue;
      this.sent.delete(name);
      await unlink(join(this.inbox, name)).catch(() => {});
    }
  }

  private deliver() {
    this.deliveries = this.deliveries
      .then(async () => {
        const files = await Promise.all(
          (await readdir(this.inbox)).map(async (name) => {
            const info = await stat(join(this.inbox, name)).catch(() => null);
            return { name, time: info?.mtimeMs ?? 0 };
          }),
        );
        for (const { name, time } of files.sort((a, b) => a.time - b.time)) {
          const match = filename.exec(name);
          if (!match) continue;
          const [, terminalId, requestId] = match;
          if (Date.now() - time > maxAge) {
            await unlink(join(this.inbox, name)).catch(() => {});
            this.sent.delete(name);
            continue;
          }
          const viewers = [...this.subscribers].filter((item) => item.terminalId === terminalId);
          const viewer = viewers.findLast((item) => item.desktop) ?? viewers.at(-1);
          if (!viewer || this.sent.has(name)) continue;
          this.sent.set(name, viewer);
          try {
            await viewer.send({ terminalId, requestId });
            if (!viewer.desktop) await this.take(terminalId, requestId);
          } catch {
            this.sent.delete(name);
          }
        }
        return undefined;
      })
      .catch(() => {});
  }
}
