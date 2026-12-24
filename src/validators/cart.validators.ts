import { z } from "zod";

const productIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid product ID.")
  .transform((value) => value.toLowerCase());

const quantitySchema = z
  .number()
  .int()
  .min(1)
  .max(1000);

export const addCartItemSchema = z
  .object({
    productId: productIdSchema,
    quantity: quantitySchema,
  })
  .strict();

export type AddCartItemInput = z.infer<typeof addCartItemSchema>;

export const updateCartItemSchema = z
  .object({
    quantity: quantitySchema,
  })
  .strict();

export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;

export const cartProductParamsSchema = z
  .object({
    productId: productIdSchema,
  })
  .strict();

export type CartProductParams = z.infer<typeof cartProductParamsSchema>;

export const cartCheckoutSchema = z
  .object({
    address: z.string().trim().min(5).max(500),
    phone: z
      .string()
      .trim()
      .min(7)
      .max(20)
      .regex(/^\+?[0-9][0-9\s()-]*$/, "Invalid phone number."),
  })
  .strict();

export type CartCheckoutInput = z.infer<typeof cartCheckoutSchema>;
