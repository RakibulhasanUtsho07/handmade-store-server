import { z } from "zod";

const secureUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "URL must use HTTPS.");

const nullableText = (max: number, min = 0) =>
  z.string().trim().min(min).max(max).nullable().optional();

export const sellerSlugParamsSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(60)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid storefront slug."),
  })
  .strict();

export type SellerSlugParams = z.infer<typeof sellerSlugParamsSchema>;

export const updateStorefrontSchema = z
  .object({
    storeName: z.string().trim().min(2).max(80).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(60)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),
    description: z.string().trim().min(20).max(1500).optional(),
    logoUrl: secureUrlSchema.nullable().optional(),
    bannerUrl: secureUrlSchema.nullable().optional(),
    location: nullableText(120, 2),
    contactPhone: z
      .string()
      .trim()
      .min(7)
      .max(20)
      .regex(/^\\+?[0-9][0-9\\s()-]*$/)
      .nullable()
      .optional(),
    shippingPolicy: nullableText(2000, 10),
    returnPolicy: nullableText(2000, 10),
    links: z
      .object({
        website: secureUrlSchema.nullable().optional(),
        facebook: secureUrlSchema.nullable().optional(),
        instagram: secureUrlSchema.nullable().optional(),
      })
      .strict()
      .optional(),
    isPublished: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one storefront field must be provided.",
  });

export type UpdateStorefrontInput = z.infer<typeof updateStorefrontSchema>;

export const storefrontProductsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(12),
    sort: z.enum(["newest", "price_asc", "price_desc"]).default("newest"),
  })
  .strict();

export type StorefrontProductsQuery = z.infer<
  typeof storefrontProductsQuerySchema
>;
