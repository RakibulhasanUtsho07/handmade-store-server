import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import request from "supertest";

import { errorHandler } from "../src/middleware/error.middleware.js";
import { verifyRole } from "../src/middleware/verifyRole.middleware.js";
import type { UserRole } from "../src/models/user.model.js";

const createTestApp = (role: UserRole | null) => {
  const app = express();

  app.use((req, _res, next) => {
    if (role) {
      req.authUser = {
        id: "507f1f77bcf86cd799439011",
        name: "Test User",
        email: "user@example.com",
        role,
      };
    }

    next();
  });

  app.get("/admin", verifyRole("admin"), (_req, res) => {
    res.status(200).json({ success: true });
  });

  app.get("/seller", verifyRole("seller", "admin"), (_req, res) => {
    res.status(200).json({ success: true });
  });

  app.use(errorHandler);
  return app;
};

test("Allows an admin through an admin-only route", async () => {
  const response = await request(createTestApp("admin")).get("/admin");

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
});

test("Rejects a seller from an admin-only route", async () => {
  const response = await request(createTestApp("seller")).get("/admin");

  assert.equal(response.status, 403);
});

test("Allows a seller through a seller route", async () => {
  const response = await request(createTestApp("seller")).get("/seller");

  assert.equal(response.status, 200);
});

test("Allows an admin through a seller route", async () => {
  const response = await request(createTestApp("admin")).get("/seller");

  assert.equal(response.status, 200);
});

test("Rejects a role check when no authenticated user is attached", async () => {
  const response = await request(createTestApp(null)).get("/admin");

  assert.equal(response.status, 401);
});

test("Rejects role middleware configured without allowed roles", () => {
  assert.throws(
    () => verifyRole(),
    /At least one allowed role is required\./
  );
});
