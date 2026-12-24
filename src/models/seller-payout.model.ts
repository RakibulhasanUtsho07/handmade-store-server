import { Schema, model, Types } from "mongoose";

export const SELLER_PAYOUT_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "paid",
] as const;

export type SellerPayoutStatus = (typeof SELLER_PAYOUT_STATUSES)[number];
export const SELLER_PAYOUT_METHODS = ["bkash", "nagad", "bank_transfer"] as const;
export type SellerPayoutMethod = (typeof SELLER_PAYOUT_METHODS)[number];

export const SELLER_PAYOUT_HISTORY_ACTIONS = [
  "requested",
  "approved",
  "rejected",
  "paid",
] as const;

export type SellerPayoutHistoryAction =
  (typeof SELLER_PAYOUT_HISTORY_ACTIONS)[number];

export interface SellerPayoutHistoryRecord {
  action: SellerPayoutHistoryAction;
  actorId: Types.ObjectId;
  note: string;
  reference?: string;
  at: Date;
}

const payoutHistorySchema = new Schema<SellerPayoutHistoryRecord>(
  {
    action: {
      type: String,
      enum: [...SELLER_PAYOUT_HISTORY_ACTIONS],
      required: true,
      immutable: true,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    note: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 300,
      immutable: true,
    },
    reference: {
      type: String,
      trim: true,
      maxlength: 100,
      immutable: true,
    },
    at: {
      type: Date,
      required: true,
      immutable: true,
    },
  },
  { _id: false }
);

export interface SellerPayoutRecord {
  sellerId: Types.ObjectId;
  amountPaisa: number;
  currency: "BDT";
  requestKey: string;
  method: SellerPayoutMethod;
  accountName: string;
  accountNumber: string;
  accountNumberMasked: string;
  bankName?: string;
  note?: string;
  status: SellerPayoutStatus;
  history: SellerPayoutHistoryRecord[];
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  reviewNote?: string;
  payoutReference?: string;
  paidAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const sellerPayoutSchema = new Schema<SellerPayoutRecord>(
  {
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    amountPaisa: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Payout amount must use integer paisa.",
      },
      immutable: true,
    },
    currency: {
      type: String,
      enum: ["BDT"],
      required: true,
      default: "BDT",
      immutable: true,
    },
    requestKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
      immutable: true,
    },
    method: {
      type: String,
      enum: [...SELLER_PAYOUT_METHODS],
      required: true,
      immutable: true,
    },
    accountName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
      immutable: true,
    },
    accountNumber: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 512,
      select: false,
      immutable: true,
    },
    accountNumberMasked: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
      immutable: true,
    },
    bankName: {
      type: String,
      trim: true,
      maxlength: 100,
      immutable: true,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 300,
      immutable: true,
    },
    status: {
      type: String,
      enum: [...SELLER_PAYOUT_STATUSES],
      required: true,
      default: "requested",
    },
    history: {
      type: [payoutHistorySchema],
      required: true,
      default: [],
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    reviewedAt: Date,
    reviewNote: {
      type: String,
      trim: true,
      maxlength: 300,
    },
    payoutReference: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    paidAt: Date,
  },
  { timestamps: true, versionKey: false }
);

sellerPayoutSchema.index(
  { sellerId: 1, requestKey: 1 },
  { unique: true }
);
sellerPayoutSchema.index({ sellerId: 1, createdAt: -1, _id: -1 });
sellerPayoutSchema.index({ status: 1, createdAt: -1, _id: -1 });
sellerPayoutSchema.index(
  { method: 1, payoutReference: 1 },
  {
    unique: true,
    partialFilterExpression: { payoutReference: { $type: "string" } },
  }
);

const SellerPayout = model<SellerPayoutRecord>("SellerPayout", sellerPayoutSchema);
export default SellerPayout;
