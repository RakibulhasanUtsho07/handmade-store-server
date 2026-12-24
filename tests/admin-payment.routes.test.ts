import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import type { RequestHandler } from "express";

import request from "supertest";

import {
  createAdminPaymentControllers,
} from "../src/controllers/admin-payment.controller.js";

import {
  createAdminPaymentRouter,
} from "../src/routes/admin-payment.routes.js";

import type {
  AdminPaymentService,
  AdminPaymentRecord,
} from "../src/services/admin-payment.service.js";

import type {
  UserRole,
} from "../src/models/user.model.js";

import {
  errorHandler,
} from "../src/middleware/error.middleware.js";

const ADMIN_ID = "507f1f77bcf86cd799439011";
const ORDER_ID = "507f1f77bcf86cd799439012";

const dummyPayment =
  {} as AdminPaymentRecord;

const createTestApp = (
  role: UserRole = "admin"
) => {
  let reviewCalled = false;
  let refundCalled = false;

  const service: AdminPaymentService = {
    listPayments: async () => ({
      payments: [],
      pagination: {
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      },
    }),

    listRefunds: async () => ({
      refunds: [],
      pagination: {
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      },
    }),

    getPayment: async () => dummyPayment,

    reviewPayment: async () => {
      reviewCalled = true;
      return dummyPayment;
    },

    updateRefundStatus: async () => {
      refundCalled = true;
      return dummyPayment;
    },
  };

  const authenticate: RequestHandler = (
    req,
    _res,
    next
  ) => {
    req.authUser = {
      id: ADMIN_ID,
      name: "Payment Admin",
      email: "admin@example.test",
      role,
    };

    next();
  };

  const controllers =
    createAdminPaymentControllers(service);

  const app = express();

  app.use(express.json());

  app.use(
    "/api/admin",
    createAdminPaymentRouter(
      controllers,
      authenticate
    )
  );

  app.use(errorHandler);

  return {
    app,
    getReviewCalled: () => reviewCalled,
    getRefundCalled: () => refundCalled,
  };
};

test(
  "Admin can list payments",
  async () => {
    const { app } = createTestApp();

    const response = await request(app)
      .get("/api/admin/payments?page=1&limit=20");

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
  }
);

test(
  "Non-admin users cannot access payment management",
  async () => {
    const { app } = createTestApp("seller");

    const response = await request(app)
      .get("/api/admin/payments");

    assert.equal(response.status, 403);
  }
);

test(
  "Admin payment review rejects invalid order IDs",
  async () => {
    const { app } = createTestApp();

    const response = await request(app)
      .post("/api/admin/payments/invalid-id/review")
      .send({
        decision: "approve",
        note: "Payment checked.",
      });

    assert.equal(response.status, 400);
  }
);

test(
  "Admin payment review rejects invalid decisions",
  async () => {
    const { app, getReviewCalled } =
      createTestApp();

    const response = await request(app)
      .post(`/api/admin/payments/${ORDER_ID}/review`)
      .send({
        decision: "refund",
        note: "Invalid decision.",
      });

    assert.equal(response.status, 400);
    assert.equal(getReviewCalled(), false);
  }
);

test(
  "Admin refund completion requires a gateway reference",
  async () => {
    const { app, getRefundCalled } =
      createTestApp();

    const response = await request(app)
      .patch(`/api/admin/payments/${ORDER_ID}/refund`)
      .send({
        status: "refunded",
        note: "Refund completed.",
      });

    assert.equal(response.status, 400);
    assert.equal(getRefundCalled(), false);
  }
);