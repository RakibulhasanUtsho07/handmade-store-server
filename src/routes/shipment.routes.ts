import { Router } from "express";
import type { RequestHandler } from "express";

import {
  shipmentControllers,
  type ShipmentControllers,
} from "../controllers/shipment.controller.js";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validateBody.middleware.js";
import {
  createShipmentSchema,
  shipmentOrderParamsSchema,
  shipmentsQuerySchema,
  updateShipmentStatusSchema,
} from "../validators/shipment.validators.js";

export const createShipmentRouter = (
  controllers: ShipmentControllers = shipmentControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  router.get(
    "/",
    authenticate,
    verifyRole("customer", "seller", "admin"),
    validateQuery(shipmentsQuerySchema),
    controllers.listShipments
  );

  router.get(
    "/orders/:orderId",
    authenticate,
    verifyRole("customer", "seller", "admin"),
    validateParams(shipmentOrderParamsSchema),
    controllers.getShipment
  );

  router.post(
    "/orders/:orderId",
    authenticate,
    verifyRole("seller"),
    validateParams(shipmentOrderParamsSchema),
    validateBody(createShipmentSchema),
    controllers.createShipment
  );

  router.patch(
    "/orders/:orderId/status",
    authenticate,
    verifyRole("seller"),
    validateParams(shipmentOrderParamsSchema),
    validateBody(updateShipmentStatusSchema),
    controllers.updateShipmentStatus
  );

  return router;
};

export default createShipmentRouter();
