import { z } from "zod";

const mongoIdSchema = z
  .string()
  .regex(
    /^[a-fA-F0-9]{24}$/,
    "Invalid MongoDB ID."
  );

export const createReviewSchema = z
  .object({
    rating: z
      .number()
      .int()
      .min(1)
      .max(5),

    comment: z
      .string()
      .trim()
      .min(10)
      .max(1000),
  })
  .strict();

export const updateReviewSchema = z
  .object({
    rating: z
      .number()
      .int()
      .min(1)
      .max(5)
      .optional(),

    comment: z
      .string()
      .trim()
      .min(10)
      .max(1000)
      .optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one review field must be provided."
  );

export const productReviewParamsSchema = z
  .object({
    productId: mongoIdSchema,
  })
  .strict();

export const reviewIdParamsSchema = z
  .object({
    reviewId: mongoIdSchema,
  })
  .strict();

export const reviewsQuerySchema = z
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
      .max(50)
      .default(10),

    sort: z
      .enum([
        "newest",
        "oldest",
        "rating_high",
        "rating_low",
      ])
      .default("newest"),
  })
  .strict();

export type CreateReviewInput = z.infer<
  typeof createReviewSchema
>;

export type UpdateReviewInput = z.infer<
  typeof updateReviewSchema
>;

export type ProductReviewParams = z.infer<
  typeof productReviewParamsSchema
>;

export type ReviewIdParams = z.infer<
  typeof reviewIdParamsSchema
>;

export type ReviewsQuery = z.infer<
  typeof reviewsQuerySchema
>;