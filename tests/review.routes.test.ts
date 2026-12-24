import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createReviewControllers,
} from "../src/controllers/review.controller.js";

import {
  createReviewRouter,
} from "../src/routes/review.routes.js";

import type {
  PublicReview,
  ReviewService,
} from "../src/services/review.service.js";

import type {
  UserRole,
} from "../src/models/user.model.js";

import { AppError } from "../src/utils/appError.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439011";
const OTHER_CUSTOMER_ID = "507f1f77bcf86cd799439012";
const PRODUCT_ID = "507f1f77bcf86cd799439013";
const REVIEW_ID = "507f1f77bcf86cd799439014";

const sampleReview: PublicReview = {
  id: REVIEW_ID,
  productId: PRODUCT_ID,
  rating: 5,
  comment: "Excellent handmade quality and finish.",
  customer: {
    id: CUSTOMER_ID,
    name: "Test Customer",
  },
  verifiedPurchase: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const createTestApp = (
  role: UserRole | null,
  actorId = CUSTOMER_ID
) => {
  const state: {
    listProductId?: string;
    listQuery?: {
      page: number;
      limit: number;
      sort: "newest" | "oldest" | "rating_high" | "rating_low";
    };
    created?: {
      customerId: string;
      productId: string;
    };
    updated?: {
      customerId: string;
      reviewId: string;
    };
    deleted?: {
      customerId: string;
      reviewId: string;
    };
  } = {};

  const service: ReviewService = {
    listProductReviews: async (productId, query) => {
      state.listProductId = productId;
      state.listQuery = query;

      return {
        reviews: [sampleReview],
        ratingSummary: {
          average: 5,
          count: 1,
        },
        pagination: {
          page: query.page,
          limit: query.limit,
          total: 1,
          totalPages: 1,
        },
      };
    },

    createProductReview: async (
      customerId,
      productId
    ) => {
      state.created = {
        customerId,
        productId,
      };

      return sampleReview;
    },

    updateReview: async (
      customerId,
      reviewId
    ) => {
      state.updated = {
        customerId,
        reviewId,
      };

      if (customerId !== CUSTOMER_ID) {
        throw new AppError(404, "Review not found.");
      }

      return sampleReview;
    },

    deleteReview: async (
      customerId,
      reviewId
    ) => {
      state.deleted = {
        customerId,
        reviewId,
      };

      if (customerId !== CUSTOMER_ID) {
        throw new AppError(404, "Review not found.");
      }
    },
  };

  const authenticate: RequestHandler = (
    req,
    _res,
    next
  ) => {
    if (role) {
      req.authUser = {
        id: actorId,
        name: "Test User",
        email: "test@example.com",
        role,
      };
    }

    next();
  };

  const app = express();

  app.use(express.json());

  app.use(
    "/api",
    createReviewRouter(
      createReviewControllers(service),
      authenticate
    )
  );

  app.use(errorHandler);

  return {
    app,
    state,
  };
};

test("Public users can list product reviews", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .get(`/api/products/${PRODUCT_ID}/reviews`);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(
    response.body.data.reviews[0].id,
    REVIEW_ID
  );
  assert.equal(
    response.body.data.ratingSummary.average,
    5
  );
  assert.equal(state.listProductId, PRODUCT_ID);
  assert.equal(state.listQuery?.page, 1);
});

test("Public users can sort and paginate product reviews", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .get(
      `/api/products/${PRODUCT_ID}/reviews?page=2&limit=20&sort=rating_high`
    );

  assert.equal(response.status, 200);
  assert.deepEqual(state.listQuery, {
    page: 2,
    limit: 20,
    sort: "rating_high",
  });
});

test("Customers can submit product reviews", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .post(`/api/products/${PRODUCT_ID}/reviews`)
    .send({
      rating: 5,
      comment: "Excellent handmade quality and finish.",
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.deepEqual(state.created, {
    customerId: CUSTOMER_ID,
    productId: PRODUCT_ID,
  });
});

test("Sellers cannot submit customer reviews", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .post(`/api/products/${PRODUCT_ID}/reviews`)
    .send({
      rating: 5,
      comment: "Excellent handmade quality and finish.",
    });

  assert.equal(response.status, 403);
  assert.equal(state.created, undefined);
});

test("Unauthenticated users cannot submit reviews", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .post(`/api/products/${PRODUCT_ID}/reviews`)
    .send({
      rating: 5,
      comment: "Excellent handmade quality and finish.",
    });

  assert.equal(response.status, 401);
  assert.equal(state.created, undefined);
});

test("Customers can update their own review", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .patch(`/api/reviews/${REVIEW_ID}`)
    .send({
      rating: 4,
    });

  assert.equal(response.status, 200);
  assert.deepEqual(state.updated, {
    customerId: CUSTOMER_ID,
    reviewId: REVIEW_ID,
  });
});

test("Customers cannot update another customer's review", async () => {
  const { app } = createTestApp(
    "customer",
    OTHER_CUSTOMER_ID
  );

  const response = await request(app)
    .patch(`/api/reviews/${REVIEW_ID}`)
    .send({
      rating: 4,
    });

  assert.equal(response.status, 404);
});

test("Customers can delete their own review", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .delete(`/api/reviews/${REVIEW_ID}`);

  assert.equal(response.status, 200);
  assert.deepEqual(state.deleted, {
    customerId: CUSTOMER_ID,
    reviewId: REVIEW_ID,
  });
});

test("Rejects malformed review IDs and invalid input", async () => {
  const { app, state } = createTestApp("customer");

  const malformed = await request(app)
    .patch("/api/reviews/not-an-id")
    .send({
      rating: 5,
    });

  const invalidBody = await request(app)
    .post(`/api/products/${PRODUCT_ID}/reviews`)
    .send({
      rating: 6,
      comment: "Invalid rating value.",
    });

  assert.equal(malformed.status, 400);
  assert.equal(invalidBody.status, 400);
  assert.equal(state.created, undefined);
});

test("Rejects extra fields in review update requests", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .patch(`/api/reviews/${REVIEW_ID}`)
    .send({
      rating: 4,
      customerId: OTHER_CUSTOMER_ID,
    });

  assert.equal(response.status, 400);
  assert.equal(state.updated, undefined);
});
