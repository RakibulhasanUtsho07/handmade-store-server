import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";
import {
  createAdminInventoryControllers,
  type AdminInventoryService,
} from "../src/controllers/admin-inventory.controller.js";
import { createAdminInventoryRouter } from "../src/routes/admin-inventory.routes.js";
import type { UserRole } from "../src/models/user.model.js";
import type { AdminInventoryResult } from "../src/services/admin-inventory.service.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const ADMIN_ID = "507f1f77bcf86cd799439011";

const result: AdminInventoryResult = {
  products: [],
  summary: {
    totalProducts: 4,
    inStock: 3,
    lowStock: 1,
    outOfStock: 1,
    totalUnits: 17,
    stockValue: 2450,
  },
  pagination: { page: 2, limit: 15, total: 21, totalPages: 2 },
  lowStockThreshold: 5,
};

const createTestApp = (role: UserRole | null = "admin") => {
  let receivedQuery: unknown;
  const service: AdminInventoryService = {
    listInventory: async (query) => {
      receivedQuery = query;
      return result;
    },
  };
  const authenticate: RequestHandler = (req, _res, next) => {
    if (role) {
      req.authUser = {
        id: ADMIN_ID,
        name: "Marketplace Admin",
        email: "admin@example.test",
        role,
      };
    }
    next();
  };

  const app = express();
  app.use(
    "/api/admin/inventory",
    createAdminInventoryRouter(
      createAdminInventoryControllers(service),
      authenticate,
    ),
  );
  app.use(errorHandler);
  return { app, getReceivedQuery: () => receivedQuery };
};

test("Admins can list inventory with validated filters and summary", async () => {
  const { app, getReceivedQuery } = createTestApp();
  const response = await request(app).get(
    "/api/admin/inventory?page=2&limit=15&stock=low_stock&search=basket",
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.summary.lowStock, 1);
  assert.equal(response.body.data.lowStockThreshold, 5);
  assert.deepEqual(getReceivedQuery(), {
    page: 2,
    limit: 15,
    stock: "low_stock",
    search: "basket",
  });
});

test("Non-admin accounts cannot access marketplace inventory", async () => {
  const { app } = createTestApp("seller");
  const response = await request(app).get("/api/admin/inventory");
  assert.equal(response.status, 403);
});

test("Unauthenticated visitors cannot access marketplace inventory", async () => {
  const { app } = createTestApp(null);
  const response = await request(app).get("/api/admin/inventory");
  assert.equal(response.status, 401);
});

test("Invalid inventory filters are rejected before the service runs", async () => {
  const { app, getReceivedQuery } = createTestApp();
  const response = await request(app).get("/api/admin/inventory?stock=unknown");
  assert.equal(response.status, 400);
  assert.equal(getReceivedQuery(), undefined);
});
