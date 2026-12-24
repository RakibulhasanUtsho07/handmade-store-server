import { z } from "zod";

export const adminInventoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(120).optional(),
  stock: z.enum(["all", "in_stock", "low_stock", "out_of_stock"]).default("all"),
  category: z.string().trim().min(2).max(50).optional(),
}).strict();

export type AdminInventoryQuery = z.infer<typeof adminInventoryQuerySchema>;
