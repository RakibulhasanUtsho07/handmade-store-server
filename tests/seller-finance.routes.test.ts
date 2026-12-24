import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import { createSellerFinanceControllers } from "../src/controllers/seller-finance.controller.js";
import { createAdminPayoutControllers } from "../src/controllers/admin-payout.controller.js";
import { createSellerFinanceRouter } from "../src/routes/seller-finance.routes.js";
import { createAdminPayoutRouter } from "../src/routes/admin-payout.routes.js";
import type { SellerFinanceService, SellerPayoutItem } from "../src/services/seller-finance.service.js";
import type { UserRole } from "../src/models/user.model.js";
import { errorHandler } from "../src/middleware/error.middleware.js";

const SELLER_ID = "507f1f77bcf86cd799439011";
const ADMIN_ID = "507f1f77bcf86cd799439012";
const PAYOUT_ID = "507f1f77bcf86cd799439013";

const payout: SellerPayoutItem = {
  id: PAYOUT_ID,
  sellerId: SELLER_ID,
  amount: 125.5,
  currency: "BDT",
  method: "bkash",
  accountName: "Artisan Owner",
  accountNumberMasked: "*******0000",
  bankName: null,
  note: null,
  status: "requested",
  history: [{
    action: "requested",
    actorId: SELLER_ID,
    note: "Seller submitted a payout request.",
    reference: null,
    at: new Date("2026-12-24T10:00:00.000Z"),
  }],
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  payoutReference: null,
  paidAt: null,
  createdAt: new Date("2026-12-24T10:00:00.000Z"),
  updatedAt: new Date("2026-12-24T10:00:00.000Z"),
};

const summary = {
  currency: "BDT" as const,
  availableBalance: 500,
  reservedBalance: 125.5,
  lifetimeEarnings: 625.5,
  refundedTotal: 0,
  paidOutTotal: 0,
};

const service: SellerFinanceService = {
  getEarnings: async () => summary,
  listLedger: async (_sellerId, query) => ({
    entries: [{
      id: "507f1f77bcf86cd799439014",
      orderId: "507f1f77bcf86cd799439015",
      payoutId: null,
      actorId: SELLER_ID,
      type: "order_earning",
      amount: 625.5,
      currency: "BDT",
      note: "Completed order.",
      createdAt: new Date("2026-12-24T10:00:00.000Z"),
    }],
    pagination: { page: query.page, limit: query.limit, total: 1, totalPages: 1 },
  }),
  listMyPayouts: async (_sellerId, query) => ({
    payouts: [payout],
    pagination: { page: query.page, limit: query.limit, total: 1, totalPages: 1 },
  }),
  createPayout: async () => ({ payout, idempotent: false }),
  listAdminPayouts: async (_adminId, query) => ({
    payouts: [payout],
    pagination: { page: query.page, limit: query.limit, total: 1, totalPages: 1 },
  }),
  getAdminPayout: async () => ({ ...payout, accountNumber: "01700000000" }),
  updateAdminPayout: async (_adminId, _payoutId, input) => ({
    ...payout,
    status: input.action === "approve" ? "approved" : input.action === "reject" ? "rejected" : "paid",
  }),
  reconcileCompletedEarnings: async () => ({
    scanned: 5,
    credited: 2,
    alreadyRecorded: 3,
    nextAfterOrderId: "507f1f77bcf86cd799439016",
    hasMore: true,
  }),
};

const authenticate = (role: UserRole | null): RequestHandler =>
  (req, _res, next) => {
    if (role) {
      req.authUser = {
        id: role === "admin" ? ADMIN_ID : SELLER_ID,
        name: "Test User",
        email: "test@example.test",
        role,
      };
    }
    next();
  };

const sellerApp = (role: UserRole | null) => {
  const app = express();
  app.use(express.json());
  app.use("/api/sellers", createSellerFinanceRouter(
    createSellerFinanceControllers(service),
    authenticate(role)
  ));
  app.use(errorHandler);
  return app;
};

