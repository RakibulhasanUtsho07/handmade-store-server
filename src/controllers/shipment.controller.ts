import type { RequestHandler } from "express";

import { shipmentService, type ShipmentService } from "../services/shipment.service.js";
import type { UserRole } from "../models/user.model.js";
import { AppError } from "../utils/appError.js";
import type {
  CreateShipmentInput,
  ShipmentsQuery,
  ShipmentOrderParams,
  UpdateShipmentStatusInput,
} from "../validators/shipment.validators.js";

const authenticatedUser = (
  req: Parameters<RequestHandler>[0]
): { id: string; role: UserRole } => {
  if (!req.authUser) {
    throw new AppError(401, "Authentication required.");
  }
  return { id: req.authUser.id, role: req.authUser.role };
};

export interface ShipmentControllers {
  createShipment: RequestHandler;
  updateShipmentStatus: RequestHandler;
  getShipment: RequestHandler;
  listShipments: RequestHandler;
}

export const createShipmentControllers = (
  service: ShipmentService
): ShipmentControllers => ({
  createShipment: async (req, res) => {
    const user = authenticatedUser(req);
    if (user.role !== "seller") {
      throw new AppError(403, "Seller access is required.");
    }

    const { orderId } = res.locals.validatedParams as ShipmentOrderParams;
    const input = req.body as CreateShipmentInput;
    const shipment = await service.createShipment(user.id, orderId, input);

    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({
      success: true,
      message: "Shipment created successfully.",
      data: { shipment },
    });
  },

  updateShipmentStatus: async (req, res) => {
    const user = authenticatedUser(req);
    if (user.role !== "seller") {
      throw new AppError(403, "Seller access is required.");
    }

    const { orderId } = res.locals.validatedParams as ShipmentOrderParams;
    const input = req.body as UpdateShipmentStatusInput;
    const shipment = await service.updateShipmentStatus(user.id, orderId, input);

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Shipment status updated successfully.",
      data: { shipment },
    });
  },

  getShipment: async (req, res) => {
    const user = authenticatedUser(req);
    const { orderId } = res.locals.validatedParams as ShipmentOrderParams;
    const shipment = await service.getShipment(user.id, user.role, orderId);

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: { shipment } });
  },

  listShipments: async (req, res) => {
    const user = authenticatedUser(req);
    const query = res.locals.validatedQuery as ShipmentsQuery;
    const result = await service.listShipments(user.id, user.role, query);

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: result });
  },
});

export const shipmentControllers = createShipmentControllers(shipmentService);
