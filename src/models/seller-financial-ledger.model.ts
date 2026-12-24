import { Schema, model, Types } from "mongoose";

export const SELLER_LEDGER_TYPES = [
  "order_earning",
  "refund_debit",
  "payout_reserved",
  "payout_released",
  "payout_paid",
] as const;

export type SellerLedgerType = (typeof SELLER_LEDGER_TYPES)[number];

export interface SellerFinancialLedgerRecord {
  sellerId: Types.ObjectId;
  orderId?: Types.ObjectId;
  payoutId?: Types.ObjectId;
  type: SellerLedgerType;
  amountPaisa: number;
  currency: "BDT";
  eventKey: string;
  note: string;
  actorId?: Types.ObjectId;
  createdAt?: Date;
}

const ledgerSchema = new Schema<SellerFinancialLedgerRecord>(
  {
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      immutable: true,
    },
    payoutId: {
      type: Schema.Types.ObjectId,
      ref: "SellerPayout",
      immutable: true,
    },
    type: {
      type: String,
      enum: [...SELLER_LEDGER_TYPES],
      required: true,
      immutable: true,
    },
    amountPaisa: {
      type: Number,
      required: true,
      validate: {
        validator: (value: number) => Number.isSafeInteger(value) && value !== 0,
        message: "Ledger amounts must be non-zero integer paisa.",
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
    eventKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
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
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      immutable: true,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

ledgerSchema.index({ eventKey: 1 }, { unique: true });
ledgerSchema.index({ sellerId: 1, createdAt: -1, _id: -1 });
ledgerSchema.index({ sellerId: 1, type: 1, createdAt: -1 });

const SellerFinancialLedger = model<SellerFinancialLedgerRecord>(
  "SellerFinancialLedger",
  ledgerSchema
);

export default SellerFinancialLedger;