const adminApp = (role: UserRole | null) => {
  const app = express();
  app.use(express.json());
  app.use("/api/admin/payouts", createAdminPayoutRouter(
    createAdminPayoutControllers(service),
    authenticate(role)
  ));
  app.use(errorHandler);
  return app;
};

test("seller earnings, ledger and payout routes return private no-store data", async () => {
  const app = sellerApp("seller");
  const earnings = await request(app).get("/api/sellers/me/earnings");
  const ledger = await request(app).get("/api/sellers/me/ledger?page=1");
  const payouts = await request(app).get("/api/sellers/me/payouts");

  assert.equal(earnings.status, 200);
  assert.equal(earnings.body.data.earnings.availableBalance, 500);
  assert.equal(ledger.status, 200);
  assert.equal(ledger.body.data.entries[0].type, "order_earning");
  assert.equal(payouts.status, 200);
  assert.equal(payouts.body.data.payouts[0].accountNumber, undefined);
  assert.equal(earnings.headers["cache-control"], "no-store");
});

test("seller payout requests validate and return HTTP 201", async () => {
  const app = sellerApp("seller");
  const response = await request(app)
    .post("/api/sellers/me/payouts")
    .send({
      amount: 125.5,
      requestKey: "4ad8fb3d-7711-4c77-96ee-7e6aaedcda9d",
      method: "bkash",
      accountName: "Artisan Owner",
      accountNumber: "01700000000",
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.payout.status, "requested");
});

test("finance authentication does not intercept public seller storefront paths", async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/sellers",
    createSellerFinanceRouter(
      createSellerFinanceControllers(service),
      authenticate(null)
    )
  );
  app.get("/api/sellers/:slug", (req, res) => {
    res.status(200).json({ success: true, slug: req.params.slug });
  });

  const response = await request(app).get("/api/sellers/artisan-corner");
  assert.equal(response.status, 200);
  assert.equal(response.body.slug, "artisan-corner");
});

test("customers, admins and anonymous users cannot access seller finance routes", async () => {
  for (const role of ["customer", "admin", null] as const) {
    const response = await request(sellerApp(role)).get("/api/sellers/me/earnings");
    assert.equal(response.status, role ? 403 : 401);
  }
});

test("seller finance routes reject invalid pagination and unsafe payout details", async () => {
  const app = sellerApp("seller");
  const badQuery = await request(app).get("/api/sellers/me/ledger?limit=500");
  const badPayout = await request(app).post("/api/sellers/me/payouts").send({
    amount: 10,
    requestKey: "4ad8fb3d-7711-4c77-96ee-7e6aaedcda9d",
    method: "bkash",
    accountName: "Owner",
    accountNumber: "0170ABC0000",
  });
  assert.equal(badQuery.status, 400);
  assert.equal(badPayout.status, 400);
});

test("admin can list and inspect payout requests with account details", async () => {
  const app = adminApp("admin");
  const list = await request(app).get("/api/admin/payouts?status=requested");
  const detail = await request(app).get(`/api/admin/payouts/${PAYOUT_ID}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.data.payouts[0].accountNumber, undefined);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.payout.accountNumber, "01700000000");
});

test("admin payout actions require proper authentication and payment reference", async () => {
  const app = adminApp("admin");
  const missingReference = await request(app)
    .patch(`/api/admin/payouts/${PAYOUT_ID}`)
    .send({ action: "mark_paid", note: "Transfer completed." });
  const approved = await request(app)
    .patch(`/api/admin/payouts/${PAYOUT_ID}`)
    .send({ action: "approve", note: "Seller details verified." });

  assert.equal(missingReference.status, 400);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.payout.status, "approved");
});

test("only admins can reconcile completed seller earnings", async () => {
  const adminResponse = await request(adminApp("admin"))
    .post("/api/admin/payouts/reconcile")
    .send({ limit: 100 });
  const sellerResponse = await request(adminApp("seller"))
    .post("/api/admin/payouts/reconcile")
    .send({ limit: 100 });

  assert.equal(adminResponse.status, 200);
  assert.equal(adminResponse.body.data.credited, 2);
  assert.equal(sellerResponse.status, 403);
});
