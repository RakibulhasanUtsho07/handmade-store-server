import { Router } from "express";
import type { RequestHandler } from "express";

import {
  dashboardControllers,
  type DashboardControllers,
} from "../controllers/dashboard.controller.js";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import { validateQuery } from "../middleware/validateBody.middleware.js";
import { dashboardQuerySchema } from "../validators/dashboard.validators.js";

export const createDashboardRouter = (
  controllers: DashboardControllers = dashboardControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  router.get(
    "/stats",
    authenticate,
    verifyRole("admin", "seller", "customer"),
    validateQuery(dashboardQuerySchema),
    controllers.getStats
  );

  return router;
};

export default createDashboardRouter();
