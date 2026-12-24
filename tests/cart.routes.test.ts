import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createCartControllers,
} from "../src/controllers/cart.controller.js";
import {
  createCartRouter,
} from "../src/routes/cart.routes.js";
import type {
  CartResponse,
  CartService,
} from "../src/services/cart.service.js";
import type { OrderResponse } from "../src/services/order.service.js";
import type { UserRole } from "../src/models/user.model.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439012";
const ORDER_ID = "507f1f77bcf86cd799439013";

const sampleCart: CartResponse = {
  items: [],
  itemCount: 0,
  subtotal: 0,
  currency: "BDT",
  revision: 1,
};

const sampleOrder = {
  id: ORDER_ID,
} as OrderResponse;

const createTestApp = (role: UserRole | null) => {
  const calls: string[] = [];

  const service: CartService = {
    getCart: async () => {
      calls.push("get");
      return sampleCart;
    },
    addItem: async () => {
      calls.push("add");
      return sampleCart;
    },
    updateItem: async () => {
      calls.push("update");
      return sampleCart;
    },
    removeItem: async () => {
      calls.push("remove");
      return sampleCart;
    },
    clearCart: async () => {
      calls.push("clear");
      return sampleCart;
    },
    checkout: async () => {
      calls.push("checkout");
      return sampleOrder;
    },
  };

  const authenticate: RequestHandler = (req, _res, next) => {
    if (role) {
      req.authUser = {
        id: CUSTOMER_ID,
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
    "/api/cart",
    createCartRouter(createCartControllers(service), authenticate)
  );
  app.use(errorHandler);

  return { app, calls };
};

test("Customers can view their cart", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app).get("/api/cart");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.cart.currency, "BDT");
  assert.deepEqual(calls, ["get"]);
});

test("Unauthenticated users cannot access the cart", async () => {
  const { app, calls } = createTestApp(null);

  const response = await request(app).get("/api/cart");

  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("Sellers and admins cannot access customer carts", async () => {
  for (const role of ["seller", "admin"] as const) {
    const { app, calls } = createTestApp(role);
    const response = await request(app).get("/api/cart");

    assert.equal(response.status, 403);
    assert.deepEqual(calls, []);
  }
});

test("Customers can add products to their cart", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app)
    .post("/api/cart/items")
    .send({ productId: PRODUCT_ID, quantity: 2 });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["add"]);
});

test("Cart rejects client-supplied price fields", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app)
    .post("/api/cart/items")
    .send({ productId: PRODUCT_ID, quantity: 2, price: 1 });

  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test("Customers can update a cart quantity", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app)
    .patch("/api/cart/items/" + PRODUCT_ID)
    .send({ quantity: 3 });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["update"]);
});

test("Customers can remove a cart item", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app).delete(
    "/api/cart/items/" + PRODUCT_ID
  );

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["remove"]);
});

test("Customers can clear their cart", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app).delete("/api/cart");

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["clear"]);
});

test("Customers can checkout their cart", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app)
    .post("/api/cart/checkout")
    .send({
      address: "House 10, Road 5, Dhaka",
      phone: "+8801712345678",
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.order.id, ORDER_ID);
  assert.deepEqual(calls, ["checkout"]);
});

test("Cart checkout rejects invalid delivery details", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app)
    .post("/api/cart/checkout")
    .send({ address: "Dhaka", phone: "invalid" });

  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test("Malformed product IDs are rejected before service calls", async () => {
  const { app, calls } = createTestApp("customer");

  const response = await request(app).delete("/api/cart/items/not-an-id");

  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});
