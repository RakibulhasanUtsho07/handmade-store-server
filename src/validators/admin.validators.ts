import { z } from "zod";

export const adminUsersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    role: z.enum(["customer", "seller", "admin"]).optional(),
    isBlocked: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    search: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const adminUserIdParamsSchema = z
  .object({
    userId: z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid user ID."),
  })
  .strict();

export const updateUserRoleSchema = z
  .object({
    role: z.enum(["customer", "seller"]),
  })
  .strict();

export const updateUserBlockStatusSchema = z
  .object({
    isBlocked: z.boolean(),
  })
  .strict();

export type AdminUsersQuery = z.infer<
  typeof adminUsersQuerySchema
>;

export type AdminUserIdParams = z.infer<
  typeof adminUserIdParamsSchema
>;

export type UpdateUserRoleInput = z.infer<
  typeof updateUserRoleSchema
>;

export type UpdateUserBlockStatusInput = z.infer<
  typeof updateUserBlockStatusSchema
>;