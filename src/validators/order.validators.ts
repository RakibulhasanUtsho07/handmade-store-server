import { z } from "zod";

const orderItemInputSchema = z
  .object({
    productId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Invalid product ID.")
      .transform((value) => value.toLowerCase()),
    quantity: z.number().int().min(1).max(1000),
  })
  .strict();

export const createOrderSchema = z
  .object({
    items: z.array(orderItemInputSchema).min(1).max(20),
    address: z.string().trim().min(5).max(500),
    phone: z
      .string()
      .trim()
      .min(7)
      .max(20)
      .regex(/^\+?[0-9][0-9\s()-]*$/, "Invalid phone number."),
  })
  .strict()
  .superRefine((value, context) => {
    const productIds = new Set<string>();

    value.items.forEach((item, index) => {
      if (productIds.has(item.productId)) {
        context.addIssue({
          code: "custom",
          path: ["items", index, "productId"],
          message: "Duplicate products are not allowed.",
        });
      }

      productIds.add(item.productId);
    });
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const orderIdParamsSchema = z
  .object({
    orderId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Invalid order ID.")
      .transform((value) => value.toLowerCase()),
  })
  .strict();

export type OrderIdParams = z.infer<typeof orderIdParamsSchema>;

export const ordersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(12),
    status: z
      .enum([
        "pending",
        "paid",
        "approved",
        "completed",
        "cancelled",
      ])
      .optional(),
  })
  .strict();

export type OrdersQuery = z.infer<typeof ordersQuerySchema>;

export const updateOrderStatusSchema = z
  .object({
    status: z.enum(["approved", "completed", "cancelled"]),
  })
  .strict();

export type UpdateOrderStatusInput = z.infer<
  typeof updateOrderStatusSchema
>;