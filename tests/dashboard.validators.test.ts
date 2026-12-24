import { test } from "node:test";
import assert from "node:assert/strict";

import {
  dashboardQuerySchema,
} from "../src/validators/dashboard.validators.js";

test("Dashboard query defaults to the last 30 days", () => {
  assert.deepEqual(
    dashboardQuerySchema.parse({}),
    { period: "30d" }
  );
});

test("Dashboard query accepts supported periods", () => {
  for (const period of ["7d", "30d", "90d"] as const) {
    assert.deepEqual(
      dashboardQuerySchema.parse({ period }),
      { period }
    );
  }
});

test("Dashboard query rejects unsupported periods", () => {
  assert.equal(
    dashboardQuerySchema.safeParse({ period: "365d" }).success,
    false
  );
});

test("Dashboard query rejects unknown fields", () => {
  assert.equal(
    dashboardQuerySchema.safeParse({
      period: "30d",
      sellerId: "507f1f77bcf86cd799439011",
    }).success,
    false
  );
});
