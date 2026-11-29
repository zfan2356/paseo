import { describe, expect, test } from "vitest";

import {
  CancelAgentRequestMessageSchema,
  CancelAgentResponseMessageSchema,
  ServerInfoStatusPayloadSchema,
} from "./messages.js";

describe("conditional agent cancellation", () => {
  test("keeps the expected turn id optional for old clients", () => {
    expect(
      CancelAgentRequestMessageSchema.parse({
        type: "cancel_agent_request",
        agentId: "agent-1",
      }),
    ).toEqual({
      type: "cancel_agent_request",
      agentId: "agent-1",
    });
    expect(
      CancelAgentRequestMessageSchema.parse({
        type: "cancel_agent_request",
        agentId: "agent-1",
        requestId: "request-1",
        expectedTurnId: "turn-1",
      }),
    ).toEqual({
      type: "cancel_agent_request",
      agentId: "agent-1",
      requestId: "request-1",
      expectedTurnId: "turn-1",
    });
  });

  test("accepts structured cancellation outcomes and the capability flag", () => {
    expect(
      CancelAgentResponseMessageSchema.parse({
        type: "cancel_agent_response",
        payload: {
          requestId: "request-1",
          agentId: "agent-1",
          agent: null,
          cancelledTurnId: "turn-1",
          currentTurnId: null,
          error: null,
        },
      }).payload,
    ).toMatchObject({
      cancelledTurnId: "turn-1",
      currentTurnId: null,
    });

    expect(
      CancelAgentResponseMessageSchema.parse({
        type: "cancel_agent_response",
        payload: {
          requestId: "request-2",
          agentId: "agent-1",
          agent: null,
          currentTurnId: "turn-2",
          errorCode: "turn_mismatch",
          error: null,
        },
      }).payload,
    ).toMatchObject({
      currentTurnId: "turn-2",
      errorCode: "turn_mismatch",
    });

    expect(
      ServerInfoStatusPayloadSchema.parse({
        status: "server_info",
        serverId: "server-1",
        features: { agentTurnConditionalCancel: true },
      }).features?.agentTurnConditionalCancel,
    ).toBe(true);
  });
});
