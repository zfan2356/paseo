import { createHash } from "node:crypto";
import { mkdir, readdir, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { createTempDir } from "../../test-utils/temp-dir.js";
import type { RecordedQuery } from "../test-utils/database.js";
import {
  closeAfterTest,
  createTestMessageReceipts,
  openTestReceiptDatabase,
  planFor,
  recordQueries,
} from "../test-utils/receipt-stores.js";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { fingerprintRequest, MessageReceipts } from "./index.js";

afterEach(() => {
  vi.useRealTimers();
});
async function fixture() {
  const directory = await createTempDir("agent-requests-");
  return { directory, requests: createTestMessageReceipts(directory) };
}

/** Receipts in a database file, which `shutDown` closes so the next call reads it from disk. */
function startDaemon(directory: string) {
  const database = openTestReceiptDatabase(path.join(directory, "paseo.db"));
  const requests = closeAfterTest(
    new MessageReceipts({
      database,
      legacyDirectory: path.join(directory, "agent-requests"),
      logger: createTestLogger(),
    }),
  );
  function shutDown(): void {
    requests.close();
    database.close();
  }
  return { requests, shutDown };
}

test("message retries survive a restart without submitting twice", async () => {
  const directory = await createTempDir("agent-requests-");
  const daemon = startDaemon(directory);
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: { text: "hello" },
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
    },
  };
  await Promise.all([daemon.requests.send(input), daemon.requests.send(input)]);
  daemon.shutDown();
  const restarted = startDaemon(directory);
  await restarted.requests.send(input);
  expect(deliveries).toBe(1);
  await restarted.requests.send({ ...input, agentId: "another" });
  expect(deliveries).toBe(2);
});

test("queue completion preserves a receipt for a different request under the same ID", async () => {
  const { requests } = await fixture();
  const identity = { agentId: "agent", messageId: "message" };
  await requests.send({
    ...identity,
    request: { operation: "send_if_idle" },
    send: async () => {},
  });
  await expect(
    requests.complete({ ...identity, fingerprint: fingerprintRequest({ operation: "queue" }) }),
  ).rejects.toThrow("agent_request_key_conflict");
  expect(await requests.lookup(identity.agentId, identity.messageId)).toBe("accepted");
});

test("an old direct receipt also suppresses queue admission on retry", async () => {
  const { requests } = await fixture();
  const identity = { agentId: "agent", messageId: "message" };
  const legacyRequest = { prompt: "hello", activeTurnBehavior: "steer" };
  await requests.send({ ...identity, request: legacyRequest, send: async () => {} });

  await requests.accept({
    ...identity,
    request: { ...legacyRequest, operation: "send_agent_message", activeTurnBehavior: "queue" },
    legacyRequest,
    admit: async () => {
      throw new Error("Unexpected queue admission");
    },
  });
  expect(await requests.lookup(identity.agentId, identity.messageId)).toBe("accepted");
});

test("ambiguous provider delivery is never blindly replayed after restart", async () => {
  const directory = await createTempDir("agent-requests-");
  const daemon = startDaemon(directory);
  let deliveries = 0;
  const input = {
    agentId: "agent",
    messageId: "arrival",
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries++;
      throw new Error("connection lost");
    },
  };
  await expect(daemon.requests.send(input)).rejects.toThrow("connection lost");
  daemon.shutDown();
  await expect(startDaemon(directory).requests.send(input)).rejects.toThrow(
    "agent_request_outcome_unknown",
  );
  expect(deliveries).toBe(1);
});

test("a send that fails before beforeDispatch can be retried with the same message", async () => {
  const { requests, directory } = await fixture();
  let available = false;
  let sends = 0;
  const input = {
    agentId: "agent",
    messageId: "message",
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      if (!available) throw new Error("mode change failed");
      await beforeDispatch();
      sends++;
    },
  };
  await expect(requests.send(input)).rejects.toThrow("mode change failed");
  available = true;
  await createTestMessageReceipts(directory).send(input);
  available = false;
  await requests.send(input);
  expect(sends).toBe(1);
});

test("a proven no-effect rejection removes the receipt so the same id can retry", async () => {
  const { requests, directory } = await fixture();
  let busy = true;
  let sends = 0;
  const input = {
    agentId: "agent",
    messageId: "message",
    request: {},
    isProvenNoEffect: (error: unknown) => error instanceof Error && error.message === "agent_busy",
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      sends++;
      if (busy) throw new Error("agent_busy");
    },
  };
  await expect(requests.send(input)).rejects.toThrow("agent_busy");
  busy = false;
  await createTestMessageReceipts(directory).send(input);
  expect(sends).toBe(2);
});

