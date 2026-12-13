import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const vimTitlePrefix = "Vim · ";
export const vimCopySequence = "[99;9u";

const session = z.object({ id: z.string(), cwd: z.string(), name: z.string() });
export type Session = z.infer<typeof session>;
const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), desktop: z.boolean().optional() }),
  z.object({ kind: z.literal("list") }),
  z.object({ kind: z.literal("create"), inherit: z.string().optional() }),
  z.object({ kind: z.literal("close"), id: z.string(), name: z.string() }),
]);
export const sessions = defineRpc({
  name: "shellos.sessions",
  input: action,
  output: z.object({
    workspaceId: z.string(),
    home: z.string(),
    terminals: z.array(session),
    created: z.string().nullable(),
  }),
});
export type SessionList = z.infer<typeof sessions.output>;
export type SessionAction = z.infer<typeof action>;

export const requestEditor = defineSubscription({
  name: "shellos.requests",
  input: z.object({ terminalId: z.string(), desktop: z.boolean() }),
  event: z.object({ terminalId: z.string(), requestId: z.string() }),
});

export type EditorRequest = z.infer<typeof requestEditor.event>;

export const openEditor = defineRpc({
  name: "shellos.editor",
  input: z.object({
    terminalId: z.string(),
    path: z.string().optional(),
    requestId: z.string().optional(),
    reuseId: z.string().uuid().optional(),
  }),
  output: z.object({
    port: z.number().int().min(1).max(65535),
    host: z.string().regex(/^shellos-[a-f0-9]{32}\.localhost$/),
    password: z.string().regex(/^[a-f0-9]{64}$/),
    path: z.string(),
    kind: z.enum(["folder", "file"]),
    reuseId: z.string().uuid().optional(),
  }),
});
export type EditorEndpoint = z.infer<typeof openEditor.output>;
