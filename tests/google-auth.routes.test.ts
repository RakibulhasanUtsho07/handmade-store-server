import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";

import {
  createGoogleLoginController,
} from "../src/controllers/auth.controller.js";
import { errorHandler } from "../src/middleware/error.middleware.js";
import { validateBody } from "../src/middleware/validateBody.middleware.js";
import { googleLoginSchema } from "../src/validators/auth.validators.js";
import type { LoginResult } from "../src/services/auth.service.js";
import { SESSION_COOKIE_NAME } from "../src/utils/authToken.js";

const loginResult: LoginResult = {
  user: {
    id: "507f1f77bcf86cd799439011",
    name: "Google Customer",
    email: "google@example.com",
    role: "customer",
  },
  sessionVersion: 2,
};

const createTestApp = (
  login: (idToken: string) => Promise<LoginResult>
) => {
  const app = express();
  app.use(express.json());

  app.post(
    "/google",
    validateBody(googleLoginSchema),
    createGoogleLoginController(login)
  );

  app.use(errorHandler);
  return app;
};

test("Google sign-in sets an HTTP-only session cookie and returns only public user data", async () => {
  let receivedToken = "";
  const app = createTestApp(async (idToken) => {
    receivedToken = idToken;
    return loginResult;
  });

  const response = await request(app)
    .post("/google")
    .send({ idToken: "valid.google.identity.token" });

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.deepEqual(response.body.data.user, loginResult.user);
  assert.equal(receivedToken, "valid.google.identity.token");
  assert.equal(response.headers["cache-control"], "no-store");

  const setCookie = response.headers["set-cookie"] as string[] | undefined;
  const sessionCookie = setCookie?.find((cookie) =>
    cookie.startsWith(`${SESSION_COOKIE_NAME}=`)
  );

  assert.ok(sessionCookie);
  assert.match(sessionCookie, /HttpOnly/i);
  assert.match(sessionCookie, /SameSite=Lax/i);
  assert.equal(response.body.data.token, undefined);
});

test("Google sign-in rejects access tokens and unknown payload properties", async () => {
  let loginCalled = false;
  const app = createTestApp(async () => {
    loginCalled = true;
    return loginResult;
  });

  const response = await request(app)
    .post("/google")
    .send({
      accessToken: "not-an-id-token",
      role: "admin",
    });

  assert.equal(response.status, 400);
  assert.equal(loginCalled, false);
});

test("Google sign-in rejects missing and oversized ID tokens", async () => {
  const app = createTestApp(async () => loginResult);

  const missing = await request(app)
    .post("/google")
    .send({});

  const oversized = await request(app)
    .post("/google")
    .send({ idToken: "x".repeat(8193) });

  assert.equal(missing.status, 400);
  assert.equal(oversized.status, 400);
});
