import { Router } from "express";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import { validateQuery } from "../middleware/validateBody.middleware.js";
import { listAdminInventory } from "../controllers/admin-inventory.controller.js";
import { adminInventoryQuerySchema } from "../validators/admin-inventory.validators.js";

const router = Router();

router.get(
  "/",
  verifyToken,
  verifyRole("admin"),
  validateQuery(adminInventoryQuerySchema),
  listAdminInventory
);

export default router;
