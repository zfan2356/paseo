import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { writeJsonFileAtomic } from "../atomic-file.js";

const ReceiptSchema = z.object({
  fingerprint: z.string(),
  state: z.enum(["pending", "completed"]),
  agentId: z.string(),
});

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

/** Owns message delivery receipts; creation is owned by CreationService. */
export class MessageReceipts {
  private readonly pending = new Map<string, Promise<void>>();
  constructor(private readonly directory: string) {}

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
      if (!(await this.isDelivered(key, input))) await input.admit();
    });
  }

  /** Records the delivery of an accepted message, so a client's retry reads as done. */
  complete(input: { agentId: string; messageId: string; fingerprint: string }): Promise<void> {
    const { agentId, fingerprint } = input;
    const key = receiptKey(input);
    return this.exclusive(key, async () => {
      const file = this.file(key);
      const existing = await readReceipt(file);
      if (existing) {
        this.assertIdentity(existing, input);
        if (existing.state === "completed") return;
      }
      await writeJsonFileAtomic(file, { fingerprint, agentId, state: "completed" });
    });
  }

  /** One operation per message at a time. */
  private exclusive(key: string, action: () => Promise<void>): Promise<void> {
    const previous = this.pending.get(key);
    const result = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(action);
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
    const key = receiptKey({ agentId, messageId });
    const existing = await readReceipt(this.file(key));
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

  private file(key: string): string {
    return path.join(this.directory, `${key}.json`);
  }

  private assertIdentity(
    existing: z.infer<typeof ReceiptSchema>,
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

  private async isDelivered(
    key: string,
    input: MessageRequestIdentity,
    fingerprint = digest(input.request),
  ): Promise<boolean> {
    const existing = await readReceipt(this.file(key));
    if (!existing) return false;
    this.assertIdentity(existing, { agentId: input.agentId, fingerprint }, input.legacyRequest);
    if (existing.state === "completed") return true;
    // A provider may have accepted the message before its receipt was committed.
    throw new Error("agent_request_outcome_unknown");
  }

  private async sendOnce(key: string, input: SendMessageInput): Promise<void> {
    const file = this.file(key);
    const fingerprint = digest(input.request);
    if (await this.isDelivered(key, input, fingerprint)) return;
    const receipt = { fingerprint, agentId: input.agentId };
    let pending: Promise<void> | null = null;
    let outcome: "queued" | void;
    try {
      outcome = await input.send(() => {
        pending ??= writeJsonFileAtomic(file, { ...receipt, state: "pending" });
        return pending;
      });
    } catch (error) {
      if (pending && input.isProvenNoEffect?.(error)) await rm(file, { force: true });
      throw error;
    }
    if (outcome !== "queued") {
      await writeJsonFileAtomic(file, { ...receipt, state: "completed" });
    }
  }
}

// Preserve the existing on-disk identity and shape across daemon upgrades.
function receiptKey(input: { agentId: string; messageId: string }): string {
  return digest(["send", input.agentId, input.messageId]);
}

async function readReceipt(file: string): Promise<z.infer<typeof ReceiptSchema> | null> {
  try {
    return ReceiptSchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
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
