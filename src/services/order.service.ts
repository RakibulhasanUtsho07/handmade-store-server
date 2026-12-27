import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";

import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import Cart from "../models/cart.model.js";
import InventoryMovement from "../models/inventory-movement.model.js";
import { recordInventoryMovement } from "./inventory-ledger.service.js";
import { ensureSellerWallet, creditCompletedOrderEarning } from "./seller-finance.service.js";

import { AppError } from "../utils/appError.js";

import type {
  CreateOrderInput,
  OrdersQuery,
  UpdateOrderStatusInput,
} from "../validators/order.validators.js";

import type { UserRole } from "../models/user.model.js";

import type {
  OrderStatus,
  PaymentStatus,
} from "../models/order.model.js";

export const ORDER_PAYMENT_WINDOW_MS = 30 * 60 * 1000;

export interface CreateOrderOptions {
  cartRevision?: number;
}

const EXPIRY_BATCH_SIZE = 50;

// --------------------------------------------------
// RESPONSE TYPES
// --------------------------------------------------

export interface OrderResponse {
  id: string;
  customerId: string;
  sellerId: string;

  items: Array<{
    productId: string;
    name: string;
    price: number;
    quantity: number;
  }>;

  total: number;
  address: string;
  phone: string;
  status: OrderStatus;

  statusHistory: Array<{
    status: OrderStatus;
    actorId?: string;
    note?: string;
    at: Date;
  }>;

  expiresAt: Date;

  payment: {
    transactionId: string;
    status: PaymentStatus;
    amount: number;
    currency: "BDT";
  };
}

