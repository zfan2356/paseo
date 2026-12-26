import { z } from "zod";

export const MenuBarQuotaPreferenceSchema = z.object({
  accountId: z.string().max(2048).nullable().catch(null),
  display: z.enum(["remaining", "used", "hidden"]).catch("remaining"),
});
export type MenuBarQuotaPreference = z.infer<typeof MenuBarQuotaPreferenceSchema>;
