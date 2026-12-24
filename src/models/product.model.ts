import { Schema, model, Types } from "mongoose";

export interface ProductRecord {
  sellerId: Types.ObjectId;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  imageUrl: string;
  ratingAverage?: number;
  ratingCount?: number;
  ratingTotal?: number;
}

const productSchema = new Schema<ProductRecord>(
  {
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },

    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 3000,
    },

    category: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: 50,
    },

    price: {
      type: Number,
      required: true,
      min: 0.01,
    },

    stock: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (value: number) =>
          Number.isSafeInteger(value),
        message: "Stock must be a non-negative integer.",
      },
    },

    imageUrl: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2048,
      validate: {
        validator: (value: string) => {
          try {
            const url = new URL(value);
            return (
              url.protocol === "https:" ||
              url.protocol === "http:"
            );
          } catch {
            return false;
          }
        },
        message: "Image URL must be a valid HTTP or HTTPS URL.",
      },
    },

    ratingAverage: {
      type: Number,
      min: 0,
      max: 5,
      default: 0,
    },

    ratingCount: {
      type: Number,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Rating count must be a non-negative integer.",
      },
    },

    // Internal aggregate used to update average ratings atomically.
    ratingTotal: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

productSchema.index({
  category: 1,
  price: 1,
  createdAt: -1,
});

productSchema.index({
  sellerId: 1,
  createdAt: -1,
});

const Product = model<ProductRecord>(
  "Product",
  productSchema
);

export default Product;