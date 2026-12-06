import { z } from "zod";

export const paymentOptionsSchema = z
  .object({
    version: z.number().int().min(0).max(1_000_000_000),
    methods: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,63}$/),
          label: z.string().trim().min(1).max(100),
          enabled: z.boolean(),
        }),
      )
      .min(1)
      .max(20),
  })
  .superRefine((value, context) => {
    if (new Set(value.methods.map((m) => m.id)).size !== value.methods.length)
      context.addIssue({
        code: "custom",
        message: "Payment method identifiers must be unique.",
      });
    if (
      new Set(value.methods.map((m) => m.label.toLocaleLowerCase())).size !==
      value.methods.length
    )
      context.addIssue({
        code: "custom",
        message: "Give each payment method a different name.",
      });
  });
export type PaymentOptions = z.infer<typeof paymentOptionsSchema>;
export type ExternalPayment = {
  methodId: string;
  label: string;
  amount: number;
  currency: "USD";
  recordedAt: string;
  reference?: string;
  recordedBy?: string;
};
export function publicExternalPayment(
  payment: ExternalPayment | null | undefined,
) {
  if (!payment) return null;
  const { reference, recordedBy, ...visible } = payment;
  return visible;
}
export const isExternalPayment = (order: { method: string }) =>
  order.method === "external";
