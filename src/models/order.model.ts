import { Schema, model, Types } from "mongoose";

// --------------------------------------------------
// ORDER STATUSES
// --------------------------------------------------

export const ORDER_STATUSES = [
  "pending",
  "paid",
  "approved",
  "completed",
  "cancelled",
] as const;

export type OrderStatus =
  (typeof ORDER_STATUSES)[number];

// --------------------------------------------------
// PAYMENT STATUSES
// --------------------------------------------------

export const PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "refund_due",
  "under_review",
  "refunded",
] as const;

export type PaymentStatus =
  (typeof PAYMENT_STATUSES)[number];

// --------------------------------------------------
// REVIEW STATUSES
// --------------------------------------------------

export const PAYMENT_REVIEW_STATUSES = [
  "approved",
  "rejected",
] as const;

export type PaymentReviewStatus =
  (typeof PAYMENT_REVIEW_STATUSES)[number];

// --------------------------------------------------
// REFUND STATUSES
// --------------------------------------------------

export const PAYMENT_REFUND_STATUSES = [
  "due",
  "processing",
  "refunded",
  "failed",
] as const;

export type PaymentRefundStatus =
  (typeof PAYMENT_REFUND_STATUSES)[number];

// --------------------------------------------------
// REFUND GATEWAY STATUSES
// --------------------------------------------------

export const REFUND_GATEWAY_STATUSES = [
  "success",
  "failed",
  "processing",
  "refunded",
  "cancelled",
] as const;

export type RefundGatewayStatus =
  (typeof REFUND_GATEWAY_STATUSES)[number];

// --------------------------------------------------
// PAYMENT AUDIT ACTIONS
// --------------------------------------------------

export const PAYMENT_AUDIT_ACTIONS = [
  "risk_review_approved",
  "risk_review_rejected",
  "refund_due_created",
  "refund_initiation_started",
  "refund_initiated",
  "refund_initiation_failed",
  "refund_initiation_uncertain",
  "refund_status_checked",
  "refund_processing",
  "refund_completed",
  "refund_failed",
] as const;

export type PaymentAuditAction =
  (typeof PAYMENT_AUDIT_ACTIONS)[number];

// --------------------------------------------------
// ORDER RECORDS
// --------------------------------------------------

export interface OrderItemRecord {
  productId: Types.ObjectId;
  name: string;
  price: number;
  quantity: number;
}

export interface OrderStatusHistoryRecord {
  status: OrderStatus;
  actorId?: Types.ObjectId;
  note?: string;
  at: Date;
}

export interface PaymentReviewRecord {
  status: PaymentReviewStatus;
  note: string;
  reviewedBy: Types.ObjectId;
  reviewedAt: Date;
}

export interface PaymentRefundRecord {
  status: PaymentRefundStatus;

  amount: number;
  currency: "BDT";
  reason: string;

  // Existing refund reference compatibility.
  reference?: string;

  // SSLCommerz refund identifiers.
  refundTransactionId?: string;
  refundReferenceId?: string;

  // Actual gateway response status.
  gatewayStatus?: RefundGatewayStatus;

  requestedAt: Date;
  updatedAt: Date;

  updatedBy?: Types.ObjectId;

  initiatedAt?: Date;
  refundedAt?: Date;
  lastCheckedAt?: Date;

  lastError?: string;

  // Distributed initiation lock.
  initiationLockId?: string;
  initiationLockStartedAt?: Date;
}

export interface PaymentAuditRecord {
  action: PaymentAuditAction;
  actorId?: Types.ObjectId;
  note: string;
  reference?: string;
  at: Date;
}

export interface OrderPaymentRecord {
  transactionId: string;

  status: PaymentStatus;

  amount: number;

  currency: "BDT";

  validationId?: string;

  // Original SSLCommerz bank transaction ID.
  bankTransactionId?: string;

  sessionKey?: string;
  gatewayPageUrl?: string;
  sessionCreatedAt?: Date;

  initiationKey?: string;
  initiationStartedAt?: Date;

  riskLevel?: 0 | 1;
  riskTitle?: string;

  paidAt?: Date;

  review?: PaymentReviewRecord;

