import { Schema, model, Types } from "mongoose";

export interface CartItemRecord {
  productId: Types.ObjectId;
  quantity: number;
}

export interface CartRecord {
  customerId: Types.ObjectId;
  items: CartItemRecord[];
  revision: number;
}

const cartItemSchema = new Schema<CartItemRecord>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      max: 1000,
      validate: {
        validator: Number.isSafeInteger,
        message: "Cart quantity must be a positive integer.",
      },
    },
  },
  { _id: false }
);

const cartSchema = new Schema<CartRecord>(
  {
    customerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    items: {
      type: [cartItemSchema],
      default: [],
      validate: {
        validator: (items: CartItemRecord[]) => items.length <= 20,
        message: "A cart cannot contain more than 20 products.",
      },
    },
    revision: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Cart revision must be a non-negative integer.",
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

cartSchema.index({ customerId: 1 }, { unique: true });

const Cart = model<CartRecord>("Cart", cartSchema);

export default Cart;
