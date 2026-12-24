import { Router } from "express";
import type { RequestHandler } from "express";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import { validateBody, validateParams, validateQuery } from "../middleware/validateBody.middleware.js";
import {
  adminPayoutIdParamsSchema,
  adminPayoutsQuerySchema,
  reconcileSellerEarningsSchema,
  updateSellerPayoutSchema,
} from "../validators/seller-finance.validators.js";
import {
  adminPayoutControllers,
  type AdminPayoutControllers,
} from "../controllers/admin-payout.controller.js";

export const createAdminPayoutRouter = (
  controllers: AdminPayoutControllers = adminPayoutControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  router.use(authenticate, verifyRole("admin"));
  router.get("/", validateQuery(adminPayoutsQuerySchema), controllers.listPayouts);
  router.post("/reconcile", validateBody(reconcileSellerEarningsSchema), controllers.reconcileEarnings);
  router.get("/:payoutId", validateParams(adminPayoutIdParamsSchema), controllers.getPayout);
  router.patch("/:payoutId", validateParams(adminPayoutIdParamsSchema), validateBody(updateSellerPayoutSchema), controllers.updatePayout);

  return router;
};

export default createAdminPayoutRouter();
