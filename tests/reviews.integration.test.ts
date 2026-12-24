import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import mongoose, { Types } from "mongoose";

import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import Review from "../src/models/review.model.js";
import User from "../src/models/user.model.js";

import {
  createReviewService,
} from "../src/services/review.service.js";

import {
  createProductService,
} from "../src/services/product.service.js";

import { AppError } from "../src/utils/appError.js";

const TEST_DATABASE_NAME =
  `hms_reviews_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

test(
  "Verified product reviews preserve ownership, uniqueness and rating aggregates",
  async (t) => {
    const mongoUri = process.env.MONGODB_TEST_URI;

    assert.ok(
      mongoUri,
      "MONGODB_TEST_URI is required. Configure it in your local .env file."
    );

    let connected = false;

    const userIds: Types.ObjectId[] = [];
    const productIds: Types.ObjectId[] = [];
    const orderIds: Types.ObjectId[] = [];

    try {
      await mongoose.connect(mongoUri, {
        dbName: TEST_DATABASE_NAME,
        serverSelectionTimeoutMS: 10000,
        appName: "handmade-store-review-integration-tests",
      });

      connected = true;

      assert.equal(
        mongoose.connection.name,
        TEST_DATABASE_NAME
      );

      await Promise.all([
        User.init(),
        Product.init(),
        Order.init(),
        Review.init(),
      ]);

      const runId = randomUUID();

      const createUser = async (
        name: string,
        role: "customer" | "seller"
      ) => {
        const user = await User.create({
          name,
          email: `${runId}-${userIds.length + 1}@example.test`,
          role,
          isBlocked: false,
        });

        userIds.push(user._id);
        return user;
      };

      const seller = await createUser(
        "Review Test Seller",
        "seller"
      );

      const customer = await createUser(
        "Review Test Customer",
        "customer"
      );

      const otherCustomer = await createUser(
        "Other Review Customer",
        "customer"
      );

      const product = await Product.create({
        sellerId: seller._id,
        name: "Review Integration Basket",
        description: "Product used for review lifecycle tests.",
        category: "integration-test",
        price: 500,
        stock: 10,
        imageUrl: "https://example.com/review-basket.jpg",
      });

      productIds.push(product._id);

      const uncompletedProduct = await Product.create({
        sellerId: seller._id,
        name: "Uncompleted Order Product",
        description: "Product without a completed order.",
        category: "integration-test",
        price: 300,
        stock: 5,
        imageUrl: "https://example.com/uncompleted-product.jpg",
      });

      productIds.push(uncompletedProduct._id);

      let orderSequence = 0;

      const createOrder = async (
        customerId: Types.ObjectId,
        productId: Types.ObjectId,
        status: "completed" | "pending" = "completed",
        paymentStatus: "paid" | "pending" = "paid"
      ) => {
        orderSequence += 1;

        const order = await Order.create({
          customerId,
          sellerId: seller._id,
          items: [
            {
              productId,
              name: "Review Integration Product",
              price: 500,
              quantity: 1,
            },
          ],
          total: 500,
          address: "Integration Test Address, Dhaka, Bangladesh",
          phone: "+8801700000000",
          status,
          statusHistory: [
            {
              status,
              note: "Review integration fixture.",
              at: new Date(),
            },
          ],
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          payment: {
            transactionId: `HMRV${runId.slice(0, 12)}${orderSequence}`,
            status: paymentStatus,
            amount: 500,
            currency: "BDT",
            paidAt: paymentStatus === "paid" ? new Date() : undefined,
            auditHistory: [],
          },
        });

        orderIds.push(order._id);
        return order;
      };

      const customerOrder = await createOrder(
        customer._id,
        product._id
      );

      const secondCustomerOrder = await createOrder(
        otherCustomer._id,
        product._id
      );

      await createOrder(
        customer._id,
        uncompletedProduct._id,
        "pending",
        "pending"
      );

      const service = createReviewService();

      let firstReviewId = "";

      await t.test(
        "creates a review only from a completed paid order and updates the aggregate",
        async () => {
          const review = await service.createProductReview(
            customer._id.toString(),
            product._id.toString(),
            {
              rating: 5,
              comment: "Excellent quality and careful handmade finish.",
            }
          );

          firstReviewId = review.id;

          assert.equal(review.rating, 5);
          assert.equal(review.verifiedPurchase, true);
          assert.equal(review.customer.id, customer._id.toString());

          const updatedProduct = await Product.findById(
            product._id
          ).lean();

          assert.ok(updatedProduct);
          assert.equal(updatedProduct.ratingCount, 1);
          assert.equal(updatedProduct.ratingTotal, 5);
          assert.equal(updatedProduct.ratingAverage, 5);
        }
      );

      await t.test(
        "rejects a review when the customer's order is not completed",
        async () => {
          await assert.rejects(
            service.createProductReview(
              customer._id.toString(),
              uncompletedProduct._id.toString(),
              {
                rating: 4,
                comment: "This order has not been completed.",
              }
            ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 403
          );

          assert.equal(
            await Review.countDocuments({
              productId: uncompletedProduct._id,
            }),
            0
          );
        }
      );

      await t.test(
        "prevents a customer from reviewing the same product twice",
        async () => {
          await assert.rejects(
            service.createProductReview(
              customer._id.toString(),
              product._id.toString(),
              {
                rating: 3,
                comment: "A duplicate product review attempt.",
              }
            ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          assert.equal(
            await Review.countDocuments({
              productId: product._id,
              customerId: customer._id,
            }),
            1
          );
        }
      );

      await t.test(
        "allows the author to edit a review and recalculates the average",
        async () => {
          const updated = await service.updateReview(
            customer._id.toString(),
            firstReviewId,
            {
              rating: 3,
              comment: "Updated review after using the basket.",
            }
          );

          assert.equal(updated.rating, 3);
          assert.equal(
            updated.comment,
            "Updated review after using the basket."
          );

          const updatedProduct = await Product.findById(
            product._id
          ).lean();

          assert.ok(updatedProduct);
          assert.equal(updatedProduct.ratingCount, 1);
          assert.equal(updatedProduct.ratingTotal, 3);
          assert.equal(updatedProduct.ratingAverage, 3);
        }
      );

      await t.test(
        "prevents another customer from editing or deleting the review",
        async () => {
          await assert.rejects(
            service.updateReview(
              otherCustomer._id.toString(),
              firstReviewId,
              {
                rating: 1,
              }
            ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 404
          );

          await assert.rejects(
            service.deleteReview(
              otherCustomer._id.toString(),
              firstReviewId
            ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 404
          );
        }
      );

      let secondReviewId = "";

      await t.test(
        "supports one review from another customer and maintains aggregate totals",
        async () => {
          const review = await service.createProductReview(
            otherCustomer._id.toString(),
            product._id.toString(),
            {
              rating: 5,
              comment: "Beautifully made and worth the price.",
            }
          );

          secondReviewId = review.id;

          const updatedProduct = await Product.findById(
            product._id
          ).lean();

          assert.ok(updatedProduct);
          assert.equal(updatedProduct.ratingCount, 2);
          assert.equal(updatedProduct.ratingTotal, 8);
          assert.equal(updatedProduct.ratingAverage, 4);
        }
      );

      await t.test(
        "lists public reviews with pagination and current rating summary",
        async () => {
          const result = await service.listProductReviews(
            product._id.toString(),
            {
              page: 1,
              limit: 1,
              sort: "rating_high",
            }
          );

          assert.equal(result.reviews.length, 1);
          assert.equal(result.pagination.total, 2);
          assert.equal(result.pagination.totalPages, 2);
          assert.equal(result.ratingSummary.average, 4);
          assert.equal(result.ratingSummary.count, 2);
        }
      );

      await t.test(
        "blocks product deletion while customer reviews exist",
        async () => {
          const productService = createProductService();

          await assert.rejects(
            productService.deleteProduct(
              product._id.toString(),
              seller._id.toString()
            ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          assert.ok(
            await Product.exists({
              _id: product._id,
            })
          );
        }
      );

      await t.test(
        "deletes an author's review and recalculates the aggregate",
        async () => {
          await service.deleteReview(
            customer._id.toString(),
            firstReviewId
          );

          const updatedProduct = await Product.findById(
            product._id
          ).lean();

          assert.ok(updatedProduct);
          assert.equal(updatedProduct.ratingCount, 1);
          assert.equal(updatedProduct.ratingTotal, 5);
          assert.equal(updatedProduct.ratingAverage, 5);

          assert.equal(
            await Review.countDocuments({
              productId: product._id,
            }),
            1
          );
        }
      );

      await t.test(
        "rejects repeated deletion and allows product deletion after the last review is removed",
        async () => {
          await assert.rejects(
            service.deleteReview(
              customer._id.toString(),
              firstReviewId
            ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 404
          );

          await service.deleteReview(
            otherCustomer._id.toString(),
            secondReviewId
          );

          const productAfterLastReview = await Product.findById(
            product._id
          ).lean();

          assert.ok(productAfterLastReview);
          assert.equal(productAfterLastReview.ratingCount, 0);
          assert.equal(productAfterLastReview.ratingTotal, 0);
          assert.equal(productAfterLastReview.ratingAverage, 0);

          const productService = createProductService();

          await productService.deleteProduct(
            product._id.toString(),
            seller._id.toString()
          );

          assert.equal(
            await Product.exists({
              _id: product._id,
            }),
            null
          );
        }
      );

      // Keep references for cleanup explicit and avoid touching
      // any database outside this isolated integration database.
      assert.ok(customerOrder._id);
      assert.ok(secondCustomerOrder._id);

      console.log(
        `Review integration checks used isolated database: ${TEST_DATABASE_NAME}`
      );
    } finally {
      if (connected) {
        try {
          if (orderIds.length > 0) {
            await Order.deleteMany({
              _id: {
                $in: orderIds,
              },
            });
          }

          if (productIds.length > 0) {
            await Product.deleteMany({
              _id: {
                $in: productIds,
              },
            });
          }

          if (userIds.length > 0) {
            await User.deleteMany({
              _id: {
                $in: userIds,
              },
            });
          }
        } finally {
          await mongoose.connection.dropDatabase();
          await mongoose.disconnect();
        }
      }
    }
  }
);
