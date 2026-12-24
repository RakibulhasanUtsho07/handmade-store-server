import mongoose, { Types } from "mongoose";

import Order from "../models/order.model.js";
import Shipment from "../models/shipment.model.js";
import type {
  ShipmentEventRecord,
  ShipmentRecord,
  ShipmentStatus,
} from "../models/shipment.model.js";
import type { UserRole } from "../models/user.model.js";
import { AppError } from "../utils/appError.js";
import { ensureSellerWallet, creditCompletedOrderEarning } from "./seller-finance.service.js";
import type {
  CreateShipmentInput,
  ShipmentsQuery,
  UpdateShipmentStatusInput,
} from "../validators/shipment.validators.js";

export interface ShipmentResponse {
  id: string;
  orderId: string;
  customerId: string;
  sellerId: string;
  carrier: string;
  trackingNumber: string;
  trackingUrl?: string;
  estimatedDeliveryAt?: Date;
  status: ShipmentStatus;
  history: Array<{
    status: ShipmentStatus;
    note: string;
    location?: string;
    actorId: string;
    at: Date;
  }>;
  createdBy: string;
  deliveredAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ShipmentsResult {
  shipments: ShipmentResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ShipmentService {
  createShipment(
    sellerId: string,
    orderId: string,
    input: CreateShipmentInput
  ): Promise<ShipmentResponse>;
  updateShipmentStatus(
    sellerId: string,
    orderId: string,
    input: UpdateShipmentStatusInput
  ): Promise<ShipmentResponse>;
  getShipment(
    actorId: string,
    role: UserRole,
    orderId: string
  ): Promise<ShipmentResponse>;
  listShipments(
    actorId: string,
    role: UserRole,
    query: ShipmentsQuery
  ): Promise<ShipmentsResult>;
}

const ALLOWED_TRANSITIONS: Record<ShipmentStatus, readonly ShipmentStatus[]> = {
  processing: ["shipped"],
  shipped: ["in_transit", "out_for_delivery", "delivery_failed"],
  in_transit: ["out_for_delivery", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivered: [],
  delivery_failed: ["out_for_delivery"],
};

const toResponse = (
  shipment: ShipmentRecord & { _id: Types.ObjectId }
): ShipmentResponse => ({
  id: shipment._id.toString(),
  orderId: shipment.orderId.toString(),
  customerId: shipment.customerId.toString(),
  sellerId: shipment.sellerId.toString(),
  carrier: shipment.carrier,
  trackingNumber: shipment.trackingNumber,
  ...(shipment.trackingUrl ? { trackingUrl: shipment.trackingUrl } : {}),
  ...(shipment.estimatedDeliveryAt
    ? { estimatedDeliveryAt: shipment.estimatedDeliveryAt }
    : {}),
  status: shipment.status,
  history: shipment.history.map((event: ShipmentEventRecord) => ({
    status: event.status,
    note: event.note,
    ...(event.location ? { location: event.location } : {}),
    actorId: event.actorId.toString(),
    at: event.at,
  })),
  createdBy: shipment.createdBy.toString(),
  ...(shipment.deliveredAt ? { deliveredAt: shipment.deliveredAt } : {}),
  ...(shipment.createdAt ? { createdAt: shipment.createdAt } : {}),
  ...(shipment.updatedAt ? { updatedAt: shipment.updatedAt } : {}),
});

const actorObjectId = (actorId: string, role: UserRole): Types.ObjectId => {
  if (!Types.ObjectId.isValid(actorId)) {
    throw new AppError(401, "Authentication required.");
  }
  if (!["customer", "seller", "admin"].includes(role)) {
    throw new AppError(403, "Access denied.");
  }
  return new Types.ObjectId(actorId);
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

const formatStatus = (status: ShipmentStatus): string =>
  status.replaceAll("_", " ");

export const createShipmentService = (): ShipmentService => ({
  async createShipment(sellerId, orderId, input) {
    if (!Types.ObjectId.isValid(sellerId)) {
      throw new AppError(401, "Authentication required.");
    }
    if (!Types.ObjectId.isValid(orderId)) {
      throw new AppError(400, "Invalid order ID.");
    }
    if (
      input.estimatedDeliveryAt &&
      input.estimatedDeliveryAt.getTime() <= Date.now()
    ) {
      throw new AppError(400, "Estimated delivery must be in the future.");
    }

    const sellerObjectId = new Types.ObjectId(sellerId);
    const orderObjectId = new Types.ObjectId(orderId);
    const actorObjectId = sellerObjectId;
    const shipmentId = new Types.ObjectId();
    const now = new Date();

    await Promise.all([Order.init(), Shipment.init()]);
    const session = await mongoose.startSession();
    let result: ShipmentResponse | null = null;

    try {
      await session.withTransaction(async () => {
        result = null;

        const order = await Order.findOne({
          _id: orderObjectId,
          sellerId: sellerObjectId,
          "payment.status": "paid",
        }).session(session);

        if (!order) {
          throw new AppError(404, "Paid order not found.");
        }
        if (order.status !== "approved") {
          throw new AppError(
            409,
            "A shipment can only be created for an approved order."
          );
        }

        const existing = await Shipment.findOne({
          orderId: orderObjectId,
        }).session(session);

        if (existing) {
          throw new AppError(409, "A shipment already exists for this order.");
        }

        const initialEvent: ShipmentEventRecord = {
          status: "processing",
          note: "Shipment information created.",
          actorId: actorObjectId,
          at: now,
        };

        const [created] = await Shipment.create(
          [
            {
              _id: shipmentId,
              orderId: orderObjectId,
              customerId: order.customerId,
              sellerId: sellerObjectId,
              carrier: input.carrier,
              trackingNumber: input.trackingNumber,
              ...(input.trackingUrl ? { trackingUrl: input.trackingUrl } : {}),
              ...(input.estimatedDeliveryAt
                ? { estimatedDeliveryAt: input.estimatedDeliveryAt }
                : {}),
              status: "processing",
              history: [initialEvent],
              createdBy: actorObjectId,
            },
          ],
          { session }
        );

        if (!created) {
          throw new Error("Shipment creation returned no document.");
        }

        result = toResponse(created);
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(409, "A shipment already exists for this order.");
      }
      throw error;
    } finally {
      await session.endSession();
    }

    if (!result) {
      throw new Error("Shipment transaction completed without a shipment.");
    }
    return result;
  },

  async updateShipmentStatus(sellerId, orderId, input) {
    if (!Types.ObjectId.isValid(sellerId)) {
      throw new AppError(401, "Authentication required.");
    }
    if (!Types.ObjectId.isValid(orderId)) {
      throw new AppError(400, "Invalid order ID.");
    }

    const sellerObjectId = new Types.ObjectId(sellerId);
    const orderObjectId = new Types.ObjectId(orderId);
    const now = new Date();

    await Promise.all([Order.init(), Shipment.init()]);

    // A shipment delivery can complete an approved paid order without
    // passing through updateOrderStatus. Initialize the wallet first.
    if (input.status === "delivered") {
      const completionCandidate = await Order.findOne({
        _id: orderObjectId,
        sellerId: sellerObjectId,
        status: "approved",
        "payment.status": "paid",
      }).select("_id sellerId").lean();
      if (completionCandidate) {
        await ensureSellerWallet(completionCandidate.sellerId);
      }
    }

    const session = await mongoose.startSession();
    let result: ShipmentResponse | null = null;

    try {
      await session.withTransaction(async () => {
        result = null;

        const shipment = await Shipment.findOne({
          orderId: orderObjectId,
          sellerId: sellerObjectId,
        }).session(session);

        if (!shipment) {
          throw new AppError(404, "Shipment not found.");
        }

        const nextStatus = input.status as ShipmentStatus;
        if (!ALLOWED_TRANSITIONS[shipment.status].includes(nextStatus)) {
          throw new AppError(
            409,
            `Cannot move shipment from "${shipment.status}" to "${nextStatus}".`
          );
        }

        const order = await Order.findOne({
          _id: orderObjectId,
          sellerId: sellerObjectId,
          "payment.status": "paid",
        }).session(session);

        if (!order) {
          throw new AppError(409, "The paid order is no longer available.");
        }

        const event: ShipmentEventRecord = {
          status: nextStatus,
          note: input.note ?? `Shipment status updated to ${formatStatus(nextStatus)}.`,
          ...(input.location ? { location: input.location } : {}),
          actorId: sellerObjectId,
          at: now,
        };

        const updated = await Shipment.findOneAndUpdate(
          {
            _id: shipment._id,
            status: shipment.status,
          },
          {
            $set: {
              status: nextStatus,
              ...(nextStatus === "delivered" ? { deliveredAt: now } : {}),
            },
            $push: { history: event },
          },
          {
            returnDocument: "after",
            runValidators: true,
            session,
          }
        );

        if (!updated) {
          throw new AppError(
            409,
            "Shipment changed during this update. Refresh and try again."
          );
        }

        if (nextStatus === "delivered" && order.status === "approved") {
          const completion = await Order.updateOne(
            {
              _id: orderObjectId,
              sellerId: sellerObjectId,
              status: "approved",
              "payment.status": "paid",
            },
            {
              $set: { status: "completed" },
              $push: {
                statusHistory: {
                  status: "completed",
                  actorId: sellerObjectId,
                  note: "Order completed after shipment delivery was confirmed.",
                  at: now,
                },
              },
            },
            { session }
          );

          if (completion.matchedCount !== 1) {
            throw new AppError(
              409,
              "Order status changed while delivery was being confirmed."
            );
          }

          await creditCompletedOrderEarning(
            order._id,
            order.sellerId,
            order.total,
            order.payment.status,
            session,
            sellerObjectId
          );
        } else if (
          nextStatus === "delivered" &&
          order.status !== "completed"
        ) {
          throw new AppError(
            409,
            "Only an approved order can be completed by delivery."
          );
        }

        result = toResponse(updated);
      });
    } finally {
      await session.endSession();
    }

    if (!result) {
      throw new Error("Shipment update completed without a result.");
    }
    return result;
  },

  async getShipment(actorId, role, orderId) {
    const actor = actorObjectId(actorId, role);
    if (!Types.ObjectId.isValid(orderId)) {
      throw new AppError(400, "Invalid order ID.");
    }

    const scope =
      role === "customer"
        ? { customerId: actor }
        : role === "seller"
          ? { sellerId: actor }
          : {};

    const shipment = await Shipment.findOne({
      orderId: new Types.ObjectId(orderId),
      ...scope,
    }).lean();

    if (!shipment) {
      throw new AppError(404, "Shipment not found.");
    }

    return toResponse(shipment as ShipmentRecord & { _id: Types.ObjectId });
  },

  async listShipments(actorId, role, query) {
    const actor = actorObjectId(actorId, role);
    const scope =
      role === "customer"
        ? { customerId: actor }
        : role === "seller"
          ? { sellerId: actor }
          : {};

    const filter = {
      ...scope,
      ...(query.status ? { status: query.status } : {}),
    };

    const [documents, total] = await Promise.all([
      Shipment.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Shipment.countDocuments(filter),
    ]);

    return {
      shipments: documents.map((shipment) =>
        toResponse(shipment as ShipmentRecord & { _id: Types.ObjectId })
      ),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },
});

export const shipmentService = createShipmentService();
