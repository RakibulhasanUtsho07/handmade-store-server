
import { randomUUID } from "node:crypto";

import mongoose, {
  Types,
  type HydratedDocument,
  type QueryFilter,
} from "mongoose";

import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import User from "../models/user.model.js";
import InventoryMovement from "../models/inventory-movement.model.js";
import { recordInventoryMovement } from "./inventory-ledger.service.js";
import { ensureSellerWallet, debitConfirmedOrderRefund } from "./seller-finance.service.js";

import type {
  OrderRecord,
  PaymentAuditAction,
  PaymentRefundStatus,
} from "../models/order.model.js";

import { AppError } from "../utils/appError.js";

import {
  sslCommerzClient,
} from "./sslcommerz.client.js";

import type {
  GatewayRefundInput,
  GatewayRefundInitiation,
  GatewayRefundQuery,
} from "./sslcommerz.client.js";

import type {
  AdminPaymentsQuery,
  AdminRefundsQuery,
  ReviewPaymentInput,
  UpdateRefundStatusInput,
} from "../validators/admin-payment.validators.js";

// --------------------------------------------------
// TYPES
// --------------------------------------------------

type OrderDocument = HydratedDocument<OrderRecord> & {
  createdAt?: Date;
};

type OrderFilter = QueryFilter<OrderRecord>;

type RefundGateway = Pick<
  typeof sslCommerzClient,
  "initiateRefund" | "queryRefund"
>;

export interface AdminPaymentDependencies {
  gateway?: RefundGateway;
  now?: () => Date;
  createRefundTransactionId?: () => string;
}

interface CustomerSummary {
  id: string;
  name: string;
  email: string;
}

export interface AdminPaymentRecord {
  orderId: string;
  customer: CustomerSummary | null;
  sellerId: string;

  items: Array<{
    productId: string;
    name: string;
    price: number;
    quantity: number;
  }>;

  total: number;
  orderStatus: string;
  expiresAt: Date;
  createdAt: Date;

  payment: {
    transactionId: string;
    validationId: string | null;
    bankTransactionId: string | null;
    status: string;
    amount: number;
    currency: "BDT";
    paidAt: Date | null;
    riskLevel: number | null;
    riskTitle: string | null;

    review: {
      status: string;
      note: string;
      reviewedBy: string;
      reviewedAt: Date;
    } | null;

    refund: {
      status: PaymentRefundStatus;
      amount: number;
      currency: "BDT";
      reason: string;
      reference: string | null;
      refundTransactionId: string | null;
      refundReferenceId: string | null;
      gatewayStatus: string | null;
      requestedAt: Date | null;
      updatedAt: Date | null;
      updatedBy: string | null;
      initiatedAt: Date | null;
      refundedAt: Date | null;
      lastCheckedAt: Date | null;
      lastError: string | null;
    } | null;

    auditHistory: Array<{
      action: PaymentAuditAction;
      actorId: string | null;
      note: string;
      reference: string | null;
      at: Date;
    }>;
  };
}