  refund?: PaymentRefundRecord;

  auditHistory: PaymentAuditRecord[];
}

export interface OrderRecord {
  customerId: Types.ObjectId;
  sellerId: Types.ObjectId;

  items: OrderItemRecord[];

  total: number;

  address: string;
  phone: string;

  status: OrderStatus;

  statusHistory: OrderStatusHistoryRecord[];

  expiresAt: Date;

  payment: OrderPaymentRecord;

  createdAt?: Date;
  updatedAt?: Date;
}

// --------------------------------------------------
// ORDER ITEM SCHEMA
// --------------------------------------------------

const orderItemSchema =
  new Schema<OrderItemRecord>(
    {
      productId: {
        type: Schema.Types.ObjectId,
        ref: "Product",
        required: true,
      },

      name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120,
      },

      price: {
        type: Number,
        required: true,
        min: 0.01,
      },

      quantity: {
        type: Number,
        required: true,
        min: 1,
        validate: {
          validator: Number.isSafeInteger,
          message:
            "Quantity must be a positive integer.",
        },
      },
    },
    {
      _id: false,
    }
  );

// --------------------------------------------------
// ORDER STATUS HISTORY
// --------------------------------------------------

const statusHistorySchema =
  new Schema<OrderStatusHistoryRecord>(
    {
      status: {
        type: String,
        enum: [...ORDER_STATUSES],
        required: true,
      },

      actorId: {
        type: Schema.Types.ObjectId,
        ref: "User",
      },

      note: {
        type: String,
        trim: true,
        maxlength: 300,
      },

      at: {
        type: Date,
        required: true,
        default: Date.now,
      },
    },
    {
      _id: false,
    }
  );

// --------------------------------------------------
// PAYMENT REVIEW SCHEMA
// --------------------------------------------------

const paymentReviewSchema =
  new Schema<PaymentReviewRecord>(
    {
      status: {
        type: String,
        enum: [...PAYMENT_REVIEW_STATUSES],
        required: true,
      },

      note: {
        type: String,
        required: true,
        trim: true,
        maxlength: 300,
      },

      reviewedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
      },

      reviewedAt: {
        type: Date,
        required: true,
      },
    },
    {
      _id: false,
    }
  );

// --------------------------------------------------
// PAYMENT REFUND SCHEMA
// --------------------------------------------------

const paymentRefundSchema =
  new Schema<PaymentRefundRecord>(
    {
      status: {
        type: String,
        enum: [...PAYMENT_REFUND_STATUSES],
        required: true,
      },

      amount: {
        type: Number,
        required: true,
        min: 0.01,
      },

      currency: {
        type: String,
        enum: ["BDT"],
        required: true,
        default: "BDT",
      },

      reason: {
        type: String,
        required: true,
        trim: true,
        maxlength: 300,
      },

      reference: {
        type: String,
        trim: true,
        maxlength: 100,
      },

      refundTransactionId: {
        type: String,
        trim: true,
        maxlength: 30,
      },

      refundReferenceId: {
        type: String,
        trim: true,
        maxlength: 50,
      },

      gatewayStatus: {
        type: String,
        enum: [...REFUND_GATEWAY_STATUSES],
      },

      requestedAt: {
        type: Date,
        required: true,
      },

      updatedAt: {
        type: Date,
        required: true,
      },

      updatedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
      },

      initiatedAt: {
        type: Date,
      },

      refundedAt: {
        type: Date,
      },

      lastCheckedAt: {
        type: Date,
      },

      lastError: {
        type: String,
        trim: true,
        maxlength: 255,
      },

      initiationLockId: {
        type: String,
        select: false,
      },

      initiationLockStartedAt: {
        type: Date,
        select: false,
      },
    },
    {
      _id: false,
    }
  );

// --------------------------------------------------
// PAYMENT AUDIT HISTORY
// --------------------------------------------------

const paymentAuditSchema =
  new Schema<PaymentAuditRecord>(
    {
      action: {
        type: String,
        enum: [...PAYMENT_AUDIT_ACTIONS],
        required: true,
      },

      actorId: {
        type: Schema.Types.ObjectId,
        ref: "User",
      },

      note: {
        type: String,
        required: true,
        trim: true,
        maxlength: 300,
      },

      reference: {
        type: String,
        trim: true,
        maxlength: 100,
      },

      at: {
        type: Date,
        required: true,
        default: Date.now,
      },
    },
    {
      _id: false,
    }
  );

