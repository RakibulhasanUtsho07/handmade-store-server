import { test } from "node:test";
import assert from "node:assert/strict";

import {
  adminPaymentOrderParamsSchema,
  adminPaymentsQuerySchema,
  adminRefundsQuerySchema,
  reviewPaymentSchema,
  updateRefundStatusSchema,
} from "../src/validators/admin-payment.validators.js";

// --------------------------------------------------
// PAYMENT QUERY TESTS
// --------------------------------------------------

test(
  "admin payment query applies pagination defaults",
  () => {
    const result =
      adminPaymentsQuerySchema.safeParse({});

    assert.equal(result.success, true);

    if (result.success) {
      assert.equal(result.data.page, 1);
      assert.equal(result.data.limit, 20);
    }
  }
);

test(
  "admin payment query validates status and search",
  () => {
    const result =
      adminPaymentsQuerySchema.safeParse({
        page: "2",
        limit: "50",
        status: "under_review",
        search: "HMS123",
      });

    assert.equal(result.success, true);

    if (result.success) {
      assert.equal(result.data.page, 2);
      assert.equal(result.data.limit, 50);
      assert.equal(result.data.status, "under_review");
      assert.equal(result.data.search, "HMS123");
    }
  }
);

test(
  "admin payment query rejects unknown fields and excessive limit",
  () => {
    assert.equal(
      adminPaymentsQuerySchema.safeParse({
        limit: 101,
      }).success,
      false
    );

    assert.equal(
      adminPaymentsQuerySchema.safeParse({
        unexpected: true,
      }).success,
      false
    );
  }
);

// --------------------------------------------------
// REFUND QUERY TESTS
// --------------------------------------------------

test(
  "admin refund query validates refund states",
  () => {
    for (const status of [
      "due",
      "processing",
      "refunded",
      "failed",
    ]) {
      assert.equal(
        adminRefundsQuerySchema.safeParse({
          status,
        }).success,
        true
      );
    }

    assert.equal(
      adminRefundsQuerySchema.safeParse({
        status: "unknown",
      }).success,
      false
    );
  }
);

// --------------------------------------------------
// ORDER PARAMETER TESTS
// --------------------------------------------------

test(
  "admin payment route validates Mongo order ID",
  () => {
    assert.equal(
      adminPaymentOrderParamsSchema.safeParse({
        orderId: "507f1f77bcf86cd799439011",
      }).success,
      true
    );

    assert.equal(
      adminPaymentOrderParamsSchema.safeParse({
        orderId: "invalid-id",
      }).success,
      false
    );
  }
);

// --------------------------------------------------
// REVIEW TESTS
// --------------------------------------------------

test(
  "payment review accepts approve and reject decisions",
  () => {
    for (const decision of [
      "approve",
      "reject",
    ]) {
      assert.equal(
        reviewPaymentSchema.safeParse({
          decision,
          note: "Payment verification completed.",
        }).success,
        true
      );
    }
  }
);

test(
  "payment review rejects invalid decision and short note",
  () => {
    assert.equal(
      reviewPaymentSchema.safeParse({
        decision: "pending",
        note: "Valid review note.",
      }).success,
      false
    );

    assert.equal(
      reviewPaymentSchema.safeParse({
        decision: "approve",
        note: "ok",
      }).success,
      false
    );
  }
);

// --------------------------------------------------
// REFUND ACTION TESTS
// --------------------------------------------------

test(
  "refund initiation accepts a valid action and note",
  () => {
    const result =
      updateRefundStatusSchema.safeParse({
        action: "initiate",
        note: "Initiate customer refund.",
      });

    assert.equal(result.success, true);
  }
);

test(
  "refund status check accepts a valid action and note",
  () => {
    const result =
      updateRefundStatusSchema.safeParse({
        action: "check",
        note: "Verify current refund status.",
      });

    assert.equal(result.success, true);
  }
);

test(
  "refund actions require a meaningful note",
  () => {
    assert.equal(
      updateRefundStatusSchema.safeParse({
        action: "initiate",
        note: "ok",
      }).success,
      false
    );

    assert.equal(
      updateRefundStatusSchema.safeParse({
        action: "check",
        note: "",
      }).success,
      false
    );
  }
);

test(
  "refund actions reject unknown actions",
  () => {
    assert.equal(
      updateRefundStatusSchema.safeParse({
        action: "refunded",
        note: "Invalid action.",
      }).success,
      false
    );

    assert.equal(
      updateRefundStatusSchema.safeParse({
        action: "failed",
        note: "Invalid action.",
      }).success,
      false
    );
  }
);

test(
  "refund actions reject manually supplied gateway status",
  () => {
    assert.equal(
      updateRefundStatusSchema.safeParse({
        action: "initiate",
        status: "refunded",
        note: "Manual completion attempt.",
      }).success,
      false
    );
  }
);

test(
  "refund actions reject unknown properties",
  () => {
    assert.equal(
      updateRefundStatusSchema.safeParse({
        action: "check",
        note: "Check refund.",
        reference: "MANUAL-REFERENCE",
      }).success,
      false
    );
  }
);