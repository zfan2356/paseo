import { Platform } from "react-native";
import { z } from "zod";
import { empty, type Layout, type Pane } from "./layout.js";

const pane: z.ZodType<Pane> = z.lazy(() =>
  z.union([z.string(), z.object({ axis: z.enum(["row", "column"]), first: pane, second: pane })]),
);
const saved = z.object({
  tabs: z.array(z.object({ pane, focus: z.string() })),
  active: z.string().nullable(),
});

// Only the arrangement of opaque PTY ids belongs to this device. Never persist
// a workbench login, path, terminal contents or a process ownership claim.
export function restoreLayout(host: string): Layout {
  if (Platform.OS === "web") {
    try {
      const value = window.localStorage.getItem(`shellos.layout.${host}`);
      if (value) return saved.parse(JSON.parse(value));
    } catch {
      return empty;
    }
  }
  return empty;
}
export function saveLayout(host: string, layout: Layout) {
  if (Platform.OS !== "web") return;
  try {
    window.localStorage.setItem(`shellos.layout.${host}`, JSON.stringify(layout));
  } catch {
    /* Private browser contexts can disable storage. */
  }
}
