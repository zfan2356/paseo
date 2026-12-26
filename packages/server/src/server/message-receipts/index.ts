import { createHash } from "node:crypto";
import type { Logger } from "pino";
import type { DaemonDatabase } from "../database/index.js";
import { ReceiptLifecycle } from "../receipt-lifecycle.js";
import { importLegacyReceipts } from "./legacy-import.js";
import { type MessageReceipt, MessageReceiptsTable } from "./receipts-table.js";

export { messageReceiptsSchema } from "./receipts-table.js";

const PRUNE_BATCH_SIZE = 5000;

export type MessageReceiptStatus = "accepted" | "pending" | "absent";

interface MessageRequestIdentity {
  agentId: string;
  messageId: string;
  request: unknown;
  legacyRequest?: unknown;
}

interface SendMessageInput extends MessageRequestIdentity {
  /**
   * Delivers the message. It awaits `beforeDispatch` immediately before the provider can receive
   * the message; a failure before that call proves nothing was submitted and leaves no receipt.
   * Returning `"queued"` hands delivery ownership to the queue, so no completed receipt is written
   * until `complete` is called on dispatch.
   */
  send: (beforeDispatch: () => Promise<void>) => Promise<"queued" | void>;
  /**
   * Only for an error that proves the provider saw no work: the pending receipt
   * is removed so the same message ID may retry. Any other error keeps the
   * receipt pending because the outcome is unknown.
   */
  isProvenNoEffect?: (error: unknown) => boolean;
}

interface AcceptMessageInput extends MessageRequestIdentity {
  /** Saves the message with its new owner. */
  admit: () => Promise<void>;
}

/** The identity `send` and `accept` compare a retried request against. */
export function fingerprintRequest(request: unknown): string {
  return digest(request);
}

export interface LegacyAgentCreation {
  fingerprint: string;
  agentId: string;
  /** `pending` when the daemon stopped before it knew whether the agent was created. */
  state: "pending" | "completed";
}

export interface MessageReceiptsOptions {
  database: DaemonDatabase;
  /** The JSON receipts of daemons from before `paseo.db`, imported once. */
  legacyDirectory: string;
  logger: Logger;
}

/** Owns message delivery receipts; creation is owned by CreationService. */
export class MessageReceipts {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly table: MessageReceiptsTable;
  private readonly lifecycle: ReceiptLifecycle;

  constructor(options: MessageReceiptsOptions) {
    const { database, legacyDirectory } = options;
    const table = new MessageReceiptsTable(database);
    const logger = options.logger.child({ module: "message-receipts" });
    this.table = table;
    this.lifecycle = new ReceiptLifecycle({
      meta: table,
      legacyDirectory,
      logger,
      pruneBatchSize: PRUNE_BATCH_SIZE,
      prune: (beforeMs, limit) => table.pruneCompleted(beforeMs, limit),
      importLegacy: (cutoffMs, signal) =>
        importLegacyReceipts({ directory: legacyDirectory, table, cutoffMs, signal, logger }),
    });
  }

  /** Imports older receipts now instead of on the first message. */
  initialize(): Promise<void> {
    return this.lifecycle.ready();
  }

  /** Stops pruning. Call before closing the database. */
  close(): void {
    this.lifecycle.close();
  }

  // COMPAT(agentRequestReceipts): added in v0.8.0, remove after 2027-03-11 once old creation receipts can expire.
  /** The receipt of an agent created under `idempotencyKey` before creation had its own store. */
  async findLegacyAgentCreation(idempotencyKey: string): Promise<LegacyAgentCreation | null> {
    await this.lifecycle.ready();
    return this.table.get(digest(["create", idempotencyKey]));
  }

  send(input: SendMessageInput): Promise<void> {
    const key = receiptKey(input);
    return this.exclusive(key, () => this.sendOnce(key, input));
  }

  /**
   * Hands a message to an owner that delivers it later. A delivered message is not handed over
   * again, and no receipt is written until that owner calls `complete`.
   */
  accept(input: AcceptMessageInput): Promise<void> {
    const key = receiptKey(input);
    return this.exclusive(key, async () => {
      if (!this.isDelivered(key, input)) await input.admit();
    });
  }

