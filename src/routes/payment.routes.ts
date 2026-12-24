import { Router } from "express";

import type { RequestHandler } from "express";

import {
  verifyToken,
} from "../middleware/verifyToken.middleware.js";

import {
  verifyRole,
} from "../middleware/verifyRole.middleware.js";

import {
  validateParams,
} from "../middleware/validateBody.middleware.js";

import {
  orderIdParamsSchema,
} from "../validators/order.validators.js";

import {
  paymentControllers,
} from "../controllers/payment.controller.js";

import type {
  PaymentControllers,
} from "../controllers/payment.controller.js";

export const createPaymentRouter = (
  controllers: PaymentControllers = paymentControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  // Customer creates a payment session for their own order.
  router.post(
    "/orders/:orderId/session",
    authenticate,
    verifyRole("customer"),
    validateParams(orderIdParamsSchema),
    controllers.createPaymentSession
  );

  // Public gateway callbacks. Payment is never accepted
  // until server-side validation succeeds.
  router.post("/success", controllers.success);
  router.post("/fail", controllers.fail);
  router.post("/cancel", controllers.cancel);
  router.post("/ipn", controllers.ipn);

  return router;
};

export default createPaymentRouter();