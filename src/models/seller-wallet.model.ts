import { Schema, model, Types } from "mongoose";

export interface SellerWalletRecord {
  sellerId: Types.ObjectId;
  availableBalancePaisa: number;
  reservedBalancePaisa: number;
  lifetimeEarningsPaisa: number;
  refundedPaisa: number;
  paidOutPaisa: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const safeInteger = (value: number) => Number.isSafeInteger(value);

const sellerWalletSchema = new Schema<SellerWalletRecord>(
  {
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    availableBalancePaisa: {
      type: Number,
      required: true,
      default: 0,
      validate: { validator: safeInteger, message: "Wallet balance must use integer paisa." },
    },
    reservedBalancePaisa: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: safeInteger, message: "Reserved balance must use integer paisa." },
    },
    lifetimeEarningsPaisa: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: safeInteger, message: "Lifetime earnings must use integer paisa." },
    },
    refundedPaisa: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: safeInteger, message: "Refund total must use integer paisa." },
    },
    paidOutPaisa: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: safeInteger, message: "Payout total must use integer paisa." },
    },
  },
  { timestamps: true, versionKey: false }
);

sellerWalletSchema.index({ sellerId: 1 }, { unique: true });

const SellerWallet = model<SellerWalletRecord>("SellerWallet", sellerWalletSchema);
export default SellerWallet;