export interface OrdersResult {
  orders: OrderResponse[];

  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// --------------------------------------------------
// INTERNAL HELPERS
// --------------------------------------------------

const toPaisa = (price: number): number => {
  if (!Number.isFinite(price) || price <= 0) {
    throw new AppError(
      409,
      "A product has an invalid price."
    );
  }

  const scaledPrice = price * 100;
  const paisa = Math.round(scaledPrice);

  if (
    !Number.isSafeInteger(paisa) ||
    Math.abs(scaledPrice - paisa) > 0.000001
  ) {
    throw new AppError(
      409,
      "A product price must have at most two decimal places."
    );
  }

  return paisa;
};

/**
 * Normalizes BSON ObjectIds and legacy Extended JSON ObjectId values.
 *
 * A product imported from Extended JSON can contain sellerId as
 * { "$oid": "<24-character hex id>" }. Passing that plain object directly
 * to a Mongoose ObjectId query causes the "Can't use $oid" cast error.
 */
export const toProductSellerObjectId = (value: unknown): Types.ObjectId => {
  let candidate: unknown = value;

  if (typeof value === "object" && value !== null) {
    const objectValue = value as {
      $oid?: unknown;
      toHexString?: unknown;
    };

    if (typeof objectValue.toHexString === "function") {
      candidate = objectValue.toHexString.call(value);
    } else if (typeof objectValue.$oid === "string") {
      candidate = objectValue.$oid;
    }
  }

  if (
    typeof candidate !== "string" ||
    !Types.ObjectId.isValid(candidate)
  ) {
    throw new AppError(
      409,
      "A product has invalid seller information and cannot be checked out."
    );
  }

  return new Types.ObjectId(candidate);
};

const toOrderResponse = (order: {
  _id: Types.ObjectId;
  customerId: Types.ObjectId;
  sellerId: Types.ObjectId;

  items: Array<{
    productId: Types.ObjectId;
    name: string;
    price: number;
    quantity: number;
  }>;

  total: number;
  address: string;
  phone: string;
  status: OrderStatus;

  statusHistory: Array<{
    status: OrderStatus;
    actorId?: Types.ObjectId;
    note?: string;
    at: Date;
  }>;

  expiresAt: Date;

  payment: {
    transactionId: string;
    status: PaymentStatus;
    amount: number;
    currency: "BDT";
  };
}): OrderResponse => ({
  id: order._id.toString(),

  customerId: order.customerId.toString(),

  sellerId: order.sellerId.toString(),

  items: order.items.map((item) => ({
    productId: item.productId.toString(),
    name: item.name,
    price: item.price,
    quantity: item.quantity,
  })),

  total: order.total,

  address: order.address,

  phone: order.phone,

  status: order.status,

  statusHistory: order.statusHistory.map((entry) => ({
    status: entry.status,

    ...(entry.actorId
      ? { actorId: entry.actorId.toString() }
      : {}),

    ...(entry.note
      ? { note: entry.note }
      : {}),

    at: entry.at,
  })),

  expiresAt: order.expiresAt,

  payment: {
    transactionId: order.payment.transactionId,
    status: order.payment.status,
    amount: order.payment.amount,
    currency: order.payment.currency,
  },
});

const getOrderScope = (
  actorId: string,
  role: UserRole
): {
  customerId?: Types.ObjectId;
  sellerId?: Types.ObjectId;
} => {
  if (!Types.ObjectId.isValid(actorId)) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  if (role === "customer") {
    return {
      customerId: new Types.ObjectId(actorId),
    };
  }

  if (role === "seller") {
    return {
      sellerId: new Types.ObjectId(actorId),
    };
  }

  if (role === "admin") {
    return {};
  }

  throw new AppError(
    403,
    "Access denied."
  );
};

// --------------------------------------------------
// EXPIRE PENDING ORDERS
// --------------------------------------------------

/**
 * Finds unpaid expired orders and restores reserved stock.
 *
 * Order cancellation and stock restoration are atomic.
 * A stock restoration happens only after the conditional
 * pending -> cancelled transition succeeds.
 */
export const expirePendingOrders = async (
  now = new Date()
): Promise<number> => {
  await Promise.all([Order.init(), InventoryMovement.init()]);

  let totalExpired = 0;

  while (true) {
    const session = await mongoose.startSession();

    let batchExpired = 0;
    let candidateCount = 0;

    try {
      await session.withTransaction(async () => {
        // The transaction callback may be retried.
        batchExpired = 0;
        candidateCount = 0;

        const candidates = await Order.find({
          status: "pending",

          "payment.status": "pending",

          expiresAt: {
            $lte: now,
          },
        })
          .select("_id sellerId items")
          .sort({ expiresAt: 1 })
          .limit(EXPIRY_BATCH_SIZE)
          .session(session)
          .lean();

        candidateCount = candidates.length;

        for (const candidate of candidates) {
          const transition = await Order.updateOne(
            {
              _id: candidate._id,

              status: "pending",

              "payment.status": "pending",

              expiresAt: {
                $lte: now,
              },
            },
            {
              $set: {
                status: "cancelled",
                "payment.status": "failed",
              },

              $push: {
                statusHistory: {
                  status: "cancelled",

                  note:
                    "Unpaid order expired after 30 minutes.",

                  at: now,
                },
              },
            },
            { session }
          );

          // Another transaction already changed this order.
          // Never restore its stock again.
          if (transition.matchedCount !== 1) {
            continue;
          }

          for (const item of candidate.items) {
            const restoredProduct = await Product.findOneAndUpdate(
              { _id: item.productId, sellerId: candidate.sellerId },
              { $inc: { stock: item.quantity } },
              { returnDocument: "after", session }
            );
            if (!restoredProduct) continue;
            const stockAfter = restoredProduct.stock;
            const stockBefore = stockAfter - item.quantity;
            await recordInventoryMovement({
              productId: item.productId,
              productName: item.name,
              sellerId: candidate.sellerId,
              action: "order_expired",
              quantityChange: item.quantity,
              stockBefore,
              stockAfter,
              orderId: candidate._id,
              reason: "Unpaid order expired; reserved stock restored.",
              eventKey: "order:" + candidate._id + ":expired:" + item.productId,
            }, session);
          }

          batchExpired += 1;
        }
      });
    } finally {
      await session.endSession();
    }

      totalExpired += batchExpired;

    // Stop if there are no candidates or no progress.
    if (
      candidateCount === 0 ||
      batchExpired === 0
    ) {
      break;
    }
  }

  return totalExpired;
};

// --------------------------------------------------
// CREATE ORDER
// --------------------------------------------------

/**
 * Creates an order for an authenticated customer.
 *
 * Server-side price calculation.
 * Single-seller cart enforcement.
 * Conditional stock reservation.
 * Historical product name and price snapshots.
 * 30-minute payment window.
 *
 * All stock changes and order creation happen inside
 * the same MongoDB transaction.
 */
export const createOrder = async (
  customerId: string,
  input: CreateOrderInput,
  options: CreateOrderOptions = {}
): Promise<OrderResponse> => {
  if (!Types.ObjectId.isValid(customerId)) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  if (
    options.cartRevision !== undefined &&
    (!Number.isSafeInteger(options.cartRevision) || options.cartRevision < 0)
  ) {
    throw new AppError(400, "Invalid cart revision.");
  }

  if (input.items.length === 0) {
    throw new AppError(
      400,
      "An order must contain at least one product."
    );
  }

  const productIds = input.items.map(
    (item) => item.productId
  );

  if (
    new Set(productIds).size !== productIds.length
  ) {
    throw new AppError(
      400,
      "Duplicate products are not allowed."
    );
  }

  // Release expired stock before accepting a new order.
  await expirePendingOrders();

  await Order.init();
  if (options.cartRevision !== undefined) {
    await Cart.init();
  }

  const session = await mongoose.startSession();

  // Generate these outside the transaction callback.
  // MongoDB can retry the callback.
  const transactionId = `HMS${randomUUID().replace(/-/g, "").slice(0, 24)}`;

  const createdAt = new Date();
  const orderId = new Types.ObjectId();

  const expiresAt = new Date(
    createdAt.getTime() + ORDER_PAYMENT_WINDOW_MS
  );

  let result: OrderResponse | null = null;

  try {
    await session.withTransaction(async () => {
      result = null;

      const ids = productIds.map(
        (id) => new Types.ObjectId(id)
      );

      const products = await Product.find({
        _id: {
          $in: ids,
        },
      })
        .select("_id sellerId name price stock")
        .session(session)
        .lean();

      if (products.length !== input.items.length) {
        throw new AppError(
          404,
          "One or more products are no longer available."
        );
      }

      const productsById = new Map(
        products.map((product) => [
          product._id.toString(),
          product,
        ])
      );

      const firstProduct = products[0];

      if (!firstProduct) {
        throw new AppError(
          404,
          "Products not found."
        );
      }

      // Normalize seller IDs before using them in Mongoose queries or writes.
      // This also identifies and repairs legacy Extended JSON values.
      const sellerIdsByProductId = new Map<string, Types.ObjectId>();

      for (const product of products) {
        sellerIdsByProductId.set(
          product._id.toString(),
          toProductSellerObjectId(product.sellerId)
        );
      }

      const sellerId = sellerIdsByProductId.get(
        firstProduct._id.toString()
      );

      if (!sellerId) {
        throw new AppError(409, "A product has invalid seller information.");
      }

      // Every item in this order must belong to the same seller.
      const hasMultipleSellers = products.some((product) => {
        const productSellerId = sellerIdsByProductId.get(
          product._id.toString()
        );

        return !productSellerId || !productSellerId.equals(sellerId);
      });

      if (hasMultipleSellers) {
        throw new AppError(
          400,
          "Your cart can contain products from only one seller."
        );
      }

      let totalPaisa = 0;

      const orderItems: Array<{
        productId: Types.ObjectId;
        name: string;
        price: number;
        quantity: number;
      }> = [];

      // Process products in the same order as the customer cart.
      for (const item of input.items) {
        const product = productsById.get(
          item.productId
        );

        if (!product) {
          throw new AppError(
            404,
            "A product in your cart was not found."
          );
        }

        const productSellerId = sellerIdsByProductId.get(
          product._id.toString()
        );

        if (!productSellerId) {
          throw new AppError(409, "A product has invalid seller information.");
        }

        if (product.stock < item.quantity) {
          throw new AppError(
            409,
            `Insufficient stock for "${product.name}".`
          );
        }

        const unitPricePaisa = toPaisa(product.price);

        const itemTotalPaisa =
          unitPricePaisa * item.quantity;

        if (!Number.isSafeInteger(itemTotalPaisa)) {
          throw new AppError(
            400,
            "Order amount is too large."
          );
        }

        totalPaisa += itemTotalPaisa;

        if (!Number.isSafeInteger(totalPaisa)) {
          throw new AppError(
            400,
            "Order amount is too large."
          );
        }

        // Atomic conditional stock reservation.
        // If another checkout changes the product concurrently,
        // this update will not match and the transaction aborts.
        const reservation = await Product.updateOne(
          {
            _id: product._id,

            name: product.name,

            price: product.price,

            stock: {
              $gte: item.quantity,
            },
          },
          {
            $inc: {
              stock: -item.quantity,
            },
            // Repair legacy Extended JSON seller IDs as part of the same
            // atomic stock reservation.
            $set: {
              sellerId: productSellerId,
            },
          },
          { session }
        );

        if (reservation.matchedCount !== 1) {
          throw new AppError(
            409,
            `Product "${product.name}" changed or no longer has enough stock. Refresh your cart and try again.`
          );
        }

        await recordInventoryMovement({
          productId: product._id,
          productName: product.name,
          sellerId: productSellerId,
          actorId: new Types.ObjectId(customerId),
          action: "order_reserved",
          quantityChange: -item.quantity,
          stockBefore: product.stock,
          stockAfter: product.stock - item.quantity,
          orderId,
          reason: "Stock reserved for a new customer order.",
          eventKey: "order:" + orderId + ":reserved:" + product._id,
        }, session);

        // Historical product snapshot.
        // Future product edits or deletion must not change
        // an existing order's item details.
        orderItems.push({
          productId: product._id,
          name: product.name,
          price: unitPricePaisa / 100,
          quantity: item.quantity,
        });
      }

      const total = totalPaisa / 100;

      const createdOrders = await Order.create(
        [
          {
            _id: orderId,
            customerId: new Types.ObjectId(customerId),

            sellerId,

            items: orderItems,

            total,

            address: input.address,

            phone: input.phone,

            status: "pending",

            statusHistory: [
              {
                status: "pending",

                actorId: new Types.ObjectId(customerId),

                note: "Order placed. Awaiting payment.",

                at: createdAt,
              },
            ],

            expiresAt,

            payment: {
              transactionId,

              status: "pending",

              amount: total,

              currency: "BDT",
            },
          },
        ],
        { session }
      );

      const createdOrder = createdOrders[0];

      if (!createdOrder) {
        throw new Error(
          "Order creation returned no document."
        );
      }

      if (options.cartRevision !== undefined) {
        const cartDeletion = await Cart.deleteOne(
          {
            customerId: new Types.ObjectId(customerId),
            revision: options.cartRevision,
          },
          { session }
        );

        if (cartDeletion.deletedCount !== 1) {
          throw new AppError(
            409,
            "Your cart changed during checkout. No order was placed; refresh your cart and try again."
          );
        }
      }

      result = toOrderResponse(createdOrder);
    });

    if (!result) {
      throw new Error(
        "Order transaction completed without an order."
      );
    }

    return result;
  } finally {
    await session.endSession();
  }
};

// --------------------------------------------------
// LIST ORDERS
// --------------------------------------------------

/**
 * Customer: only their own orders.
 * Seller: only orders assigned to them.
 * Admin: all orders.
 */
export const listOrders = async (
  actorId: string,
  role: UserRole,
  query: OrdersQuery
): Promise<OrdersResult> => {
  const scope = getOrderScope(actorId, role);

  const filter = {
    ...scope,

    ...(query.status
      ? { status: query.status }
      : {}),
  };

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({
        createdAt: -1,
        _id: -1,
      })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),

    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map((order) =>
      toOrderResponse(order)
    ),

    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(
        total / query.limit
      ),
    },
  };
};

