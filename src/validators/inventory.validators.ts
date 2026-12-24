import {z} from "zod";
import {INVENTORY_MOVEMENT_ACTIONS} from "../models/inventory-movement.model.js";
const productIdSchema=z.string().regex(/^[0-9a-fA-F]{24}$/,"Invalid product ID.").transform(v=>v.toLowerCase());
export const stockAdjustmentParamsSchema=z.object({productId:productIdSchema}).strict();
export type StockAdjustmentParams=z.infer<typeof stockAdjustmentParamsSchema>;
export const stockAdjustmentSchema=z.object({
 quantityChange:z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER).refine(v=>v!==0,"Quantity change cannot be zero."),
 reason:z.string().trim().min(5).max(300),
}).strict();
export type StockAdjustmentInput=z.infer<typeof stockAdjustmentSchema>;
export const inventoryMovementsQuerySchema=z.object({
 page:z.coerce.number().int().min(1).default(1),
 limit:z.coerce.number().int().min(1).max(100).default(25),
 productId:productIdSchema.optional(),
 action:z.enum(INVENTORY_MOVEMENT_ACTIONS).optional(),
}).strict();
export type InventoryMovementsQuery=z.infer<typeof inventoryMovementsQuerySchema>;
