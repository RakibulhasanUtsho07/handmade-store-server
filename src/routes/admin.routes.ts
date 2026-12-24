import { Router } from "express";
import type { RequestHandler } from "express";

import {
  adminControllers,
  type AdminControllers,
} from "../controllers/admin.controller.js";

import {
  verifyToken,
} from "../middleware/verifyToken.middleware.js";

import {
  verifyRole,
} from "../middleware/verifyRole.middleware.js";

import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validateBody.middleware.js";

import {
  adminUserIdParamsSchema,
  adminUsersQuerySchema,
  updateUserBlockStatusSchema,
  updateUserRoleSchema,
} from "../validators/admin.validators.js";

export const createAdminRouter = (
  controllers: AdminControllers = adminControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  // Every admin route requires a valid session and admin role.
  router.use(
    authenticate,
    verifyRole("admin")
  );

  router.get(
    "/users",
    validateQuery(adminUsersQuerySchema),
    controllers.listUsers
  );

  router.patch(
    "/users/:userId/role",
    validateParams(adminUserIdParamsSchema),
    validateBody(updateUserRoleSchema),
    controllers.updateUserRole
  );

  router.patch(
    "/users/:userId/block",
    validateParams(adminUserIdParamsSchema),
    validateBody(updateUserBlockStatusSchema),
    controllers.updateUserBlockStatus
  );

  return router;
};

export default createAdminRouter();