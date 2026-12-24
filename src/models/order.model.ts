import { Schema, model, Types } from "mongoose";

export const ORDER_STATUSES = [
  "pending",
  "paid",
  "approved",
  "completed",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "refund_due",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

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

export interface OrderPaymentRecord {
  transactionId: string;
  status: PaymentStatus;
  amount: number;
  currency: "BDT";
  validationId?: string;
  sessionKey?: string;
  paidAt?: Date;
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
}

const orderItemSchema = new Schema<OrderItemRecord>(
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
        message: "Quantity must be a positive integer.",
      },
    },
  },
  { _id: false }
);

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
    { _id: false }
  );

const paymentSchema = new Schema<OrderPaymentRecord>(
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
    sessionKey: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    paidAt: {
      type: Date,
    },
  },
  { _id: false }
);

const orderSchema = new Schema<OrderRecord>(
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
        message: "An order must contain at least one item.",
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
  { "payment.transactionId": 1 },
  { unique: true }
);

const Order = model<OrderRecord>("Order", orderSchema);

export default Order;