import type { RequestHandler } from "express";
import { adminInventoryService } from "../services/admin-inventory.service.js";
import type { AdminInventoryQuery } from "../validators/admin-inventory.validators.js";

export const listAdminInventory: RequestHandler = async (_req, res) => {
  const query = res.locals.validatedQuery as AdminInventoryQuery;
  const result = await adminInventoryService.listInventory(query);
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ success: true, data: result });
};
