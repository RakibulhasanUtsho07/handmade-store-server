import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createReviewSchema,
  updateReviewSchema,
  productReviewParamsSchema,
  reviewIdParamsSchema,
  reviewsQuerySchema,
} from "../src/validators/review.validators.js";

const VALID_ID = "507f1f77bcf86cd799439011";

test("Accepts a valid product review", () => {
  assert.equal(
    createReviewSchema.safeParse({
      rating: 5,
      comment: "Excellent handmade quality and finish.",
    }).success,
    true
  );
});

test("Rejects ratings outside the integer range 1 to 5", () => {
  for (const rating of [0, 6, 2.5, -1]) {
    assert.equal(
      createReviewSchema.safeParse({
        rating,
        comment: "A sufficiently detailed review.",
      }).success,
      false
    );
  }
});

test("Trims review comments", () => {
  const result = createReviewSchema.parse({
    rating: 4,
    comment: "  Good quality handmade product.  ",
  });

  assert.equal(
    result.comment,
    "Good quality handmade product."
  );
});

test("Rejects short or excessive review comments", () => {
  assert.equal(
    createReviewSchema.safeParse({
      rating: 4,
      comment: "Short",
    }).success,
    false
  );

  assert.equal(
    createReviewSchema.safeParse({
      rating: 4,
      comment: "x".repeat(1001),
    }).success,
    false
  );
});

test("Rejects client-supplied review ownership fields", () => {
  assert.equal(
    createReviewSchema.safeParse({
      rating: 5,
      comment: "Excellent handmade product.",
      customerId: VALID_ID,
      orderId: VALID_ID,
      productId: VALID_ID,
    }).success,
    false
  );
});

test("Accepts partial review updates", () => {
  assert.equal(
    updateReviewSchema.safeParse({
      rating: 3,
    }).success,
    true
  );

  assert.equal(
    updateReviewSchema.safeParse({
      comment: "Updated review with useful details.",
    }).success,
    true
  );
});

test("Rejects empty and unknown review updates", () => {
  assert.equal(
    updateReviewSchema.safeParse({}).success,
    false
  );

  assert.equal(
    updateReviewSchema.safeParse({
      rating: 5,
      customerId: VALID_ID,
    }).success,
    false
  );
});

test("Validates product and review MongoDB IDs", () => {
  assert.equal(
    productReviewParamsSchema.safeParse({
      productId: VALID_ID,
    }).success,
    true
  );

  assert.equal(
    reviewIdParamsSchema.safeParse({
      reviewId: "invalid",
    }).success,
    false
  );
});

test("Applies safe review pagination defaults", () => {
  assert.deepEqual(
    reviewsQuerySchema.parse({}),
    {
      page: 1,
      limit: 10,
      sort: "newest",
    }
  );
});

test("Parses review pagination and sorting", () => {
  assert.deepEqual(
    reviewsQuerySchema.parse({
      page: "2",
      limit: "20",
      sort: "rating_high",
    }),
    {
      page: 2,
      limit: 20,
      sort: "rating_high",
    }
  );
});

test("Rejects invalid review pagination and sort values", () => {
  for (const query of [
    { page: "0" },
    { limit: "51" },
    { sort: "random" },
    { extra: "value" },
  ]) {
    assert.equal(
      reviewsQuerySchema.safeParse(query).success,
      false
    );
  }
});
