import { Router } from "express";
import type { RequestHandler } from "express";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import { validateQuery } from "../middleware/validateBody.middleware.js";
import {
  adminInventoryControllers,
  type AdminInventoryControllers,
} from "../controllers/admin-inventory.controller.js";
import { adminInventoryQuerySchema } from "../validators/admin-inventory.validators.js";

export const createAdminInventoryRouter = (
  controllers: AdminInventoryControllers = adminInventoryControllers,
  authenticate: RequestHandler = verifyToken,
) => {
  const router = Router();

  router.get(
    "/",
    authenticate,
    verifyRole("admin"),
    validateQuery(adminInventoryQuerySchema),
    controllers.listInventory,
  );

  return router;
};

export default createAdminInventoryRouter();