// --------------------------------------------------
// GET ORDER DETAILS
// --------------------------------------------------

/**
 * Returns order details only to an authorized user.
 *
 * Returns the same 404 response for missing and unauthorized
 * orders to avoid revealing other users' order IDs.
 */
export const getOrder = async (
  actorId: string,
  role: UserRole,
  orderId: string
): Promise<OrderResponse> => {
  if (!Types.ObjectId.isValid(orderId)) {
    throw new AppError(
      400,
      "Invalid order ID."
    );
  }

  const scope = getOrderScope(actorId, role);

  const order = await Order.findOne({
    _id: new Types.ObjectId(orderId),
    ...scope,
  });

  if (!order) {
    throw new AppError(
      404,
      "Order not found."
    );
  }

  return toOrderResponse(order);
};

// --------------------------------------------------
// UPDATE ORDER STATUS
// --------------------------------------------------

/**
 * Allowed transitions:
 *
 * Customer:
 *   pending -> cancelled
 *
 * Seller:
 *   paid -> approved
 *   paid -> cancelled (refund_due)
 *   approved -> completed
 *
 * Admin:
 *   Can view orders but cannot change their status.
 *
 * Cancellation and stock restoration are atomic.
 */
export const updateOrderStatus = async (
  actorId: string,
  role: UserRole,
  orderId: string,
  input: UpdateOrderStatusInput
): Promise<OrderResponse> => {
  if (!Types.ObjectId.isValid(actorId)) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  if (!Types.ObjectId.isValid(orderId)) {
    throw new AppError(
      400,
      "Invalid order ID."
    );
  }

  if (
    role !== "customer" &&
    role !== "seller"
  ) {
    throw new AppError(
      403,
      "Only the customer or seller can update this order."
    );
  }

  const actorObjectId = new Types.ObjectId(actorId);

  const orderObjectId = new Types.ObjectId(orderId);

  await InventoryMovement.init();

  // Initialize the seller wallet before the completion transaction. The
  // monetary credit itself is committed atomically with the order transition.
  if (role === "seller" && input.status === "completed") {
    const completionCandidate = await Order.findById(orderObjectId)
      .select("_id sellerId status")
      .lean();
    if (
      completionCandidate &&
      completionCandidate.sellerId.equals(actorObjectId) &&
      completionCandidate.status === "approved"
    ) {
      await ensureSellerWallet(completionCandidate.sellerId);
    }
  }

  const session = await mongoose.startSession();

  let result: OrderResponse | null = null;

  try {
    await session.withTransaction(async () => {
      // Reset because transaction callbacks can be retried.
      result = null;

      const order = await Order.findById(
        orderObjectId
      ).session(session);

      if (!order) {
        throw new AppError(
          404,
          "Order not found."
        );
      }

      const isCustomerOwner =
        role === "customer" &&
        order.customerId.equals(actorObjectId);

      const isSellerOwner =
        role === "seller" &&
        order.sellerId.equals(actorObjectId);

      if (!isCustomerOwner && !isSellerOwner) {
        throw new AppError(
          404,
          "Order not found."
        );
      }

      const currentStatus = order.status;

      const nextStatus = input.status;

      const currentPaymentStatus =
        order.payment.status;

      // A paid order must have a verified paid payment record.
      if (
        currentStatus === "paid" &&
        currentPaymentStatus !== "paid"
      ) {
        throw new AppError(
          409,
          "Order payment has not been verified."
        );
      }

      let note: string;

      let nextPaymentStatus: PaymentStatus | undefined;

      // Customer cancellation.
      if (isCustomerOwner) {
        if (
          currentStatus !== "pending" ||
          nextStatus !== "cancelled"
        ) {
          throw new AppError(
            409,
            "Customers can only cancel pending orders."
          );
        }

        note = "Cancelled by customer.";

        nextPaymentStatus = "failed";
      }

      // Seller order management.
      else if (isSellerOwner) {
        if (
          currentStatus === "paid" &&
          nextStatus === "approved"
        ) {
          note = "Approved by seller.";
        }

        else if (
          currentStatus === "paid" &&
          nextStatus === "cancelled"
        ) {
          note =
            "Declined by seller. Refund is due.";

          nextPaymentStatus = "refund_due";
        }

        else if (
          currentStatus === "approved" &&
          nextStatus === "completed"
        ) {
          note = "Marked completed by seller.";
        }

        else {
          throw new AppError(
            409,
            "This order status transition is not allowed."
          );
        }
      }

      else {
        throw new AppError(
          403,
          "Access denied."
        );
      }

      if (nextStatus === "completed" && currentPaymentStatus !== "paid") {
        throw new AppError(
          409,
          "Only a verified paid order can be completed."
        );
      }

      const setFields: Record<string, unknown> = {
        status: nextStatus,
      };

      if (nextPaymentStatus) {
        setFields["payment.status"] =
          nextPaymentStatus;
      }

      // Conditional update prevents a stale or competing
      // request from applying the same transition twice.
      const updatedOrder = await Order.findOneAndUpdate(
        {
          _id: orderObjectId,

          status: currentStatus,

          "payment.status": currentPaymentStatus,
        },
        {
          $set: setFields,

          $push: {
            statusHistory: {
              status: nextStatus,

              actorId: actorObjectId,

              note,

              at: new Date(),
            },
          },
        },
        {
          returnDocument: "after",
          session,
          runValidators: true,
        }
      );

      if (!updatedOrder) {
        throw new AppError(
          409,
          "The order changed while this request was being processed. Refresh and try again."
        );
      }

      // Restore stock only after successful cancellation.
      // The status transition and stock restoration share
      // the same transaction.
      if (nextStatus === "cancelled") {
        const movementAction = role === "customer" ? "order_cancelled" : "seller_declined";
        for (const item of updatedOrder.items) {
          const restoredProduct = await Product.findOneAndUpdate(
            { _id: item.productId, sellerId: updatedOrder.sellerId },
            { $inc: { stock: item.quantity } },
            { returnDocument: "after", session }
          );
          if (!restoredProduct) continue;
          const stockAfter = restoredProduct.stock;
          const stockBefore = stockAfter - item.quantity;
          await recordInventoryMovement({
            productId: item.productId,
            productName: item.name,
            sellerId: updatedOrder.sellerId,
            actorId: actorObjectId,
            action: movementAction,
            quantityChange: item.quantity,
            stockBefore,
            stockAfter,
            orderId: updatedOrder._id,
            reason: note,
            eventKey: "order:" + updatedOrder._id + ":" + movementAction + ":" + item.productId,
          }, session);
        }
      }

      if (nextStatus === "completed") {
        await creditCompletedOrderEarning(
          updatedOrder._id,
          updatedOrder.sellerId,
          updatedOrder.total,
          updatedOrder.payment.status,
          session,
          updatedOrder.sellerId
        );
      }

      result = toOrderResponse(updatedOrder);
    });

    if (!result) {
      throw new Error(
        "Order status transaction completed without an order."
      );
    }

    return result;
  } finally {
    await session.endSession();
  }
};