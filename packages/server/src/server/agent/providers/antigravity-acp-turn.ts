import type { InitializeResponse, PromptResponse, Usage } from "@agentclientprotocol/sdk";
import { setImmediate } from "node:timers/promises";
import satisfies from "semver/functions/satisfies.js";
import { SteerBlockedError } from "../agent-sdk-types.js";

/** ACP v1 has no steering capability bit. Only opt in the server whose handoff we tested. */
export function supportsAntigravitySteering({ agentInfo }: InitializeResponse): boolean {
  return agentInfo?.name === "Antigravity ACP Server" && satisfies(agentInfo.version, ">=1.5.31");
}

interface Handoff {
  next: Promise<PromptResponse>;
  accept(): void;
  reject(error: unknown): void;
}

function combinedUsage(previous: Usage, current: Usage): Usage {
  return {
    inputTokens: previous.inputTokens + current.inputTokens,
    outputTokens: previous.outputTokens + current.outputTokens,
    totalTokens: previous.totalTokens + current.totalTokens,
    cachedReadTokens: (previous.cachedReadTokens ?? 0) + (current.cachedReadTokens ?? 0),
    cachedWriteTokens: (previous.cachedWriteTokens ?? 0) + (current.cachedWriteTokens ?? 0),
    thoughtTokens: (previous.thoughtTokens ?? 0) + (current.thoughtTokens ?? 0),
  };
}

/**
 * agy answers the previous session/prompt with end_turn when it takes another prompt.
 * Tools and streaming stay on the same turn until the last request settles.
 */
export class AntigravityAcpTurn {
  private handoff?: Handoff;
  private closed = false;

  async follow(first: Promise<PromptResponse>): Promise<PromptResponse> {
    try {
      let response = await first;
      while (this.handoff && response.stopReason === "end_turn") {
        // Drain rejections in the same ACP read before treating end_turn as acceptance.
        await setImmediate();
        if (!this.handoff) break;
        const { next, accept } = this.handoff;
        this.handoff = undefined;
        accept();
        const previous = response.usage;
        response = await next;
        if (previous) {
          response = {
            ...response,
            usage: response.usage ? combinedUsage(previous, response.usage) : previous,
          };
        }
      }
      return response;
    } finally {
      this.close();
    }
  }

  async steer(send: () => Promise<PromptResponse>, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.closed || this.handoff) throw new Error("Antigravity turn cannot take another prompt");
    const accepted = new Promise<void>((accept, reject) => {
      const next = send();
      const handoff = { next, accept, reject };
      this.handoff = handoff;
      void next.catch((error: unknown) => {
        // After handoff, follow() owns the new prompt's terminal error.
        if (this.handoff !== handoff) return;
        this.handoff = undefined;
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === -32603 &&
          error.message.includes("waiting for a permission or question answer")
        ) {
          reject(new SteerBlockedError(error.message));
        } else {
          reject(error);
        }
      });
    });
    // Timing out would hand an already submitted prompt back to the queue for a second send.
    // Stop still needs to cancel the live request if agy has already switched to it.
    const abort = () => this.handoff?.reject(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await accepted;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  close(): void {
    this.closed = true;
    this.handoff?.reject(new Error("Antigravity turn ended before the prompt handoff"));
    this.handoff = undefined;
  }
}
