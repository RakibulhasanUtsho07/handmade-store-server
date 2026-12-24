import { z } from "zod";

export const adminPaymentOrderParamsSchema = z
  .object({
    orderId: z
      .string()
      .regex(
        /^[a-fA-F0-9]{24}$/,
        "Invalid order ID."
      ),
  })
  .strict();

export const adminPaymentsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),

    status: z
      .enum([
        "pending",
        "paid",
        "failed",
        "refund_due",
        "under_review",
        "refunded",
      ])
      .optional(),

    search: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const adminRefundsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),

    status: z
      .enum([
        "due",
        "processing",
        "refunded",
        "failed",
      ])
      .optional(),

    search: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const reviewPaymentSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().min(3).max(300),
  })
  .strict();

// The gateway controls the final refund status.
// Admin can only initiate or query the real gateway refund.
export const updateRefundStatusSchema = z
  .object({
    action: z.enum(["initiate", "check"]),
    note: z.string().trim().min(3).max(300),
  })
  .strict();

export type AdminPaymentOrderParams = z.infer<
  typeof adminPaymentOrderParamsSchema
>;

export type AdminPaymentsQuery = z.infer<
  typeof adminPaymentsQuerySchema
>;

export type AdminRefundsQuery = z.infer<
  typeof adminRefundsQuerySchema
>;

export type ReviewPaymentInput = z.infer<
  typeof reviewPaymentSchema
>;

export type UpdateRefundStatusInput = z.infer<
  typeof updateRefundStatusSchema
>;