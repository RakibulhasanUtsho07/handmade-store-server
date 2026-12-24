import mongoose, {
  Types,
  type HydratedDocument,
} from "mongoose";

import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import Review from "../models/review.model.js";
import User from "../models/user.model.js";

import { AppError } from "../utils/appError.js";

import type {
  CreateReviewInput,
  ReviewsQuery,
  UpdateReviewInput,
} from "../validators/review.validators.js";

// --------------------------------------------------
// TYPES
// --------------------------------------------------

type ReviewDocument = HydratedDocument<ReviewRecordWithDates>;

interface ReviewRecordWithDates {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  customerId: Types.ObjectId;
  orderId: Types.ObjectId;
  rating: number;
  comment: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicReview {
  id: string;
  productId: string;
  rating: number;
  comment: string;
  customer: {
    id: string;
    name: string;
  };
  verifiedPurchase: true;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductReviewsResult {
  reviews: PublicReview[];
  ratingSummary: {
    average: number;
    count: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ReviewService {
  listProductReviews(
    productId: string,
    query: ReviewsQuery
  ): Promise<ProductReviewsResult>;

  createProductReview(
    customerId: string,
    productId: string,
    input: CreateReviewInput
  ): Promise<PublicReview>;

  updateReview(
    customerId: string,
    reviewId: string,
    input: UpdateReviewInput
  ): Promise<PublicReview>;

  deleteReview(
    customerId: string,
    reviewId: string
  ): Promise<void>;
}

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const validateObjectId = (
  value: string,
  label: string
): Types.ObjectId => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(400, `Invalid ${label}.`);
  }

  return new Types.ObjectId(value);
};

const isDuplicateKeyError = (
  error: unknown
): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

const getReviewSort = (
  sort: ReviewsQuery["sort"]
): Record<string, 1 | -1> => {
  switch (sort) {
    case "oldest":
      return {
        createdAt: 1,
        _id: 1,
      };

    case "rating_high":
      return {
        rating: -1,
        createdAt: -1,
        _id: -1,
      };

    case "rating_low":
      return {
        rating: 1,
        createdAt: -1,
        _id: -1,
      };

    case "newest":
    default:
      return {
        createdAt: -1,
        _id: -1,
      };
  }
};

const toPublicReview = (
  review: {
    _id: Types.ObjectId;
    productId: Types.ObjectId;
    customerId: Types.ObjectId;
    rating: number;
    comment: string;
    createdAt: Date;
    updatedAt: Date;
  },
  customerName: string
): PublicReview => ({
  id: review._id.toString(),
  productId: review.productId.toString(),
  rating: review.rating,
  comment: review.comment,
  customer: {
    id: review.customerId.toString(),
    name: customerName,
  },
  verifiedPurchase: true,
  createdAt: review.createdAt,
  updatedAt: review.updatedAt,
});

const getCustomerNames = async (
  customerIds: Types.ObjectId[]
): Promise<Map<string, string>> => {
  if (customerIds.length === 0) {
    return new Map();
  }

  const uniqueIds = [
    ...new Map(
      customerIds.map((id) => [id.toString(), id])
    ).values(),
  ];

  const customers = await User.find({
    _id: {
      $in: uniqueIds,
    },
  })
    .select("_id name")
    .lean();

  return new Map(
    customers.map((customer) => [
      customer._id.toString(),
      customer.name,
    ])
  );
};

const refreshProductRating = async (
  productId: Types.ObjectId,
  ratingDelta: number,
  countDelta: number,
  session: mongoose.ClientSession
): Promise<void> => {
  const updated = await Product.updateOne(
    {
      _id: productId,
    },
    [
      {
        $set: {
          ratingTotal: {
            $add: [
              {
                $ifNull: ["$ratingTotal", 0],
              },
              ratingDelta,
            ],
          },
          ratingCount: {
            $add: [
              {
                $ifNull: ["$ratingCount", 0],
              },
              countDelta,
            ],
          },
        },
      },
      {
        $set: {
          ratingAverage: {
            $cond: [
              {
                $gt: ["$ratingCount", 0],
              },
              {
                $round: [
                  {
                    $divide: [
                      "$ratingTotal",
                      "$ratingCount",
                    ],
                  },
                  2,
                ],
              },
              0,
            ],
          },
        },
      },
    ],
    {
      session,
    }
  );

  if (updated.matchedCount !== 1) {
    throw new AppError(
      404,
      "Product not found while updating rating summary."
    );
  }
};

// --------------------------------------------------
// SERVICE
// --------------------------------------------------

export const createReviewService = (): ReviewService => {
  // ----------------------------------------------
  // LIST PRODUCT REVIEWS
  // ----------------------------------------------

  const listProductReviews = async (
    productId: string,
    query: ReviewsQuery
  ): Promise<ProductReviewsResult> => {
    const productObjectId = validateObjectId(
      productId,
      "product ID"
    );

    const product = await Product.findById(productObjectId)
      .select("ratingAverage ratingCount")
      .lean();

    if (!product) {
      throw new AppError(
        404,
        "Product not found."
      );
    }

    const filter = {
      productId: productObjectId,
    };

    const [reviews, total] = await Promise.all([
      Review.find(filter)
        .sort(getReviewSort(query.sort))
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),

      Review.countDocuments(filter),
    ]);

    const customerNames = await getCustomerNames(
      reviews.map((review) => review.customerId)
    );

    return {
      reviews: reviews.map((review) =>
        toPublicReview(
          review,
          customerNames.get(
            review.customerId.toString()
          ) ?? "Former customer"
        )
      ),

      ratingSummary: {
        average: product.ratingAverage ?? 0,
        count: product.ratingCount ?? 0,
      },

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
  // GET ONE REVIEW AFTER MUTATION
  // ----------------------------------------------

  const getOwnedReview = async (
    customerObjectId: Types.ObjectId,
    reviewObjectId: Types.ObjectId
  ): Promise<PublicReview> => {
    const review = await Review.findOne({
      _id: reviewObjectId,
      customerId: customerObjectId,
    }).lean();

    if (!review) {
      throw new AppError(
        404,
        "Review not found."
      );
    }

    const customer = await User.findById(
      customerObjectId
    )
      .select("name")
      .lean();

    return toPublicReview(
      review,
      customer?.name ?? "Former customer"
    );
  };

  // ----------------------------------------------
  // CREATE VERIFIED PRODUCT REVIEW
  // ----------------------------------------------

  const createProductReview = async (
    customerId: string,
    productId: string,
    input: CreateReviewInput
  ): Promise<PublicReview> => {
    const customerObjectId = validateObjectId(
      customerId,
      "customer ID"
    );

    const productObjectId = validateObjectId(
      productId,
      "product ID"
    );

    await Promise.all([
      Review.init(),
      Product.init(),
      Order.init(),
    ]);

    const session = await mongoose.startSession();

    let createdReviewId: Types.ObjectId | null = null;

    try {
      await session.withTransaction(async () => {
        createdReviewId = null;

        const product = await Product.findById(
          productObjectId
        )
          .select("_id")
          .session(session);

        if (!product) {
          throw new AppError(
            404,
            "Product not found."
          );
        }

        const completedOrder = await Order.findOne({
          customerId: customerObjectId,
          status: "completed",
          "payment.status": "paid",
          "items.productId": productObjectId,
        })
          .select("_id")
          .session(session);

        if (!completedOrder) {
          throw new AppError(
            403,
            "A review is allowed only after purchasing and completing an order for this product."
          );
        }

        const [createdReview] = await Review.create(
          [
            {
              productId: productObjectId,
              customerId: customerObjectId,
              orderId: completedOrder._id,
              rating: input.rating,
              comment: input.comment,
            },
          ],
          {
            session,
          }
        );

        if (!createdReview) {
          throw new Error(
            "Review creation returned no document."
          );
        }

        await refreshProductRating(
          productObjectId,
          input.rating,
          1,
          session
        );

        createdReviewId = createdReview._id;
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          409,
          "You have already reviewed this product."
        );
      }

      throw error;
    } finally {
      await session.endSession();
    }

    if (!createdReviewId) {
      throw new Error(
        "Review transaction completed without a review."
      );
    }

    return getOwnedReview(
      customerObjectId,
      createdReviewId
    );
  };

  // ----------------------------------------------
  // UPDATE OWN REVIEW
  // ----------------------------------------------

  const updateReview = async (
    customerId: string,
    reviewId: string,
    input: UpdateReviewInput
  ): Promise<PublicReview> => {
    const customerObjectId = validateObjectId(
      customerId,
      "customer ID"
    );

    const reviewObjectId = validateObjectId(
      reviewId,
      "review ID"
    );

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const review = await Review.findOne({
          _id: reviewObjectId,
          customerId: customerObjectId,
        }).session(session);

        if (!review) {
          throw new AppError(
            404,
            "Review not found."
          );
        }

        const previousRating = review.rating;

        if (input.rating !== undefined) {
          review.rating = input.rating;
        }

        if (input.comment !== undefined) {
          review.comment = input.comment;
        }

        await review.save({
          session,
        });

        const ratingDelta =
          review.rating - previousRating;

        if (ratingDelta !== 0) {
          await refreshProductRating(
            review.productId,
            ratingDelta,
            0,
            session
          );
        }
      });
    } finally {
      await session.endSession();
    }

    return getOwnedReview(
      customerObjectId,
      reviewObjectId
    );
  };

  // ----------------------------------------------
  // DELETE OWN REVIEW
  // ----------------------------------------------

  const deleteReview = async (
    customerId: string,
    reviewId: string
  ): Promise<void> => {
    const customerObjectId = validateObjectId(
      customerId,
      "customer ID"
    );

    const reviewObjectId = validateObjectId(
      reviewId,
      "review ID"
    );

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const review = await Review.findOne({
          _id: reviewObjectId,
          customerId: customerObjectId,
        }).session(session);

        if (!review) {
          throw new AppError(
            404,
            "Review not found."
          );
        }

        await refreshProductRating(
          review.productId,
          -review.rating,
          -1,
          session
        );

        const deleted = await Review.deleteOne(
          {
            _id: reviewObjectId,
            customerId: customerObjectId,
          },
          {
            session,
          }
        );

        if (deleted.deletedCount !== 1) {
          throw new AppError(
            409,
            "Review changed while it was being deleted. Refresh and try again."
          );
        }
      });
    } finally {
      await session.endSession();
    }
  };

  return {
    listProductReviews,
    createProductReview,
    updateReview,
    deleteReview,
  };
};

export const reviewService = createReviewService();