export interface AdminPaymentListResult {
  payments: AdminPaymentRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AdminRefundListResult {
  refunds: AdminPaymentRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AdminPaymentService {
  listPayments(
    query: AdminPaymentsQuery
  ): Promise<AdminPaymentListResult>;

  listRefunds(
    query: AdminRefundsQuery
  ): Promise<AdminRefundListResult>;

  getPayment(
    orderId: string
  ): Promise<AdminPaymentRecord>;

  reviewPayment(
    adminId: string,
    orderId: string,
    input: ReviewPaymentInput
  ): Promise<AdminPaymentRecord>;

  updateRefundStatus(
    adminId: string,
    orderId: string,
    input: UpdateRefundStatusInput
  ): Promise<AdminPaymentRecord>;
}

// --------------------------------------------------
// CONSTANTS
// --------------------------------------------------

const REFUND_INITIATION_LOCK_MS = 2 * 60 * 1000;

const createDefaultRefundTransactionId = (): string =>
  `HMR${randomUUID().replace(/-/g, "").slice(0, 24)}`;

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const validateIds = (
  adminId: string,
  orderId: string
) => {
  if (!Types.ObjectId.isValid(adminId)) {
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

  return {
    adminObjectId: new Types.ObjectId(adminId),
    orderObjectId: new Types.ObjectId(orderId),
  };
};

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseGatewayDate = (
  value: string | null
): Date | undefined => {
  if (!value) {
    return undefined;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? undefined
    : date;
};

const safeGatewayError = (): string =>
  "SSLCommerz refund response could not be confirmed. Reconciliation is required using the existing refund transaction ID.";

const safeRefundResponseError = (): string =>
  "SSLCommerz returned a refund response that did not match the requested transaction. Manual reconciliation is required.";

// --------------------------------------------------
// SEARCH
// --------------------------------------------------

const getSearchClause = async (
  search: string
): Promise<OrderFilter> => {
  const regex = new RegExp(
    escapeRegExp(search),
    "i"
  );

  const conditions: OrderFilter[] = [
    {
      "payment.transactionId": regex,
    },
  ];

  if (Types.ObjectId.isValid(search)) {
    conditions.push({
      _id: new Types.ObjectId(search),
    });
  }

  const matchingCustomers = await User.find({
    $or: [
      { name: regex },
      { email: regex },
    ],
  })
    .select("_id")
    .limit(500)
    .lean();

  if (matchingCustomers.length > 0) {
    conditions.push({
      customerId: {
        $in: matchingCustomers.map(
          (customer) => customer._id
        ),
      },
    });
  }

  return {
    $or: conditions,
  };
};

// --------------------------------------------------
// RESPONSE MAPPER
// --------------------------------------------------

const toAdminPaymentRecord = (
  order: OrderDocument,
  customer: CustomerSummary | null
): AdminPaymentRecord => {
  const payment = order.payment;

  const review = payment.review
    ? {
        status: payment.review.status,
        note: payment.review.note,
        reviewedBy:
          payment.review.reviewedBy.toString(),
        reviewedAt: payment.review.reviewedAt,
      }
    : null;

  const refund = payment.refund
    ? {
        status: payment.refund.status,
        amount: payment.refund.amount,
        currency: payment.refund.currency,
        reason: payment.refund.reason,

        reference:
          payment.refund.reference ?? null,

        refundTransactionId:
          payment.refund.refundTransactionId ?? null,

        refundReferenceId:
          payment.refund.refundReferenceId ?? null,

        gatewayStatus:
          payment.refund.gatewayStatus ?? null,

        requestedAt:
          payment.refund.requestedAt ?? null,

        updatedAt:
          payment.refund.updatedAt ?? null,

        updatedBy:
          payment.refund.updatedBy?.toString() ?? null,

        initiatedAt:
          payment.refund.initiatedAt ?? null,

        refundedAt:
          payment.refund.refundedAt ?? null,

        lastCheckedAt:
          payment.refund.lastCheckedAt ?? null,

        lastError:
          payment.refund.lastError ?? null,
      }
    : payment.status === "refund_due"
      ? {
          status: "due" as const,
          amount: payment.amount,
          currency: "BDT" as const,
          reason: "Refund is due.",
          reference: null,
          refundTransactionId: null,
          refundReferenceId: null,
          gatewayStatus: null,
          requestedAt: null,
          updatedAt: null,
          updatedBy: null,
          initiatedAt: null,
          refundedAt: null,
          lastCheckedAt: null,
          lastError: null,
        }
      : null;

  const auditHistory = (
    payment.auditHistory ?? []
  ).map((entry) => ({
    action: entry.action,
    actorId: entry.actorId?.toString() ?? null,
    note: entry.note,
    reference: entry.reference ?? null,
    at: entry.at,
  }));

  return {
    orderId: order._id.toString(),
    customer,
    sellerId: order.sellerId.toString(),

    items: order.items.map((item) => ({
      productId: item.productId.toString(),
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),

    total: order.total,
    orderStatus: order.status,
    expiresAt: order.expiresAt,

    createdAt:
      order.createdAt ?? order._id.getTimestamp(),

    payment: {
      transactionId: payment.transactionId,
      validationId: payment.validationId ?? null,
      bankTransactionId:
        payment.bankTransactionId ?? null,
      status: payment.status,
      amount: payment.amount,
      currency: payment.currency,
      paidAt: payment.paidAt ?? null,
      riskLevel: payment.riskLevel ?? null,
      riskTitle: payment.riskTitle ?? null,
      review,
      refund,
      auditHistory,
    },
  };
};

// --------------------------------------------------
// MAP ORDERS
// --------------------------------------------------

const mapPaymentOrders = async (
  orders: OrderDocument[]
): Promise<AdminPaymentRecord[]> => {
  if (orders.length === 0) {
    return [];
  }

  const customerIds = [
    ...new Map(
      orders.map((order) => [
        order.customerId.toString(),
        order.customerId,
      ])
    ).values(),
  ];

  const customers = await User.find({
    _id: {
      $in: customerIds,
    },
  })
    .select("_id name email")
    .lean();

  const customerMap = new Map(
    customers.map((customer) => [
      customer._id.toString(),
      {
        id: customer._id.toString(),
        name: customer.name,
        email: customer.email,
      },
    ])
  );

  return orders.map((order) =>
    toAdminPaymentRecord(
      order,
      customerMap.get(
        order.customerId.toString()
      ) ?? null
    )
  );
};

// --------------------------------------------------
// SELECTION
// --------------------------------------------------

const getPaymentSelection = () =>
  [
    "_id",
    "customerId",
    "sellerId",
    "items",
    "total",
    "status",
    "expiresAt",
    "createdAt",
    "payment.transactionId",
    "payment.validationId",
    "payment.bankTransactionId",
    "payment.status",
    "payment.amount",
    "payment.currency",
    "payment.paidAt",
    "payment.riskLevel",
    "payment.riskTitle",
    "payment.review",
    "payment.refund",
    "payment.auditHistory",
  ].join(" ");

// --------------------------------------------------
// SERVICE
// --------------------------------------------------

export const createAdminPaymentService = (
  dependencies: AdminPaymentDependencies = {}
): AdminPaymentService => {
  const gateway =
    dependencies.gateway ?? sslCommerzClient;

  const getNow =
    dependencies.now ?? (() => new Date());

  const createRefundTransactionId =
    dependencies.createRefundTransactionId ??
    createDefaultRefundTransactionId;

  // ----------------------------------------------
  // GET PAYMENT DETAILS
  // ----------------------------------------------

  const getPayment = async (
    orderId: string
  ): Promise<AdminPaymentRecord> => {
    if (!Types.ObjectId.isValid(orderId)) {
      throw new AppError(
        400,
        "Invalid order ID."
      );
    }

    const order = await Order.findById(orderId)
      .select(getPaymentSelection());

    if (!order) {
      throw new AppError(
        404,
        "Payment order not found."
      );
    }

    const [payment] = await mapPaymentOrders([
      order as OrderDocument,
    ]);

    if (!payment) {
      throw new Error(
        "Unable to map payment record."
      );
    }

    return payment;
  };

  // ----------------------------------------------
  // LIST PAYMENTS
  // ----------------------------------------------

  const listPayments = async (
    query: AdminPaymentsQuery
  ): Promise<AdminPaymentListResult> => {
    const conditions: OrderFilter[] = [];

    if (query.status) {
      conditions.push({
        "payment.status": query.status,
      });
    }

    if (query.search) {
      conditions.push(
        await getSearchClause(query.search)
      );
    }

    const filter: OrderFilter =
      conditions.length > 0
        ? { $and: conditions }
        : {};

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .select(getPaymentSelection())
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),

      Order.countDocuments(filter),
    ]);

    return {
      payments: await mapPaymentOrders(
        orders as OrderDocument[]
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

  // ----------------------------------------------
  // LIST REFUNDS
  // ----------------------------------------------

  const listRefunds = async (
    query: AdminRefundsQuery
  ): Promise<AdminRefundListResult> => {
    const conditions: OrderFilter[] = [];

    if (!query.status) {
      conditions.push({
        $or: [
          { "payment.status": "refund_due" },
          { "payment.status": "refunded" },
        ],
      });
    } else if (query.status === "due") {
      conditions.push({
        "payment.status": "refund_due",
      });

      conditions.push({
        $or: [
          { "payment.refund.status": "due" },
          {
            "payment.refund.status": {
              $exists: false,
            },
          },
        ],
      });
    } else if (query.status === "refunded") {
      conditions.push({
        "payment.status": "refunded",
        "payment.refund.status": "refunded",
      });
    } else {
      conditions.push({
        "payment.status": "refund_due",
        "payment.refund.status": query.status,
      });
    }

    if (query.search) {
      conditions.push(
        await getSearchClause(query.search)
      );
    }

    const filter: OrderFilter = {
      $and: conditions,
    };

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .select(getPaymentSelection())
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),

      Order.countDocuments(filter),
    ]);

    return {
      refunds: await mapPaymentOrders(
        orders as OrderDocument[]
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

  // ----------------------------------------------
  // REVIEW HIGH-RISK PAYMENT
  // ----------------------------------------------

  const reviewPayment = async (
    adminId: string,
    orderId: string,
    input: ReviewPaymentInput
  ): Promise<AdminPaymentRecord> => {
    const {
      adminObjectId,
      orderObjectId,
    } = validateIds(adminId, orderId);

    await InventoryMovement.init();

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const order = await Order.findById(
          orderObjectId
        ).session(session);

        if (!order) {
          throw new AppError(
            404,
            "Payment order not found."
          );
        }

        if (
          order.status !== "pending" ||
          order.payment.status !== "under_review" ||
          order.payment.riskLevel !== 1 ||
          !order.payment.validationId
        ) {
          throw new AppError(
            409,
            "Only verified high-risk payments awaiting review can be reviewed."
          );
        }

        if (order.payment.review) {
          throw new AppError(
            409,
            "This payment has already been reviewed."
          );
        }

        const now = getNow();
        const approved =
          input.decision === "approve";

        const nextOrderStatus =
          approved ? "paid" : "cancelled";

        const nextPaymentStatus =
          approved ? "paid" : "refund_due";

        const auditAction: PaymentAuditAction =
          approved
            ? "risk_review_approved"
            : "risk_review_rejected";

        const setFields: Record<string, unknown> = {
          status: nextOrderStatus,

          "payment.status": nextPaymentStatus,

          "payment.review.status":
            approved ? "approved" : "rejected",

          "payment.review.note": input.note,

          "payment.review.reviewedBy":
            adminObjectId,

          "payment.review.reviewedAt": now,
        };

        if (!approved) {
          setFields["payment.refund.status"] = "due";
          setFields["payment.refund.amount"] =
            order.payment.amount;
          setFields["payment.refund.currency"] = "BDT";
          setFields["payment.refund.reason"] =
            input.note;
          setFields["payment.refund.requestedAt"] = now;
          setFields["payment.refund.updatedAt"] = now;
          setFields["payment.refund.updatedBy"] =
            adminObjectId;
        }

        const updatedOrder =
          await Order.findOneAndUpdate(
            {
              _id: orderObjectId,
              status: "pending",
              "payment.status": "under_review",
              "payment.riskLevel": 1,
              "payment.validationId": {
                $exists: true,
              },
              "payment.review.status": {
                $exists: false,
              },
            } as OrderFilter,
            {
              $set: setFields,

              $push: {
                statusHistory: {
                  status: nextOrderStatus,
                  actorId: adminObjectId,
                  note: input.note,
                  at: now,
                },

                "payment.auditHistory": {
                  action: auditAction,
                  actorId: adminObjectId,
                  note: input.note,
                  at: now,
                },
              },
            },
            {
              returnDocument: "after",
              runValidators: true,
              session,
            }
          );

        if (!updatedOrder) {
          throw new AppError(
            409,
            "Payment changed during review. Refresh and try again."
          );
        }

        if (!approved) {
          for (const item of updatedOrder.items) {
            const restoredProduct = await Product.findOneAndUpdate(
              { _id: item.productId, sellerId: updatedOrder.sellerId },
              { $inc: { stock: item.quantity } },
              { returnDocument: "after", session }
            );
            if (!restoredProduct) {
              throw new AppError(409, "A product could not be found while restoring reserved stock.");
            }
            const stockAfter = restoredProduct.stock;
            const stockBefore = stockAfter - item.quantity;
            await recordInventoryMovement({
              productId: item.productId,
              productName: item.name,
              sellerId: updatedOrder.sellerId,
              actorId: adminObjectId,
              action: "payment_review_rejected",
              quantityChange: item.quantity,
              stockBefore,
              stockAfter,
              orderId: updatedOrder._id,
              reason: input.note,
              eventKey: "order:" + updatedOrder._id + ":payment_review_rejected:" + item.productId,
            }, session);
          }
        }
      });
    } finally {
      await session.endSession();
    }

    return getPayment(orderId);
  };

  // ----------------------------------------------
  // ENSURE REFUND RECORD
  // ----------------------------------------------

  const ensureRefundRecord = async (
    orderId: Types.ObjectId,
    adminId: Types.ObjectId
  ): Promise<void> => {
    const existing = await Order.findOne({
      _id: orderId,
      "payment.status": "refund_due",
    }).select("payment.amount payment.refund");

    if (!existing) {
      throw new AppError(
        404,
        "Refund order not found."
      );
    }

    if (existing.payment.refund) {
      return;
    }

    const now = getNow();

    await Order.updateOne(
      {
        _id: orderId,
        "payment.status": "refund_due",
        "payment.refund": {
          $exists: false,
        },
      },
      {
        $set: {
          "payment.refund.status": "due",
          "payment.refund.amount":
            existing.payment.amount,
          "payment.refund.currency": "BDT",
          "payment.refund.reason":
            "Refund due for this payment.",
          "payment.refund.requestedAt": now,
          "payment.refund.updatedAt": now,
          "payment.refund.updatedBy": adminId,
        },

        $push: {
          "payment.auditHistory": {
            action: "refund_due_created",
            actorId: adminId,
            note:
              "Structured refund record created for an existing refund obligation.",
            at: now,
          },
        },
      }
    );
  };

  // ----------------------------------------------
  // MARK UNCERTAIN INITIATION
  // ----------------------------------------------

  const markInitiationUncertain = async (
    orderObjectId: Types.ObjectId,
    adminObjectId: Types.ObjectId,
    lockId: string,
    refundTransactionId: string,
    errorMessage: string
  ): Promise<void> => {
    const uncertainAt = getNow();

    await Order.updateOne(
      {
        _id: orderObjectId,
        "payment.refund.initiationLockId": lockId,
      },
      {
        $set: {
          "payment.refund.status": "processing",
          "payment.refund.gatewayStatus": "processing",
          "payment.refund.lastError": errorMessage,
          "payment.refund.updatedAt": uncertainAt,
          "payment.refund.updatedBy": adminObjectId,
        },

        $unset: {
          "payment.refund.initiationLockId": 1,
          "payment.refund.initiationLockStartedAt": 1,
        },

        $push: {
          "payment.auditHistory": {
            action: "refund_initiation_uncertain",
            actorId: adminObjectId,
            note: errorMessage,
            reference: refundTransactionId,
            at: uncertainAt,
          },
        },
      }
    );
  };

  // ----------------------------------------------
  // INITIATE ACTUAL SSLCommerz REFUND
  // ----------------------------------------------

  const initiateRealRefund = async (
    adminObjectId: Types.ObjectId,
    orderObjectId: Types.ObjectId,
    note: string
  ): Promise<AdminPaymentRecord> => {
    await ensureRefundRecord(
      orderObjectId,
      adminObjectId
    );

    /*
     * Do not select the parent "payment" and its child
     * paths together. Only explicitly include hidden lock fields.
     */
    const order = await Order.findById(
      orderObjectId
    ).select(
      "+payment.refund.initiationLockId +payment.refund.initiationLockStartedAt"
    );

    if (!order) {
      throw new AppError(
        404,
        "Refund order not found."
      );
    }

    if (order.payment.status !== "refund_due") {
      throw new AppError(
        409,
        "This payment does not have an outstanding refund."
      );
    }

    const bankTransactionId =
      order.payment.bankTransactionId;

    if (!bankTransactionId) {
      throw new AppError(
        409,
        "Verified bank transaction ID is missing. Automatic refund is unavailable."
      );
    }

    const refund = order.payment.refund;

    if (!refund) {
      throw new AppError(
        409,
        "Refund record could not be initialized."
      );
    }

    if (refund.status === "refunded") {
      throw new AppError(
        409,
        "This refund has already been completed."
      );
    }

    if (refund.refundReferenceId) {
      throw new AppError(
        409,
        "A gateway refund reference already exists. Check its status instead of initiating another refund."
      );
    }

    if (refund.gatewayStatus === "cancelled") {
      throw new AppError(
        409,
        "The gateway reports a cancelled refund. Manual reconciliation is required."
      );
    }

    const now = getNow();

    if (
      refund.initiationLockStartedAt &&
      now.getTime() -
        refund.initiationLockStartedAt.getTime() <
        REFUND_INITIATION_LOCK_MS
    ) {
      throw new AppError(
        409,
        "A refund initiation request is already in progress."
      );
    }

    /*
     * IMPORTANT:
     * A timeout preserves the original refundTransactionId.
     * Retrying processing uses that same ID, never a new one.
     */

    if (
      refund.status !== "due" &&
      refund.status !== "failed" &&
      refund.status !== "processing"
    ) {
      throw new AppError(
        409,
        "This refund cannot be initiated in its current state."
      );
    }

    const refundTransactionId =
      refund.refundTransactionId ??
      createRefundTransactionId();

    if (
      refundTransactionId.length > 30 ||
      !/^[A-Za-z0-9_-]+$/.test(
        refundTransactionId
      )
    ) {
      throw new AppError(
        500,
        "Generated refund transaction ID is invalid."
      );
    }

    const lockId = randomUUID();

    const staleLockTime = new Date(
      now.getTime() - REFUND_INITIATION_LOCK_MS
    );

    const refundIdFilter = refund.refundTransactionId
      ? {
          "payment.refund.refundTransactionId":
            refundTransactionId,
        }
      : {
          "payment.refund.refundTransactionId": {
            $exists: false,
          },
        };

    const claimed = await Order.findOneAndUpdate(
      {
        _id: orderObjectId,
        "payment.status": "refund_due",
        "payment.refund.status": refund.status,

        "payment.refund.refundReferenceId": {
          $exists: false,
        },

        ...refundIdFilter,

        $or: [
          {
            "payment.refund.initiationLockStartedAt": {
              $exists: false,
            },
          },
          {
            "payment.refund.initiationLockStartedAt": {
              $lte: staleLockTime,
            },
          },
        ],
      } as OrderFilter,
      {
        $set: {
          "payment.refund.status": "processing",

          "payment.refund.refundTransactionId":
            refundTransactionId,

          "payment.refund.initiationLockId": lockId,

          "payment.refund.initiationLockStartedAt":
            now,

          "payment.refund.updatedAt": now,

          "payment.refund.updatedBy": adminObjectId,
        },

        $push: {
          "payment.auditHistory": {
            action: "refund_initiation_started",
            actorId: adminObjectId,
            note,
            reference: refundTransactionId,
            at: now,
          },
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      }
    );

    if (!claimed) {
      throw new AppError(
        409,
        "Refund changed or another request claimed the initiation lock."
      );
    }

    const gatewayInput: GatewayRefundInput = {
      bankTransactionId,
      refundTransactionId,
      amount: refund.amount,
      remarks: refund.reason.slice(0, 255),
      merchantReference: order._id.toString(),
    };

    let gatewayResult: GatewayRefundInitiation;

    try {
      gatewayResult = await gateway.initiateRefund(
        gatewayInput
      );
    } catch {
      await markInitiationUncertain(
        orderObjectId,
        adminObjectId,
        lockId,
        refundTransactionId,
        safeGatewayError()
      );

      throw new AppError(
        502,
        "Refund initiation response was uncertain. Retry only with the preserved refund transaction ID and reconcile the gateway response."
      );
    }

    if (
      gatewayResult.bankTransactionId !==
        bankTransactionId ||
      gatewayResult.refundTransactionId !==
        refundTransactionId
    ) {
      await markInitiationUncertain(
        orderObjectId,
        adminObjectId,
        lockId,
        refundTransactionId,
        safeRefundResponseError()
      );

      throw new AppError(
        502,
        safeRefundResponseError()
      );
    }

    const completedAt = getNow();

    const failed =
      gatewayResult.status === "failed";

    const setFields: Record<string, unknown> = {
      "payment.refund.status":
        failed ? "failed" : "processing",

      "payment.refund.gatewayStatus":
        gatewayResult.status,

      "payment.refund.updatedAt": completedAt,

      "payment.refund.updatedBy": adminObjectId,
    };

    if (gatewayResult.refundReferenceId) {
      setFields["payment.refund.refundReferenceId"] =
        gatewayResult.refundReferenceId;

      setFields["payment.refund.reference"] =
        gatewayResult.refundReferenceId;
    }

    if (!failed) {
      setFields["payment.refund.initiatedAt"] =
        completedAt;

      setFields["payment.refund.lastError"] = null;
    } else {
      setFields["payment.refund.lastError"] =
        gatewayResult.errorReason ??
        "SSLCommerz could not initiate the refund.";
    }

    const updated = await Order.updateOne(
      {
        _id: orderObjectId,
        "payment.refund.initiationLockId": lockId,
      },
      {
        $set: setFields,

        $unset: {
          "payment.refund.initiationLockId": 1,
          "payment.refund.initiationLockStartedAt": 1,
        },

        $push: {
          "payment.auditHistory": {
            action: failed
              ? "refund_initiation_failed"
              : "refund_initiated",

            actorId: adminObjectId,

            note: failed
              ? gatewayResult.errorReason ??
                "SSLCommerz refund initiation failed."
              : note,

            reference:
              gatewayResult.refundReferenceId ??
              refundTransactionId,

            at: completedAt,
          },
        },
      }
    );

    if (updated.matchedCount !== 1) {
      throw new AppError(
        409,
        "Refund was submitted but its database state could not be updated. Manual reconciliation is required."
      );
    }

    return getPayment(orderObjectId.toString());
  };

  // ----------------------------------------------
  // CHECK ACTUAL REFUND STATUS
  // ----------------------------------------------

  const checkRealRefund = async (
    adminObjectId: Types.ObjectId,
    orderObjectId: Types.ObjectId,
    note: string
  ): Promise<AdminPaymentRecord> => {
    const order = await Order.findById(
      orderObjectId
    );

    if (!order) {
      throw new AppError(
        404,
        "Refund order not found."
      );
    }

    const refund = order.payment.refund;

    if (
      !refund?.refundReferenceId ||
      !order.payment.bankTransactionId
    ) {
      throw new AppError(
        409,
        "Gateway refund reference and bank transaction ID are required before checking the refund."
      );
    }

    if (
      order.payment.status !== "refund_due" &&
      order.payment.status !== "refunded"
    ) {
      throw new AppError(
        409,
        "This payment is not in a refund lifecycle state."
      );
    }

    let gatewayResult: GatewayRefundQuery;

    try {
      gatewayResult = await gateway.queryRefund({
        refundReferenceId:
          refund.refundReferenceId,

        bankTransactionId:
          order.payment.bankTransactionId,
      });
    } catch {
      const checkedAt = getNow();

      await Order.updateOne(
        {
          _id: orderObjectId,
          "payment.refund.refundReferenceId":
            refund.refundReferenceId,
        },
        {
          $set: {
            "payment.refund.lastError":
              "Refund status query failed. Existing gateway state was preserved.",

            "payment.refund.updatedAt": checkedAt,
          },
        }
      );

      throw new AppError(
        502,
        "Unable to verify refund status with SSLCommerz."
      );
    }

    if (
      gatewayResult.refundReferenceId !==
      refund.refundReferenceId
    ) {
      throw new AppError(
        409,
        "Refund status belongs to a different gateway refund reference."
      );
    }

    if (
      gatewayResult.bankTransactionId &&
      gatewayResult.bankTransactionId !==
        order.payment.bankTransactionId
    ) {
      throw new AppError(
        409,
        "Refund status belongs to a different bank transaction."
      );
    }

    if (gatewayResult.status === "refunded") {
      await ensureSellerWallet(order.sellerId);
    }

    const now = getNow();

    const setFields: Record<string, unknown> = {
      "payment.refund.gatewayStatus":
        gatewayResult.status,

      "payment.refund.lastCheckedAt": now,

      "payment.refund.updatedAt": now,

      "payment.refund.updatedBy": adminObjectId,
    };

    let auditAction: PaymentAuditAction =
      "refund_status_checked";

    let auditNote = note;

    if (gatewayResult.status === "refunded") {
      setFields["payment.status"] = "refunded";

      setFields["payment.refund.status"] =
        "refunded";

      setFields["payment.refund.refundedAt"] =
        parseGatewayDate(gatewayResult.refundedAt) ??
        now;

      setFields["payment.refund.lastError"] = null;

      auditAction = "refund_completed";

      auditNote =
        "SSLCommerz confirmed the refund as completed.";
    } else if (
      gatewayResult.status === "processing"
    ) {
      setFields["payment.refund.status"] =
        "processing";

      setFields["payment.refund.lastError"] = null;

      auditAction = "refund_processing";

      auditNote =
        "SSLCommerz confirmed that the refund is still processing.";
    } else {
      setFields["payment.refund.status"] = "failed";

      setFields["payment.refund.lastError"] =
        gatewayResult.errorReason ??
        "SSLCommerz reported a cancelled refund. Manual reconciliation is required.";

      auditAction = "refund_failed";

      auditNote =
        "SSLCommerz reported a cancelled refund. Payment was not marked refunded.";
    }

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const updatedOrder = await Order.findOneAndUpdate(
          {
            _id: orderObjectId,
            "payment.refund.refundReferenceId": refund.refundReferenceId,
            "payment.status": { $in: ["refund_due", "refunded"] },
          },
          {
            $set: setFields,
            $push: {
              "payment.auditHistory": {
                action: auditAction,
                actorId: adminObjectId,
                note: auditNote,
                reference: refund.refundReferenceId,
                at: now,
              },
            },
          },
          { returnDocument: "after", session }
        );

        if (!updatedOrder) {
          throw new AppError(
            409,
            "Refund changed during status verification. Refresh and try again."
          );
        }

        if (gatewayResult.status === "refunded" && updatedOrder.payment.refund) {
          await debitConfirmedOrderRefund(
            updatedOrder._id,
            updatedOrder.sellerId,
            updatedOrder.payment.refund.amount,
            adminObjectId,
            session
          );
        }
      });
    } finally {
      await session.endSession();
    }

    return getPayment(orderObjectId.toString());
  };

  // ----------------------------------------------
  // PUBLIC REFUND ACTION
  // ----------------------------------------------

  const updateRefundStatus = async (
    adminId: string,
    orderId: string,
    input: UpdateRefundStatusInput
  ): Promise<AdminPaymentRecord> => {
    const {
      adminObjectId,
      orderObjectId,
    } = validateIds(adminId, orderId);

    if (input.action === "initiate") {
      return initiateRealRefund(
        adminObjectId,
        orderObjectId,
        input.note
      );
    }

    return checkRealRefund(
      adminObjectId,
      orderObjectId,
      input.note
    );
  };

  return {
    listPayments,
    listRefunds,
    getPayment,
    reviewPayment,
    updateRefundStatus,
  };
};

// --------------------------------------------------
// DEFAULT EXPORT
// --------------------------------------------------

export const adminPaymentService =
  createAdminPaymentService();
