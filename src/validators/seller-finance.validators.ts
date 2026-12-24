import { z } from "zod";

export const sellerLedgerQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  type: z.enum(["order_earning", "refund_debit", "payout_reserved", "payout_released", "payout_paid"]).optional(),
}).strict();
export type SellerLedgerQuery = z.infer<typeof sellerLedgerQuerySchema>;

export const sellerPayoutsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["requested", "approved", "rejected", "paid"]).optional(),
}).strict();
export type SellerPayoutsQuery = z.infer<typeof sellerPayoutsQuerySchema>;

const accountNumberSchema = z
  .string()
  .trim()
  .min(5)
  .max(40)
  .regex(/^[0-9+ -]+$/, "Account number contains unsupported characters.")
  .refine(
    (value) => value.replace(/\\D/g, "").length >= 5,
    "Account number must contain at least five digits."
  );

export const createSellerPayoutSchema = z.object({
  amount: z.coerce.number().finite().positive().max(100000000).refine(
    (value) => {
      const paisa = Math.round(value * 100);
      return paisa >= 1 &&
        Number.isSafeInteger(paisa) &&
        Math.abs(value * 100 - paisa) < 0.000001;
    },
    "Amount must be at least one paisa and have at most two decimal places."
  ),
  requestKey: z.string().uuid(),
  method: z.enum(["bkash", "nagad", "bank_transfer"]),
  accountName: z.string().trim().min(2).max(100),
  accountNumber: accountNumberSchema,
  bankName: z.string().trim().min(2).max(100).optional(),
  note: z.string().trim().min(3).max(300).optional(),
}).strict().superRefine((value, context) => {
  if (value.method === "bank_transfer" && !value.bankName) {
    context.addIssue({ code: "custom", path: ["bankName"], message: "Bank name is required for bank transfers." });
  }
  if (value.method !== "bank_transfer" && value.bankName) {
    context.addIssue({ code: "custom", path: ["bankName"], message: "Bank name is only used for bank transfers." });
  }
});
export type CreateSellerPayoutInput = z.infer<typeof createSellerPayoutSchema>;

export const adminPayoutIdParamsSchema = z.object({
  payoutId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid payout ID."),
}).strict();
export type AdminPayoutIdParams = z.infer<typeof adminPayoutIdParamsSchema>;

export const adminPayoutsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["requested", "approved", "rejected", "paid"]).optional(),
  sellerId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
}).strict();
export type AdminPayoutsQuery = z.infer<typeof adminPayoutsQuerySchema>;

export const updateSellerPayoutSchema = z.object({
  action: z.enum(["approve", "reject", "mark_paid"]),
  note: z.string().trim().min(3).max(300),
  payoutReference: z.string().trim().min(3).max(100).optional(),
}).strict().superRefine((value, context) => {
  if (value.action === "mark_paid" && !value.payoutReference) {
    context.addIssue({ code: "custom", path: ["payoutReference"], message: "A transfer reference is required when marking a payout paid." });
  }
  if (value.action !== "mark_paid" && value.payoutReference) {
    context.addIssue({ code: "custom", path: ["payoutReference"], message: "Transfer reference is only accepted when marking a payout paid." });
  }
});
export type UpdateSellerPayoutInput = z.infer<typeof updateSellerPayoutSchema>;

export const reconcileSellerEarningsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(250),
  afterOrderId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
}).strict();
export type ReconcileSellerEarningsInput = z.infer<typeof reconcileSellerEarningsSchema>;