async function databaseFixture() {
  const directory = await createTempDir("agent-requests-");
  const database = openTestReceiptDatabase();
  const requests = closeAfterTest(
    new MessageReceipts({
      database,
      legacyDirectory: path.join(directory, "agent-requests"),
      logger: createTestLogger(),
    }),
  );
  return { database, requests, directory };
}

test("lookup reports completed, pending, and absent without changing receipts", async () => {
  const { requests, database } = await databaseFixture();
  const snapshot = () =>
    database.read((sql) => sql.all("SELECT * FROM message_receipts ORDER BY receipt_key"));
  const completed = {
    agentId: "agent",
    messageId: "completed",
    request: {},
    send: async () => undefined,
  };
  await requests.send(completed);
  const ambiguous = {
    agentId: "agent",
    messageId: "pending",
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      throw new Error("connection lost");
    },
  };
  await expect(requests.send(ambiguous)).rejects.toThrow("connection lost");

  const before = snapshot();
  expect(await requests.lookup("agent", "completed")).toBe("accepted");
  expect(await requests.lookup("agent", "pending")).toBe("pending");
  expect(await requests.lookup("agent", "missing")).toBe("absent");
  expect(snapshot()).toEqual(before);

  // Lookup must not clear the ambiguity or make the identity retryable.
  await expect(requests.send(ambiguous)).rejects.toThrow("agent_request_outcome_unknown");
});

test("lookup isolates the same message ID across agents", async () => {
  const { requests } = await fixture();
  let sends = 0;
  const send = (agentId: string) =>
    requests.send({
      agentId,
      messageId: "shared",
      request: {},
      send: async () => {
        sends++;
      },
    });
  await send("agent-a");
  expect(await requests.lookup("agent-a", "shared")).toBe("accepted");
  expect(await requests.lookup("agent-b", "shared")).toBe("absent");
  expect(sends).toBe(1);

  await send("agent-b");
  expect(await requests.lookup("agent-a", "shared")).toBe("accepted");
  expect(await requests.lookup("agent-b", "shared")).toBe("accepted");
  expect(sends).toBe(2);
});

test("lookup reports an in-flight send as pending instead of absent", async () => {
  const { requests } = await fixture();
  let release!: () => void;
  const prepared = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const preparing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const sending = requests.send({
    agentId: "agent",
    messageId: "message",
    request: {},
    send: async (beforeDispatch) => {
      started();
      await prepared;
      await beforeDispatch();
    },
  });
  await preparing;
  expect(await requests.lookup("agent", "message")).toBe("pending");
  release();
  await sending;
  expect(await requests.lookup("agent", "message")).toBe("accepted");
});

test("lookup does not create the receipt directory", async () => {
  const { directory, requests } = await databaseFixture();
  const missing = path.join(directory, "agent-requests");

  expect(await requests.lookup("agent", "message")).toBe("absent");
  await expect(stat(missing)).rejects.toMatchObject({ code: "ENOENT" });
});

test("lookup rejects a receipt recorded for another agent identity", async () => {
  const { requests, database } = await databaseFixture();
  const send = (agentId: string) =>
    requests.send({ agentId, messageId: "shared", request: {}, send: async () => undefined });
  await send("agent-a");
  await send("agent-b");
  database.write((sql) =>
    sql.run("UPDATE message_receipts SET agent_id = 'agent-a' WHERE agent_id = 'agent-b'"),
  );

  await expect(requests.lookup("agent-b", "shared")).rejects.toThrow(
    "agent_request_receipt_identity_mismatch",
  );
});

test("lookup rejects a corrupted receipt instead of reporting absent", async () => {
  const { requests, database } = await databaseFixture();
  await requests.send({
    agentId: "agent",
    messageId: "message",
    request: {},
    send: async () => undefined,
  });
  database.write((sql) => sql.run("UPDATE message_receipts SET state = 'corrupt'"));

  await expect(requests.lookup("agent", "message")).rejects.toThrow();
});

