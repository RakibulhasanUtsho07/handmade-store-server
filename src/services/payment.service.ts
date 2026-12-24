import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";

import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import InventoryMovement from "../models/inventory-movement.model.js";
import { recordInventoryMovement } from "./inventory-ledger.service.js";
import User from "../models/user.model.js";

import type {
  OrderStatus,
  PaymentStatus,
} from "../models/order.model.js";

import { env } from "../config/env.js";
import { AppError } from "../utils/appError.js";

import {
  sslCommerzClient,
  getSslCommerzCredentials,
} from "./sslcommerz.client.js";

import type {
  GatewaySession,
  GatewayValidation,
} from "./sslcommerz.client.js";

import { expirePendingOrders } from "./order.service.js";

// --------------------------------------------------
// CONSTANTS
// --------------------------------------------------

const INITIATION_LOCK_MS = 2 * 60 * 1000;

const MIN_PAYMENT_AMOUNT = 10;
const MAX_PAYMENT_AMOUNT = 500000;

// --------------------------------------------------
// RESPONSE TYPES
// --------------------------------------------------

export interface PaymentSessionResult {
  orderId: string;
  transactionId: string;
  gatewayPageUrl: string;
  expiresAt: Date;
}

export type PaymentCallbackOutcome =
  | "verified"
  | "under_review"
  | "refund_due"
  | "duplicate"
  | "unverified";

export interface PaymentCallbackResult {
  orderId: string;
  transactionId: string;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  outcome: PaymentCallbackOutcome;
}

// --------------------------------------------------
// GATEWAY INTERFACE
// --------------------------------------------------

export interface PaymentGateway {
  initiateSession(
    parameters: URLSearchParams
  ): Promise<GatewaySession>;

  validateTransaction(
    validationId: string
  ): Promise<GatewayValidation>;
}

// --------------------------------------------------
// DEPENDENCIES
// --------------------------------------------------

type PaymentCredentials =
  ReturnType<typeof getSslCommerzCredentials>;

interface PaymentServiceDependencies {
  gateway?: PaymentGateway;
  now?: () => Date;
  expireOrders?: (now: Date) => Promise<number>;
  getCredentials?: () => PaymentCredentials;
}

// --------------------------------------------------
// CALLBACK URL
// --------------------------------------------------

const getCallbackUrl = (path: string): string => {
  let baseUrl: URL;

  try {
    baseUrl = new URL(env.SERVER_URL);
  } catch {
    throw new AppError(
      503,
      "Payment server URL is not configured correctly."
    );
  }

  if (
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new AppError(
      503,
      "Payment server URL contains unsupported components."
    );
  }

  if (
    env.NODE_ENV === "production" &&
    baseUrl.protocol !== "https:"
  ) {
    throw new AppError(
      503,
      "Production payment callbacks require HTTPS."
    );
  }

  const callbackUrl = new URL(
    path,
    baseUrl
  ).toString();

  if (callbackUrl.length > 255) {
    throw new AppError(
      500,
      "Payment callback URL is too long."
    );
  }

  return callbackUrl;
};

// --------------------------------------------------
// MONEY VALIDATION
// --------------------------------------------------

const toPaisa = (amount: number): number => {
  const scaledAmount = amount * 100;
  const paisa = Math.round(scaledAmount);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(paisa) ||
    Math.abs(scaledAmount - paisa) > 0.000001
  ) {
    throw new AppError(
      409,
      "Invalid payment amount."
    );
  }

  return paisa;
};

// --------------------------------------------------
// ERROR HELPERS
// --------------------------------------------------

const isDuplicateKeyError = (
  error: unknown
): boolean => {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error)
  ) {
    return false;
  }

  return error.code === 11000;
};

// --------------------------------------------------
// PAYMENT SERVICE
// --------------------------------------------------

