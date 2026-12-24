import { Router } from "express";

import type {
  RequestHandler,
} from "express";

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
  adminPaymentOrderParamsSchema,
  adminPaymentsQuerySchema,
  adminRefundsQuerySchema,
  reviewPaymentSchema,
  updateRefundStatusSchema,
} from "../validators/admin-payment.validators.js";

import {
  adminPaymentControllers,
} from "../controllers/admin-payment.controller.js";

import type {
  AdminPaymentControllers,
} from "../controllers/admin-payment.controller.js";

export const createAdminPaymentRouter = (
  controllers: AdminPaymentControllers =
    adminPaymentControllers,

  authenticate: RequestHandler =
    verifyToken
) => {
  const router = Router();

  // ----------------------------------------------
  // LIST PAYMENTS
  // ----------------------------------------------

  router.get(
    "/payments",
    authenticate,
    verifyRole("admin"),
    validateQuery(adminPaymentsQuerySchema),
    controllers.listPayments
  );

  // ----------------------------------------------
  // LIST REFUNDS
  // ----------------------------------------------

  router.get(
    "/refunds",
    authenticate,
    verifyRole("admin"),
    validateQuery(adminRefundsQuerySchema),
    controllers.listRefunds
  );

  // ----------------------------------------------
  // GET PAYMENT DETAILS
  // ----------------------------------------------

  router.get(
    "/payments/:orderId",
    authenticate,
    verifyRole("admin"),
    validateParams(adminPaymentOrderParamsSchema),
    controllers.getPayment
  );

  // ----------------------------------------------
  // REVIEW HIGH-RISK PAYMENT
  // ----------------------------------------------

  router.post(
    "/payments/:orderId/review",
    authenticate,
    verifyRole("admin"),
    validateParams(adminPaymentOrderParamsSchema),
    validateBody(reviewPaymentSchema),
    controllers.reviewPayment
  );

  // ----------------------------------------------
  // UPDATE REFUND STATUS
  // ----------------------------------------------

  router.patch(
    "/payments/:orderId/refund",
    authenticate,
    verifyRole("admin"),
    validateParams(adminPaymentOrderParamsSchema),
    validateBody(updateRefundStatusSchema),
    controllers.updateRefundStatus
  );

  return router;
};

export default createAdminPaymentRouter();