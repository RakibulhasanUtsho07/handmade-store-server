import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createDashboardControllers,
  type DashboardService,
} from "../src/controllers/dashboard.controller.js";
import {
  createDashboardRouter,
} from "../src/routes/dashboard.routes.js";
import type { DashboardStats } from "../src/services/dashboard.service.js";
import type { UserRole } from "../src/models/user.model.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const USER_ID = "507f1f77bcf86cd799439011";

const makeStats = (role: UserRole, period: "7d" | "30d" | "90d"): DashboardStats => ({
  role,
  period,
  generatedAt: new Date("2026-12-24T00:00:00.000Z"),
  orders: {
    total: 0,
    byStatus: {
      pending: 0,
      paid: 0,
      approved: 0,
      completed: 0,
      cancelled: 0,
    },
  },
  payments: {
    total: 0,
    byStatus: {
      pending: 0,
      paid: 0,
      failed: 0,
      refund_due: 0,
      under_review: 0,
      refunded: 0,
    },
  },
  financials: {
    currency: "BDT",
    grossRevenue: 0,
    paidOrderCount: 0,
    averageOrderValue: 0,
    trend: [],
    ...(role !== "customer" ? { topProducts: [] } : {}),
  },
  ...(role !== "customer"
    ? { products: { total: 0, inStock: 0, outOfStock: 0 } }
    : {}),
  ...(role === "admin"
    ? { users: { total: 0, customers: 0, sellers: 0, admins: 0, blocked: 0 } }
    : {}),
});

const createTestApp = (role?: UserRole) => {
  let receivedActor: { id: string; role: UserRole } | undefined;
  let receivedPeriod: "7d" | "30d" | "90d" | undefined;

  const service: DashboardService = {
    getStats: async (actor, query) => {
      receivedActor = actor;
      receivedPeriod = query.period;
      return makeStats(actor.role, query.period);
    },
  };

  const authenticate: RequestHandler = (req, _res, next) => {
    if (role) {
      req.authUser = {
        id: USER_ID,
        name: "Dashboard User",
        email: "dashboard@example.com",
        role,
      };
    }
    next();
  };

  const app = express();
  app.use(
    "/api/dashboard",
    createDashboardRouter(
      createDashboardControllers(service),
      authenticate
    )
  );
  app.use(errorHandler);

  return {
    app,
    getReceived: () => ({ actor: receivedActor, period: receivedPeriod }),
  };
};

test("Admin can read global dashboard statistics", async () => {
  const { app, getReceived } = createTestApp("admin");

  const response = await request(app)
    .get("/api/dashboard/stats?period=7d");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.stats.role, "admin");
  assert.equal(response.body.data.stats.users.total, 0);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(getReceived(), {
    actor: { id: USER_ID, role: "admin" },
    period: "7d",
  });
});

test("Seller can read the seller-scoped dashboard", async () => {
  const { app, getReceived } = createTestApp("seller");

  const response = await request(app)
    .get("/api/dashboard/stats?period=90d");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.stats.role, "seller");
  assert.equal(response.body.data.stats.products.total, 0);
  assert.equal(response.body.data.stats.users, undefined);
  assert.deepEqual(getReceived(), {
    actor: { id: USER_ID, role: "seller" },
    period: "90d",
  });
});

test("Customer can read only their own dashboard scope", async () => {
  const { app, getReceived } = createTestApp("customer");

  const response = await request(app)
    .get("/api/dashboard/stats");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.stats.role, "customer");
  assert.equal(response.body.data.stats.products, undefined);
  assert.equal(response.body.data.stats.users, undefined);
  assert.equal(response.body.data.stats.financials.topProducts, undefined);
  assert.deepEqual(getReceived(), {
    actor: { id: USER_ID, role: "customer" },
    period: "30d",
  });
});

test("Unauthenticated users cannot read dashboard statistics", async () => {
  const { app } = createTestApp();

  const response = await request(app)
    .get("/api/dashboard/stats");

  assert.equal(response.status, 401);
});

test("Dashboard route rejects invalid periods and unknown query parameters", async () => {
  const { app } = createTestApp("admin");

  const invalidPeriod = await request(app)
    .get("/api/dashboard/stats?period=365d");

  const unknownParameter = await request(app)
    .get("/api/dashboard/stats?period=30d&sellerId=507f1f77bcf86cd799439012");

  assert.equal(invalidPeriod.status, 400);
  assert.equal(unknownParameter.status, 400);
});
