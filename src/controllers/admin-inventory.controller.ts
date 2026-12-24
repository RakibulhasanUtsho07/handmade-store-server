import type { RequestHandler } from "express";
import { adminInventoryService } from "../services/admin-inventory.service.js";
import type { AdminInventoryResult } from "../services/admin-inventory.service.js";
import type { AdminInventoryQuery } from "../validators/admin-inventory.validators.js";

export interface AdminInventoryService {
  listInventory(query: AdminInventoryQuery): Promise<AdminInventoryResult>;
}

export interface AdminInventoryControllers {
  listInventory: RequestHandler;
}

export const createAdminInventoryControllers = (
  service: AdminInventoryService = adminInventoryService,
): AdminInventoryControllers => ({
  listInventory: async (_req, res) => {
    const query = res.locals.validatedQuery as AdminInventoryQuery;
    const result = await service.listInventory(query);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: result });
  },
});

export const adminInventoryControllers = createAdminInventoryControllers();
