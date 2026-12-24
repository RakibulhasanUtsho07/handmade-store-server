import { Router } from "express";
import type { RequestHandler } from "express";

import {
  orderControllers,
  type OrderControllers,
} from "../controllers/order.controller.js";

import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";

import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validateBody.middleware.js";

import {
  createOrderSchema,
  orderIdParamsSchema,
  ordersQuerySchema,
  updateOrderStatusSchema,
} from "../validators/order.validators.js";

export const createOrderRouter = (
  controllers: OrderControllers = orderControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  // Customer places a new order.
  router.post(
    "/",
    authenticate,
    verifyRole("customer"),
    validateBody(createOrderSchema),
    controllers.createOrder
  );

  // Each logged-in role sees only its permitted order scope.
  router.get(
    "/",
    authenticate,
    validateQuery(ordersQuerySchema),
    controllers.listOrders
  );

  // Customer, seller or admin can view an accessible order.
  router.get(
    "/:orderId",
    authenticate,
    validateParams(orderIdParamsSchema),
    controllers.getOrder
  );

  // Customer can cancel pending orders.
  // Seller can approve/decline paid orders and complete approved orders.
  router.patch(
    "/:orderId/status",
    authenticate,
    verifyRole("customer", "seller"),
    validateParams(orderIdParamsSchema),
    validateBody(updateOrderStatusSchema),
    controllers.updateOrderStatus
  );

  return router;
};

export default createOrderRouter();