export const createPaymentService = (
  dependencies: PaymentServiceDependencies = {}
) => {
  const gateway =
    dependencies.gateway ?? sslCommerzClient;

  const getNow =
    dependencies.now ?? (() => new Date());

  const expireOrders =
    dependencies.expireOrders ??
    ((now: Date) => expirePendingOrders(now));

  const getCredentials =
    dependencies.getCredentials ??
    getSslCommerzCredentials;

  return {
    // ----------------------------------------------
    // CREATE HOSTED PAYMENT SESSION
    // ----------------------------------------------

    async createPaymentSession(
      customerId: string,
      orderId: string
    ): Promise<PaymentSessionResult> {
      if (
        !Types.ObjectId.isValid(customerId) ||
        !Types.ObjectId.isValid(orderId)
      ) {
        throw new AppError(
          400,
          "Invalid customer or order ID."
        );
      }

      const now = getNow();

      await expireOrders(now);
      await Order.init();

      const customerObjectId =
        new Types.ObjectId(customerId);

      const orderObjectId =
        new Types.ObjectId(orderId);

      const order = await Order.findOne({
        _id: orderObjectId,
        customerId: customerObjectId,
      }).select(
        "+payment.initiationKey +payment.initiationStartedAt"
      );

      if (!order) {
        throw new AppError(
          404,
          "Order not found."
        );
      }

      if (
        order.status !== "pending" ||
        order.payment.status !== "pending" ||
        order.expiresAt.getTime() <= now.getTime()
      ) {
        throw new AppError(
          409,
          "This order is no longer eligible for payment."
        );
      }

      if (
        order.payment.gatewayPageUrl &&
        order.payment.sessionKey
      ) {
        return {
          orderId: order._id.toString(),
          transactionId:
            order.payment.transactionId,
          gatewayPageUrl:
            order.payment.gatewayPageUrl,
          expiresAt: order.expiresAt,
        };
      }

      const amount = order.payment.amount;

      if (
        amount < MIN_PAYMENT_AMOUNT ||
        amount > MAX_PAYMENT_AMOUNT
      ) {
        throw new AppError(
          400,
          "SSLCommerz supports payments from BDT 10 to BDT 500,000."
        );
      }

      if (
        toPaisa(amount) !== toPaisa(order.total)
      ) {
        throw new AppError(
          409,
          "Order and payment amounts do not match."
        );
      }

      if (
        order.payment.currency !== "BDT" ||
        order.payment.transactionId.length > 30
      ) {
        throw new AppError(
          409,
          "Order currency or transaction ID is incompatible with SSLCommerz."
        );
      }

      const customer = await User.findById(
        customerObjectId
      ).select("name email");

      if (!customer) {
        throw new AppError(
          404,
          "Customer account not found."
        );
      }

      if (
        !customer.name ||
        !customer.email ||
        customer.email.length > 50
      ) {
        throw new AppError(
          400,
          "Customer name or email is incompatible with SSLCommerz."
        );
      }

      const credentials = getCredentials();

      const successUrl =
        getCallbackUrl("/api/payments/success");

      const failUrl =
        getCallbackUrl("/api/payments/fail");

      const cancelUrl =
        getCallbackUrl("/api/payments/cancel");

      const ipnUrl =
        getCallbackUrl("/api/payments/ipn");

      const totalQuantity = order.items.reduce(
        (total, item) => total + item.quantity,
        0
      );

      if (
        !Number.isSafeInteger(totalQuantity) ||
        totalQuantity <= 0
      ) {
        throw new AppError(
          409,
          "Invalid order item quantity."
        );
      }

      const productNames = order.items
        .map((item) => item.name)
        .join(", ")
        .slice(0, 255);

      const parameters = new URLSearchParams();

      parameters.set(
        "store_id",
        credentials.storeId
      );

      parameters.set(
        "store_passwd",
        credentials.storePassword
      );

      parameters.set(
        "total_amount",
        amount.toFixed(2)
      );

      parameters.set("currency", "BDT");

      parameters.set(
        "tran_id",
        order.payment.transactionId
      );

      parameters.set("success_url", successUrl);
      parameters.set("fail_url", failUrl);
      parameters.set("cancel_url", cancelUrl);
      parameters.set("ipn_url", ipnUrl);

      parameters.set(
        "cus_name",
        customer.name.slice(0, 50)
      );

      parameters.set(
        "cus_email",
        customer.email
      );

      parameters.set(
        "cus_add1",
        order.address.slice(0, 50)
      );

      parameters.set("cus_city", "N/A");
      parameters.set("cus_postcode", "N/A");

      parameters.set(
        "cus_country",
        "Bangladesh"
      );

      parameters.set(
        "cus_phone",
        order.phone
      );

      parameters.set(
        "shipping_method",
        "Courier"
      );

      parameters.set(
        "num_of_item",
        String(totalQuantity)
      );

      parameters.set(
        "product_name",
        productNames || "Handmade Store Products"
      );

      parameters.set(
        "product_category",
        "handmade-goods"
      );

      parameters.set(
        "product_profile",
        "physical-goods"
      );

      parameters.set(
        "value_a",
        order._id.toString()
      );

      // --------------------------------------------
      // CLAIM INITIATION LOCK
      // --------------------------------------------

      const initiationKey = randomUUID();

      const staleLockTime = new Date(
        now.getTime() - INITIATION_LOCK_MS
      );

      const claimedOrder =
        await Order.findOneAndUpdate(
          {
            _id: order._id,
            customerId: customerObjectId,
            status: "pending",
            "payment.status": "pending",
            expiresAt: {
              $gt: now,
            },
            "payment.gatewayPageUrl": {
              $exists: false,
            },
            $or: [
              {
                "payment.initiationStartedAt": {
                  $exists: false,
                },
              },
              {
                "payment.initiationStartedAt": {
                  $lte: staleLockTime,
                },
              },
            ],
          },
          {
            $set: {
              "payment.initiationKey": initiationKey,
              "payment.initiationStartedAt": now,
            },
          },
          {
            returnDocument: "after",
          }
        );

      if (!claimedOrder) {
        const latestOrder = await Order.findOne({
          _id: order._id,
          customerId: customerObjectId,
        });

        if (
          latestOrder?.payment.gatewayPageUrl &&
          latestOrder.payment.sessionKey &&
          latestOrder.status === "pending" &&
          latestOrder.payment.status === "pending" &&
          latestOrder.expiresAt.getTime() >
            getNow().getTime()
        ) {
          return {
            orderId: latestOrder._id.toString(),
            transactionId:
              latestOrder.payment.transactionId,
            gatewayPageUrl:
              latestOrder.payment.gatewayPageUrl,
            expiresAt: latestOrder.expiresAt,
          };
        }

        throw new AppError(
          409,
          "Payment session is already being created. Please retry shortly."
        );
      }

      // --------------------------------------------
      // INITIATE AND SAVE GATEWAY SESSION
      // --------------------------------------------

      try {
        const gatewaySession =
          await gateway.initiateSession(parameters);

        const sessionCreatedAt = getNow();

        const savedOrder =
          await Order.findOneAndUpdate(
            {
              _id: order._id,
              customerId: customerObjectId,
              status: "pending",
              "payment.status": "pending",
              "payment.initiationKey": initiationKey,
              expiresAt: {
                $gt: sessionCreatedAt,
              },
            },
            {
              $set: {
                "payment.sessionKey":
                  gatewaySession.sessionKey,

                "payment.gatewayPageUrl":
                  gatewaySession.gatewayPageUrl,

                "payment.sessionCreatedAt":
                  sessionCreatedAt,
              },

              $unset: {
                "payment.initiationKey": 1,
                "payment.initiationStartedAt": 1,
              },
            },
            {
              returnDocument: "after",
              runValidators: true,
            }
          );

        if (!savedOrder) {
          throw new AppError(
            409,
            "Payment session was created but the order is no longer eligible. Contact support if payment was completed."
          );
        }

        return {
          orderId: savedOrder._id.toString(),
          transactionId:
            savedOrder.payment.transactionId,
          gatewayPageUrl:
            savedOrder.payment.gatewayPageUrl!,
          expiresAt: savedOrder.expiresAt,
        };
      } catch (error) {
        try {
          await Order.updateOne(
            {
              _id: order._id,
              status: "pending",
              "payment.status": "pending",
              "payment.initiationKey": initiationKey,
            },
            {
              $unset: {
                "payment.initiationKey": 1,
                "payment.initiationStartedAt": 1,
              },
            }
          );
        } catch {
          // Preserve the original error.
        }

        throw error;
      }
    },

    // ----------------------------------------------
    // VERIFY AND PROCESS GATEWAY CALLBACK
    // ----------------------------------------------

    async handleGatewayCallback(input: {
      transactionId: string;
      validationId?: string;
    }): Promise<PaymentCallbackResult> {
      if (typeof input.transactionId !== "string") {
        throw new AppError(
          400,
          "Invalid gateway transaction ID."
        );
      }

      const transactionId =
        input.transactionId.trim();

      if (
        !transactionId ||
        transactionId.length > 30
      ) {
        throw new AppError(
          400,
          "Invalid gateway transaction ID."
        );
      }

      await Order.init();

      const snapshot = await Order.findOne({
        "payment.transactionId": transactionId,
      });

      if (!snapshot) {
        throw new AppError(
          404,
          "Payment order not found."
        );
      }

      if (input.validationId === undefined) {
        return {
          orderId: snapshot._id.toString(),
          transactionId,
          orderStatus: snapshot.status,
          paymentStatus: snapshot.payment.status,
          outcome: "unverified",
        };
      }

      if (
        typeof input.validationId !== "string"
      ) {
        throw new AppError(
          400,
          "Invalid payment validation ID."
        );
      }

      const validationId =
        input.validationId.trim();

      if (
        !validationId ||
        validationId.length > 50
      ) {
        throw new AppError(
          400,
          "Invalid payment validation ID."
        );
      }

      // --------------------------------------------
      // SERVER-SIDE GATEWAY VALIDATION
      // --------------------------------------------

      const validation: GatewayValidation =
        await gateway.validateTransaction(
          validationId
        );

      if (
        validation.status !== "VALID" &&
        validation.status !== "VALIDATED"
      ) {
        return {
          orderId: snapshot._id.toString(),
          transactionId,
          orderStatus: snapshot.status,
          paymentStatus: snapshot.payment.status,
          outcome: "unverified",
        };
      }

      if (
        validation.transactionId !== transactionId ||
        validation.validationId !== validationId
      ) {
        throw new AppError(
          409,
          "Gateway transaction identity does not match the order."
        );
      }

      if (
        validation.currency !== "BDT" ||
        validation.currencyType !== "BDT"
      ) {
        throw new AppError(
          409,
          "Gateway transaction currency does not match BDT."
        );
      }

      if (
        toPaisa(validation.amount) !==
        toPaisa(snapshot.payment.amount)
      ) {
        throw new AppError(
          409,
          "Gateway transaction amount does not match the order."
        );
      }

      if (
        !validation.bankTransactionId ||
        validation.bankTransactionId.length > 80
      ) {
        throw new AppError(
          409,
          "Gateway bank transaction ID is missing or invalid."
        );
      }

      if (
        validation.riskLevel !== 0 &&
        validation.riskLevel !== 1
      ) {
        throw new AppError(
          409,
          "Unsupported gateway risk level."
        );
      }

      const validatedAt = getNow();

      await expireOrders(validatedAt);

      // --------------------------------------------
      // ATOMIC PAYMENT STATE TRANSITION
      // --------------------------------------------

      await InventoryMovement.init();

      const session = await mongoose.startSession();

      let result: PaymentCallbackResult | null = null;

      try {
        await session.withTransaction(async () => {
          result = null;

          const order = await Order.findOne({
            "payment.transactionId": transactionId,
          }).session(session);

          if (!order) {
            throw new AppError(
              404,
              "Payment order not found."
            );
          }

          // ----------------------------------------
          // IDEMPOTENCY
          // ----------------------------------------

          if (order.payment.validationId) {
            if (
              order.payment.validationId !== validationId
            ) {
              throw new AppError(
                409,
                "A different payment validation is already attached to this order."
              );
            }

            result = {
              orderId: order._id.toString(),
              transactionId,
              orderStatus: order.status,
              paymentStatus: order.payment.status,
              outcome: "duplicate",
            };

            return;
          }

          let nextOrderStatus = order.status;

          let nextPaymentStatus: PaymentStatus;

          let note: string;

          let outcome: PaymentCallbackOutcome;

          let restoreStock = false;

          // ----------------------------------------
          // LATE PAYMENT AFTER CANCELLATION
          // ----------------------------------------

          if (
            order.status === "cancelled" &&
            (
              order.payment.status === "failed" ||
              order.payment.status === "pending" ||
              order.payment.status === "refund_due"
            )
          ) {
            nextPaymentStatus = "refund_due";

            note =
              "Late verified payment received after cancellation. Refund is due.";

            outcome = "refund_due";
          }

          // ----------------------------------------
          // NORMAL PENDING PAYMENT
          // ----------------------------------------

          else if (
            order.status === "pending" &&
            order.payment.status === "pending"
          ) {
            if (
              order.expiresAt.getTime() <=
              validatedAt.getTime()
            ) {
              nextOrderStatus = "cancelled";

              nextPaymentStatus = "refund_due";

              note =
                "Verified payment received after order expiry. Refund is due.";

              outcome = "refund_due";

              restoreStock = true;
            } else if (validation.riskLevel === 1) {
              nextPaymentStatus = "under_review";

              note =
                "Payment verified by SSLCommerz but held for manual risk review.";

              outcome = "under_review";
            } else {
              nextOrderStatus = "paid";

              nextPaymentStatus = "paid";

              note =
                "Payment successfully verified by SSLCommerz.";

              outcome = "verified";
            }
          } else {
            throw new AppError(
              409,
              "Order is not eligible for this payment confirmation."
            );
          }

          // ----------------------------------------
          // PREPARE PAYMENT UPDATE
          // ----------------------------------------

          const paymentSetFields: Record<
            string,
            unknown
          > = {
            status: nextOrderStatus,

            "payment.status": nextPaymentStatus,

            "payment.validationId": validationId,

            "payment.bankTransactionId":
              validation.bankTransactionId,

            "payment.paidAt": validatedAt,

            "payment.riskLevel": validation.riskLevel,

            "payment.riskTitle": validation.riskTitle,
          };

          const createRefundRecord =
            nextPaymentStatus === "refund_due" &&
            !order.payment.refund;

          if (createRefundRecord) {
            paymentSetFields["payment.refund.status"] =
              "due";

            paymentSetFields["payment.refund.amount"] =
              order.payment.amount;

            paymentSetFields["payment.refund.currency"] =
              "BDT";

            paymentSetFields["payment.refund.reason"] =
              note;

            paymentSetFields["payment.refund.requestedAt"] =
              validatedAt;

            paymentSetFields["payment.refund.updatedAt"] =
              validatedAt;
          }

          // ----------------------------------------
          // AUDIT HISTORY
          // ----------------------------------------

          const paymentPushFields: {
            statusHistory: {
              status: OrderStatus;
              note: string;
              at: Date;
            };

            "payment.auditHistory"?: {
              action: "refund_due_created";
              note: string;
              at: Date;
            };
          } = {
            statusHistory: {
              status: nextOrderStatus,
              note,
              at: validatedAt,
            },
          };

          if (createRefundRecord) {
            paymentPushFields["payment.auditHistory"] = {
              action: "refund_due_created",
              note,
              at: validatedAt,
            };
          }

          // ----------------------------------------
          // CONDITIONAL PAYMENT UPDATE
          // ----------------------------------------

          const updatedOrder =
            await Order.findOneAndUpdate(
              {
                _id: order._id,

                status: order.status,

                "payment.status":
                  order.payment.status,

                "payment.validationId": {
                  $exists: false,
                },
              },
              {
                $set: paymentSetFields,

                $push: paymentPushFields,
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
              "Payment state changed during callback processing. Retry the callback."
            );
          }

          // ----------------------------------------
          // RESTORE STOCK WHEN REQUIRED
          // ----------------------------------------

          if (restoreStock) {
            for (const item of updatedOrder.items) {
              const restoredProduct = await Product.findOneAndUpdate(
                {
                  _id: item.productId,
                  sellerId: updatedOrder.sellerId,
                },
                {
                  $inc: {
                    stock: item.quantity,
                  },
                },
                {
                  returnDocument: "after",
                  session,
                }
              );

              if (!restoredProduct) {
                throw new AppError(
                  409,
                  "A product could not be found while restoring stock."
                );
              }

              const stockAfter = restoredProduct.stock;
              const stockBefore = stockAfter - item.quantity;

              await recordInventoryMovement(
                {
                  productId: item.productId,
                  productName: item.name,
                  sellerId: updatedOrder.sellerId,
                  action: "order_expired",
                  quantityChange: item.quantity,
                  stockBefore,
                  stockAfter,
                  orderId: updatedOrder._id,
                  reason: note,
                  eventKey: "order:" + updatedOrder._id + ":expired:" + item.productId,
                },
                session
              );
            }
          }

          result = {
            orderId: updatedOrder._id.toString(),

            transactionId,

            orderStatus: updatedOrder.status,

            paymentStatus:
              updatedOrder.payment.status,

            outcome,
          };
        });

        if (!result) {
          throw new Error(
            "Payment callback transaction completed without a result."
          );
        }

        return result;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw new AppError(
            409,
            "This gateway validation ID has already been used."
          );
        }

        throw error;
      } finally {
        await session.endSession();
      }
    },
  };
};

// --------------------------------------------------
// DEFAULT EXPORTS
// --------------------------------------------------

export type PaymentService =
  ReturnType<typeof createPaymentService>;

export const paymentService =
  createPaymentService();