test("a send failure that is not proven no-effect stays ambiguous", async () => {
  const { requests, directory } = await fixture();
  let sends = 0;
  const input = {
    agentId: "agent",
    messageId: "message",
    request: {},
    isProvenNoEffect: (error: unknown) => error instanceof Error && error.message === "agent_busy",
    send: async (beforeDispatch: () => Promise<void>) => {
      sends++;
      await beforeDispatch();
      throw new Error("provider connection lost");
    },
  };
  await expect(requests.send(input)).rejects.toThrow("provider connection lost");
  await expect(createTestMessageReceipts(directory).send(input)).rejects.toThrow(
    "agent_request_outcome_unknown",
  );
  expect(sends).toBe(1);
});

test("a send that defers to the queue does not write a completed receipt until complete is called", async () => {
  const { requests, directory } = await fixture();
  let attempts = 0;
  const request = { prompt: "edit" };
  const input = {
    agentId: "agent",
    messageId: "deferred",
    request,
    send: async () => {
      attempts++;
      return "queued" as const;
    },
  };
  await requests.send(input);
  // Retrying before delivery completes is not suppressed by a premature completed receipt.
  await createTestMessageReceipts(directory).send(input);
  expect(attempts).toBe(2);

  // Once the queue completes delivery, retries observe the completed receipt.
  await requests.complete({
    agentId: "agent",
    messageId: "deferred",
    fingerprint: fingerprintRequest(request),
  });
  await createTestMessageReceipts(directory).send(input);
  expect(attempts).toBe(2);
});

const DAY_MS = 24 * 60 * 60 * 1000;

function deliveringInput(messageId: string, deliveries: string[]) {
  return {
    agentId: "agent",
    messageId,
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      deliveries.push(messageId);
    },
  };
}

function lostInput(messageId: string) {
  return {
    agentId: "agent",
    messageId,
    request: {},
    send: async (beforeDispatch: () => Promise<void>) => {
      await beforeDispatch();
      throw new Error("connection lost");
    },
  };
}

test("completed receipts are pruned after 14 days, pending ones never", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const { requests } = await fixture();
  const deliveries: string[] = [];
  await requests.send(deliveringInput("done", deliveries));
  await expect(requests.send(lostInput("lost"))).rejects.toThrow("connection lost");

  await vi.advanceTimersByTimeAsync(13 * DAY_MS);
  await requests.send(deliveringInput("done", deliveries));
  expect(deliveries).toEqual(["done"]);

  await vi.advanceTimersByTimeAsync(2 * DAY_MS);
  await requests.send(deliveringInput("done", deliveries));
  expect(deliveries).toEqual(["done", "done"]);
  await expect(requests.send(lostInput("lost"))).rejects.toThrow("agent_request_outcome_unknown");
  requests.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("imports the JSON receipts, keeping every pending one and recent completed ones", async () => {
  const { requests, directory } = await fixture();
  const legacy = path.join(directory, "agent-requests");
  await mkdir(legacy);
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  async function writeReceipt(messageId: string, state: string, ageDays: number) {
    const file = path.join(legacy, `${hash(["send", "agent", messageId])}.json`);
    const receipt = { fingerprint: fingerprintRequest({}), agentId: "agent", state };
    await writeFile(file, JSON.stringify(receipt));
    const modified = new Date(Date.now() - ageDays * DAY_MS);
    await utimes(file, modified, modified);
  }
  await writeReceipt("done", "completed", 1);
  await writeReceipt("expired", "completed", 15);
  await writeReceipt("lost", "pending", 90);
  await writeFile(path.join(legacy, `${hash("corrupt")}.json`), "{");

  const deliveries: string[] = [];
  await requests.send(deliveringInput("done", deliveries));
  await requests.send(deliveringInput("expired", deliveries));
  await expect(requests.send(lostInput("lost"))).rejects.toThrow("agent_request_outcome_unknown");

  expect(deliveries).toEqual(["expired"]);
  expect(await readdir(directory)).toEqual(["agent-requests.migrated"]);
});

test("receipt lookups and pruning use their indexes", async () => {
  const { directory } = await fixture();
  const database = openTestReceiptDatabase();
  const queries: RecordedQuery[] = [];
  const requests = new MessageReceipts({
    database: recordQueries(database, queries),
    legacyDirectory: path.join(directory, "agent-requests"),
    logger: createTestLogger(),
  });
  await requests.send(deliveringInput("done", []));
  requests.close();
  expect(planFor(database, queries, "SELECT", "message_receipts")).toMatch(
    /SEARCH message_receipts USING/,
  );
  expect(planFor(database, queries, "DELETE", "message_receipts")).toContain(
    "idx_message_receipts_prune",
  );
});
