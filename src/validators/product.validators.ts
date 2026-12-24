import { z } from "zod";

const imageUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);

    return (
      url.protocol === "https:" ||
      url.protocol === "http:"
    );
  }, "Image URL must use HTTP or HTTPS.");

const productFields = {
  name: z.string().trim().min(2).max(120),

  description: z
    .string()
    .trim()
    .min(1)
    .max(3000),

  category: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(50),

  price: z.number().finite().positive(),

  stock: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER),

  imageUrl: imageUrlSchema,
};

export const createProductSchema = z
  .object(productFields)
  .strict();

export const updateProductSchema = z
  .object({
    name: productFields.name,
    description: productFields.description,
    category: productFields.category,
    price: productFields.price,
    imageUrl: productFields.imageUrl,
  })
  .partial()
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one product field must be provided."
  );

export const productIdParamsSchema = z
  .object({
    productId: z
      .string()
      .regex(
        /^[a-fA-F0-9]{24}$/,
        "Invalid product ID."
      ),
  })
  .strict();

const priceQuerySchema = z
  .string()
  .regex(
    /^\d+(\.\d{1,2})?$/,
    "Price must be a valid non-negative amount."
  )
  .transform(Number)
  .pipe(z.number().finite().min(0));

export const productsQuerySchema = z
  .object({
    page: z.coerce
      .number()
      .int()
      .min(1)
      .default(1),

    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(12),

    search: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional(),

    category: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(50)
      .optional(),

    minPrice: priceQuerySchema.optional(),

    maxPrice: priceQuerySchema.optional(),

    sort: z
      .enum([
        "newest",
        "price_asc",
        "price_desc",
      ])
      .default("newest"),
  })
  .strict()
  .refine(
    (data) =>
      data.minPrice === undefined ||
      data.maxPrice === undefined ||
      data.minPrice <= data.maxPrice,
    {
      message:
        "Minimum price cannot exceed maximum price.",
      path: ["minPrice"],
    }
  );

export type CreateProductInput = z.infer<
  typeof createProductSchema
>;

export type UpdateProductInput = z.infer<
  typeof updateProductSchema
>;

export type ProductIdParams = z.infer<
  typeof productIdParamsSchema
>;

export type ProductsQuery = z.infer<
  typeof productsQuerySchema
>;