  /** Records the delivery of an accepted message, so a client's retry reads as done. */
  complete(input: { agentId: string; messageId: string; fingerprint: string }): Promise<void> {
    const { agentId, fingerprint } = input;
    const key = receiptKey(input);
    return this.exclusive(key, async () => {
      const existing = this.table.get(key);
      if (existing) {
        this.assertIdentity(existing, input);
        if (existing.state === "completed") return;
      }
      this.table.save(key, { fingerprint, agentId, state: "completed" });
    });
  }

  /** One operation per message at a time. */
  private exclusive(key: string, action: () => Promise<void>): Promise<void> {
    const previous = this.pending.get(key);
    const result = (previous ? previous.catch(() => undefined) : Promise.resolve())
      .then(() => this.lifecycle.ready())
      .then(action);
    this.pending.set(key, result);
    void result
      .finally(() => {
        if (this.pending.get(key) === result) this.pending.delete(key);
      })
      .catch(() => undefined);
    return result;
  }

  /**
   * Read the durable receipt for one delivery identity without sending,
   * loading an agent, or clearing a pending outcome.
   *
   * `accepted` means the provider accepted the turn start. `pending` means a
   * receipt exists but completion was never recorded, so the outcome is
   * unknown. `absent` only means no local receipt was found: it is not proof
   * that the request never ran, and callers must not replay on it alone.
   */
  async lookup(agentId: string, messageId: string): Promise<MessageReceiptStatus> {
    await this.lifecycle.ready();
    const key = receiptKey({ agentId, messageId });
    const existing = this.table.get(key);
    if (!existing) {
      // A send for this identity may still be preparing, before its receipt is
      // written. Report the delivery as unresolved rather than absent.
      return this.pending.has(key) ? "pending" : "absent";
    }
    if (existing.agentId !== agentId) {
      throw new Error("agent_request_receipt_identity_mismatch");
    }
    return existing.state === "completed" ? "accepted" : "pending";
  }

  private assertIdentity(
    existing: MessageReceipt,
    identity: { agentId: string; fingerprint: string },
    legacyRequest?: unknown,
  ): void {
    if (existing.agentId !== identity.agentId) {
      throw new Error("agent_request_receipt_identity_mismatch");
    }
    if (
      existing.fingerprint !== identity.fingerprint &&
      (legacyRequest === undefined || existing.fingerprint !== digest(legacyRequest))
    ) {
      throw new Error("agent_request_key_conflict");
    }
  }

  private isDelivered(
    key: string,
    input: MessageRequestIdentity,
    fingerprint = digest(input.request),
  ): boolean {
    const existing = this.table.get(key);
    if (!existing) return false;
    this.assertIdentity(existing, { agentId: input.agentId, fingerprint }, input.legacyRequest);
    if (existing.state === "completed") return true;
    // A provider may have accepted the message before its receipt was committed.
    throw new Error("agent_request_outcome_unknown");
  }

  private async sendOnce(key: string, input: SendMessageInput): Promise<void> {
    const fingerprint = digest(input.request);
    if (this.isDelivered(key, input, fingerprint)) return;
    const receipt = { fingerprint, agentId: input.agentId };
    let pending = false;
    let outcome: "queued" | void;
    try {
      outcome = await input.send(async () => {
        if (pending) return;
        this.table.save(key, { ...receipt, state: "pending" });
        pending = true;
      });
    } catch (error) {
      if (pending && input.isProvenNoEffect?.(error)) this.table.removePending(key, receipt);
      throw error;
    }
    if (outcome !== "queued") this.table.save(key, { ...receipt, state: "completed" });
  }
}

// Preserve the existing on-disk identity and shape across daemon upgrades.
function receiptKey(input: { agentId: string; messageId: string }): string {
  return digest(["send", input.agentId, input.messageId]);
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_key, candidate: unknown) => {
        if (candidate !== null && typeof candidate === "object" && !Array.isArray(candidate)) {
          return Object.fromEntries(
            Object.entries(candidate).sort(([a], [b]) => a.localeCompare(b)),
          );
        }
        return candidate;
      }),
    )
    .digest("hex");
}
