import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import { createShipmentControllers } from "../src/controllers/shipment.controller.js";
import { createShipmentRouter } from "../src/routes/shipment.routes.js";
import type {
  ShipmentResponse,
  ShipmentService,
  ShipmentsResult,
} from "../src/services/shipment.service.js";
import type { UserRole } from "../src/models/user.model.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const USER_ID = "507f1f77bcf86cd799439011";
const ORDER_ID = "507f1f77bcf86cd799439012";

const sampleShipment: ShipmentResponse = {
  id: "507f1f77bcf86cd799439013",
  orderId: ORDER_ID,
  customerId: USER_ID,
  sellerId: "507f1f77bcf86cd799439014",
  carrier: "Sundarban Courier",
  trackingNumber: "SD-123456",
  trackingUrl: "https://tracking.example.test/SD-123456",
  status: "processing",
  history: [{
    status: "processing",
    note: "Shipment information created.",
    actorId: "507f1f77bcf86cd799439014",
    at: new Date("2026-12-24T10:00:00.000Z"),
  }],
  createdBy: "507f1f77bcf86cd799439014",
};

const createTestApp = (role: UserRole | null) => {
  const calls: string[] = [];

  const service: ShipmentService = {
    createShipment: async (_sellerId, orderId, input) => {
      calls.push("create");
      return { ...sampleShipment, orderId, carrier: input.carrier };
    },
    updateShipmentStatus: async (_sellerId, orderId, input) => {
      calls.push("update");
      return { ...sampleShipment, orderId, status: input.status };
    },
    getShipment: async (_actorId, _role, orderId) => {
      calls.push("get");
      return { ...sampleShipment, orderId };
    },
    listShipments: async () => {
      calls.push("list");
      const result: ShipmentsResult = {
        shipments: [sampleShipment],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      };
      return result;
    },
  };

  const authenticate: RequestHandler = (req, _res, next) => {
    if (role) {
      req.authUser = {
        id: role === "seller" ? sampleShipment.sellerId : USER_ID,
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
    "/api/shipments",
    createShipmentRouter(
      createShipmentControllers(service),
      authenticate
    )
  );
  app.use(errorHandler);

  return { app, calls };
};

test("Seller can create a shipment for an order", async () => {
  const { app, calls } = createTestApp("seller");
  const response = await request(app)
    .post(`/api/shipments/orders/${ORDER_ID}`)
    .send({ carrier: "Sundarban Courier", trackingNumber: "SD-123456" });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.shipment.carrier, "Sundarban Courier");
  assert.deepEqual(calls, ["create"]);
});

test("Customers and admins cannot create or update shipments", async () => {
  for (const role of ["customer", "admin"] as const) {
    const { app, calls } = createTestApp(role);
    const create = await request(app)
      .post(`/api/shipments/orders/${ORDER_ID}`)
      .send({ carrier: "Courier", trackingNumber: "TR-123" });
    const update = await request(app)
      .patch(`/api/shipments/orders/${ORDER_ID}/status`)
      .send({ status: "shipped" });

    assert.equal(create.status, 403);
    assert.equal(update.status, 403);
    assert.deepEqual(calls, []);
  }
});

test("Unauthenticated users cannot access shipment endpoints", async () => {
  const { app, calls } = createTestApp(null);
  const response = await request(app).get("/api/shipments");

  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("Customer can view their shipment and list", async () => {
  const { app, calls } = createTestApp("customer");
  const detail = await request(app).get(`/api/shipments/orders/${ORDER_ID}`);
  const list = await request(app).get("/api/shipments");

  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.shipment.orderId, ORDER_ID);
  assert.equal(list.status, 200);
  assert.equal(list.body.data.shipments.length, 1);
  assert.deepEqual(calls, ["get", "list"]);
});

test("Seller can update shipment status with a validated event", async () => {
  const { app, calls } = createTestApp("seller");
  const response = await request(app)
    .patch(`/api/shipments/orders/${ORDER_ID}/status`)
    .send({ status: "shipped", note: "Handed to courier", location: "Dhaka" });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.shipment.status, "shipped");
  assert.deepEqual(calls, ["update"]);
});

test("Shipment routes reject malformed order IDs and invalid payloads before service calls", async () => {
  const { app, calls } = createTestApp("seller");
  const badId = await request(app)
    .get("/api/shipments/orders/not-an-id");
  const badBody = await request(app)
    .post(`/api/shipments/orders/${ORDER_ID}`)
    .send({ carrier: "Courier", trackingNumber: "TR-123", trackingUrl: "http://unsafe.test" });
  const badQuery = await request(app)
    .get("/api/shipments?limit=500");

  assert.equal(badId.status, 400);
  assert.equal(badBody.status, 400);
  assert.equal(badQuery.status, 400);
  assert.deepEqual(calls, []);
});
