import { z } from "zod";
export const emailProviderSchema = z.enum(["purelymail", "ses"]);
export type EmailProvider = z.infer<typeof emailProviderSchema>;
export const emailDeliverySchema = z
  .object({
    version: z.number().int().positive(),
    activeProvider: z.enum(["none", "purelymail", "ses"]),
    purelymailEnabled: z.boolean(),
    sesEnabled: z.boolean(),
    confirmPause: z.boolean().default(false),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (
      (d.activeProvider === "purelymail" && !d.purelymailEnabled) ||
      (d.activeProvider === "ses" && !d.sesEnabled)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Enable the selected email provider or choose Pause email delivery.",
      });
    if (d.activeProvider === "none" && !d.confirmPause)
      ctx.addIssue({
        code: "custom",
        message:
          "Confirm that order emails and staff recovery emails will pause.",
      });
  });
