import { Schema, model, Types } from "mongoose";

export interface ReviewRecord {
  productId: Types.ObjectId;
  customerId: Types.ObjectId;
  orderId: Types.ObjectId;
  rating: number;
  comment: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const reviewSchema = new Schema<ReviewRecord>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },

    customerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },

    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: {
        validator: Number.isSafeInteger,
        message: "Rating must be a whole number between 1 and 5.",
      },
    },

    comment: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 1000,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// A customer can review a product only once.
reviewSchema.index(
  {
    productId: 1,
    customerId: 1,
  },
  {
    unique: true,
    name: "unique_customer_product_review",
  }
);

// A completed order can provide only one review per product.
reviewSchema.index(
  {
    orderId: 1,
    productId: 1,
  },
  {
    unique: true,
    name: "unique_order_product_review",
  }
);

reviewSchema.index({
  productId: 1,
  createdAt: -1,
  _id: -1,
});

reviewSchema.index({
  productId: 1,
  rating: -1,
  createdAt: -1,
});

const Review = model<ReviewRecord>(
  "Review",
  reviewSchema
);

export default Review;