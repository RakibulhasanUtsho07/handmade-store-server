import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

import app from "../src/app.js";

test("Registration rejects admin role escalation", async () => {
  const response = await request(app)
    .post("/api/auth/register")
    .send({
      name: "Test Admin",
      email: "test-admin@example.com",
      password: "SecurePass123!",
      role: "admin",
    });

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
});

test("Registration rejects invalid email", async () => {
  const response = await request(app)
    .post("/api/auth/register")
    .send({
      name: "Test Maker",
      email: "invalid-email",
      password: "SecurePass123!",
    });

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
});
test("Login rejects invalid email", async () => {
  const response = await request(app)
    .post("/api/auth/login")
    .send({
      email: "invalid-email",
      password: "SecurePass123!",
    });

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
});

test("Login rejects client-selected role", async () => {
  const response = await request(app)
    .post("/api/auth/login")
    .send({
      email: "maker@example.com",
      password: "SecurePass123!",
      role: "admin",
    });

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
});

test("GET /api/auth/me rejects unauthenticated requests", async () => {
  const response = await request(app)
    .get("/api/auth/me");

  assert.equal(response.status, 401);
});

test("GET /api/auth/me rejects malformed session cookies", async () => {
  const response = await request(app)
    .get("/api/auth/me")
    .set(
      "Cookie",
      "handmade_store_session=invalid-token"
    );

  assert.equal(response.status, 401);
});
test("POST /api/auth/logout rejects unauthenticated requests", async () => {
  const response = await request(app)
    .post("/api/auth/logout");

  assert.equal(response.status, 401);
});

test("POST /api/auth/logout rejects malformed session cookies", async () => {
  const response = await request(app)
    .post("/api/auth/logout")
    .set("Cookie", "handmade_store_session=invalid-token");

  assert.equal(response.status, 401);
});
