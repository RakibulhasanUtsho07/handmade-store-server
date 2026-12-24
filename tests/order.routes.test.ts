import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createOrderControllers,
  type OrderManagementService,
} from "../src/controllers/order.controller.js";

import {
  createOrderRouter,
} from "../src/routes/order.routes.js";

import type {
  OrderResponse,
  OrdersResult,
} from "../src/services/order.service.js";

import type { UserRole } from "../src/models/user.model.js";

import { AppError } from "../src/utils/appError.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439011";
const SELLER_ID = "507f1f77bcf86cd799439014";
const PRODUCT_ID = "507f1f77bcf86cd799439012";
const ORDER_ID = "507f1f77bcf86cd799439013";

const validInput = {
  items: [{ productId: PRODUCT_ID, quantity: 2 }],
  address: "House 10, Road 5, Dhaka",
  phone: "+8801712345678",
};

const sampleOrder: OrderResponse = {
  id: ORDER_ID,
  customerId: CUSTOMER_ID,
  sellerId: SELLER_ID,
  items: [
    {
      productId: PRODUCT_ID,
      name: "Handmade Basket",
      price: 500,
      quantity: 2,
    },
  ],
  total: 1000,
  address: validInput.address,
  phone: validInput.phone,
  status: "pending",
  statusHistory: [
    {
      status: "pending",
      actorId: CUSTOMER_ID,
      note: "Order placed. Awaiting payment.",
      at: new Date("2026-12-24T03:00:00.000Z"),
    },
  ],
  expiresAt: new Date("2026-12-24T03:30:00.000Z"),
  payment: {
    transactionId: "HMS-test-transaction",
    status: "pending",
    amount: 1000,
    currency: "BDT",
  },
};

const createTestApp = (
  role: UserRole | null
) => {
  const state: {
    customerId?: string;
    createInput?: unknown;
    list?: {
      actorId: string;
      role: UserRole;
      query: unknown;
    };
    detail?: {
      actorId: string;
      role: UserRole;
      orderId: string;
    };
    update?: {
      actorId: string;
      role: UserRole;
      orderId: string;
      status: string;
    };
  } = {};

  const sampleList: OrdersResult = {
    orders: [sampleOrder],
    pagination: {
      page: 1,
      limit: 12,
      total: 1,
      totalPages: 1,
    },
  };

  const service: OrderManagementService = {
    createOrder: async (customerId, input) => {
      state.customerId = customerId;
      state.createInput = input;

      return {
        ...sampleOrder,
        customerId,
      };
    },

    listOrders: async (actorId, actorRole, query) => {
      state.list = {
        actorId,
        role: actorRole,
        query,
      };

      return sampleList;
    },

    getOrder: async (actorId, actorRole, orderId) => {
      state.detail = {
        actorId,
        role: actorRole,
        orderId,
      };

      if (orderId !== ORDER_ID) {
        throw new AppError(404, "Order not found.");
      }

      return sampleOrder;
    },

    updateOrderStatus: async (
      actorId,
      actorRole,
      orderId,
      input
    ) => {
      state.update = {
        actorId,
        role: actorRole,
        orderId,
        status: input.status,
      };

      return {
        ...sampleOrder,
        status: input.status,
      };
    },
  };

  const authenticate: RequestHandler = (
    req,
    _res,
    next
  ) => {
    if (role) {
      req.authUser = {
        id: role === "seller" ? SELLER_ID : CUSTOMER_ID,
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
    "/api/orders",
    createOrderRouter(
      createOrderControllers(service),
      authenticate
    )
  );

  app.use(errorHandler);

  return { app, state };
};

test("Customers can create orders", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .post("/api/orders")
    .send(validInput);

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(state.customerId, CUSTOMER_ID);
  assert.deepEqual(state.createInput, validInput);
});

test("Sellers cannot create customer orders", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .post("/api/orders")
    .send(validInput);

  assert.equal(response.status, 403);
  assert.equal(state.customerId, undefined);
});

test("Admins cannot create customer orders", async () => {
  const { app, state } = createTestApp("admin");

  const response = await request(app)
    .post("/api/orders")
    .send(validInput);

  assert.equal(response.status, 403);
  assert.equal(state.customerId, undefined);
});

test("Unauthenticated users cannot create orders", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .post("/api/orders")
    .send(validInput);

  assert.equal(response.status, 401);
  assert.equal(state.customerId, undefined);
});

test("Rejects invalid order creation data", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .post("/api/orders")
    .send({
      ...validInput,
      items: [],
    });

  assert.equal(response.status, 400);
  assert.equal(state.customerId, undefined);
});

test("Rejects client-supplied price and total", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .post("/api/orders")
    .send({
      ...validInput,
      total: 1,
      items: [
        {
          productId: PRODUCT_ID,
          quantity: 2,
          price: 0.01,
        },
      ],
    });

  assert.equal(response.status, 400);
  assert.equal(state.customerId, undefined);
});

test("Logged-in users can list their visible orders", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .get("/api/orders?page=1&limit=12&status=pending");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.orders.length, 1);
  assert.equal(state.list?.actorId, CUSTOMER_ID);
  assert.equal(state.list?.role, "customer");
});

test("Unauthenticated users cannot list orders", async () => {
  const { app, state } = createTestApp(null);

  const response = await request(app)
    .get("/api/orders");

  assert.equal(response.status, 401);
  assert.equal(state.list, undefined);
});

test("Rejects invalid order listing filters", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .get("/api/orders?status=unknown");

  assert.equal(response.status, 400);
  assert.equal(state.list, undefined);
});

test("Logged-in users can request order details", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .get(`/api/orders/${ORDER_ID}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.order.id, ORDER_ID);
  assert.equal(state.detail?.orderId, ORDER_ID);
});

test("Rejects malformed order IDs", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .get("/api/orders/invalid");

  assert.equal(response.status, 400);
  assert.equal(state.detail, undefined);
});

test("Customers can request order cancellation", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .patch(`/api/orders/${ORDER_ID}/status`)
    .send({ status: "cancelled" });

  assert.equal(response.status, 200);
  assert.equal(state.update?.role, "customer");
  assert.equal(state.update?.status, "cancelled");
});

test("Sellers can request order status changes", async () => {
  const { app, state } = createTestApp("seller");

  const response = await request(app)
    .patch(`/api/orders/${ORDER_ID}/status`)
    .send({ status: "approved" });

  assert.equal(response.status, 200);
  assert.equal(state.update?.role, "seller");
  assert.equal(state.update?.status, "approved");
});

test("Admins cannot change order status", async () => {
  const { app, state } = createTestApp("admin");

  const response = await request(app)
    .patch(`/api/orders/${ORDER_ID}/status`)
    .send({ status: "completed" });

  assert.equal(response.status, 403);
  assert.equal(state.update, undefined);
});

test("Rejects invalid order status changes", async () => {
  const { app, state } = createTestApp("customer");

  const response = await request(app)
    .patch(`/api/orders/${ORDER_ID}/status`)
    .send({ status: "paid" });

  assert.equal(response.status, 400);
  assert.equal(state.update, undefined);
});