// --------------------------------------------------
// PAYMENT SCHEMA
// --------------------------------------------------

const paymentSchema =
  new Schema<OrderPaymentRecord>(
    {
      transactionId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 64,
      },

      status: {
        type: String,
        enum: [...PAYMENT_STATUSES],
        required: true,
        default: "pending",
      },

      amount: {
        type: Number,
        required: true,
        min: 0.01,
      },

      currency: {
        type: String,
        enum: ["BDT"],
        required: true,
        default: "BDT",
      },

      validationId: {
        type: String,
        trim: true,
        maxlength: 100,
      },

      bankTransactionId: {
        type: String,
        trim: true,
        maxlength: 80,
      },

      sessionKey: {
        type: String,
        trim: true,
        maxlength: 100,
      },

      gatewayPageUrl: {
        type: String,
        trim: true,
        maxlength: 2048,
      },

      sessionCreatedAt: {
        type: Date,
      },

      initiationKey: {
        type: String,
        select: false,
      },

      initiationStartedAt: {
        type: Date,
        select: false,
      },

      riskLevel: {
        type: Number,
        enum: [0, 1],
      },

      riskTitle: {
        type: String,
        trim: true,
        maxlength: 50,
      },

      paidAt: {
        type: Date,
      },

      review: {
        type: paymentReviewSchema,
        default: undefined,
      },

      refund: {
        type: paymentRefundSchema,
        default: undefined,
      },

      auditHistory: {
        type: [paymentAuditSchema],
        required: true,
        default: [],
      },
    },
    {
      _id: false,
    }
  );

// --------------------------------------------------
// ORDER SCHEMA
// --------------------------------------------------

const orderSchema =
  new Schema<OrderRecord>(
    {
      customerId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true,
      },

      sellerId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true,
      },

      items: {
        type: [orderItemSchema],
        required: true,
        validate: {
          validator: (items: OrderItemRecord[]) =>
            items.length > 0,
          message:
            "An order must contain at least one item.",
        },
      },

      total: {
        type: Number,
        required: true,
        min: 0.01,
      },

      address: {
        type: String,
        required: true,
        trim: true,
        minlength: 5,
        maxlength: 500,
      },

      phone: {
        type: String,
        required: true,
        trim: true,
        minlength: 7,
        maxlength: 20,
      },

      status: {
        type: String,
        enum: [...ORDER_STATUSES],
        required: true,
        default: "pending",
      },

      statusHistory: {
        type: [statusHistorySchema],
        required: true,
        default: [],
      },

      expiresAt: {
        type: Date,
        required: true,
      },

      payment: {
        type: paymentSchema,
        required: true,
      },
    },
    {
      timestamps: true,
      versionKey: false,
    }
  );

// --------------------------------------------------
// INDEXES
// --------------------------------------------------

orderSchema.index({
  customerId: 1,
  createdAt: -1,
});

orderSchema.index({
  sellerId: 1,
  createdAt: -1,
});

orderSchema.index({
  status: 1,
  expiresAt: 1,
});

orderSchema.index(
  {
    "payment.transactionId": 1,
  },
  {
    unique: true,
  }
);

orderSchema.index(
  {
    "payment.validationId": 1,
  },
  {
    unique: true,
    sparse: true,
  }
);

orderSchema.index({
  "payment.status": 1,
  createdAt: -1,
});

orderSchema.index({
  "payment.refund.status": 1,
  createdAt: -1,
});

orderSchema.index(
  {
    "payment.refund.refundTransactionId": 1,
  },
  {
    unique: true,
    sparse: true,
  }
);

orderSchema.index(
  {
    "payment.refund.refundReferenceId": 1,
  },
  {
    unique: true,
    sparse: true,
  }
);

// --------------------------------------------------
// MODEL
// --------------------------------------------------

const Order = model<OrderRecord>(
  "Order",
  orderSchema
);

export default Order;