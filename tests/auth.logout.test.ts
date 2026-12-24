import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import request from "supertest";

import {
  createLogoutController,
} from "../src/controllers/auth.controller.js";
import type { PublicUser } from "../src/services/auth.service.js";
import { errorHandler } from "../src/middleware/error.middleware.js";
import { AppError } from "../src/utils/appError.js";
import { SESSION_COOKIE_NAME } from "../src/utils/authToken.js";

const testUser: PublicUser = {
  id: "507f1f77bcf86cd799439011",
  name: "Test Maker",
  email: "maker@example.com",
  role: "customer",
};

const createTestApp = (
  options: {
    attachUser?: boolean;
    invalidateSessions?: (userId: string) => Promise<void>;
  } = {}
) => {
  const app = express();

  if (options.attachUser !== false) {
    app.use((req, _res, next) => {
      req.authUser = testUser;
      next();
    });
  }

  app.post(
    "/logout",
    createLogoutController(
      options.invalidateSessions ?? (async () => undefined)
    )
  );

  app.use(errorHandler);
  return app;
};

test("Logout invalidates account sessions and expires the browser cookie", async () => {
  let invalidatedUserId = "";
  const app = createTestApp({
    invalidateSessions: async (userId) => {
      invalidatedUserId = userId;
    },
  });

  const response = await request(app).post("/logout");

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(invalidatedUserId, testUser.id);
  assert.equal(response.headers["cache-control"], "no-store");

const setCookieHeader = response.headers["set-cookie"] as
  | string
  | string[]
  | undefined;

const cookies: string[] = Array.isArray(setCookieHeader)
  ? setCookieHeader
  : typeof setCookieHeader === "string"
    ? [setCookieHeader]
    : [];

const sessionCookie = cookies.find((cookie: string) =>
  cookie.startsWith(`${SESSION_COOKIE_NAME}=`)
);

  assert.ok(sessionCookie);
  assert.match(sessionCookie, /Expires=Thu, 01 Jan 1970/i);
  assert.match(sessionCookie, /HttpOnly/i);
  assert.match(sessionCookie, /SameSite=Lax/i);
  assert.doesNotMatch(sessionCookie, /Max-Age=604800/i);
});

test("Logout rejects a request without an authenticated user", async () => {
  let invalidationCalled = false;
  const app = createTestApp({
    attachUser: false,
    invalidateSessions: async () => {
      invalidationCalled = true;
    },
  });

  const response = await request(app).post("/logout");

  assert.equal(response.status, 401);
  assert.equal(invalidationCalled, false);
  assert.equal(response.headers["set-cookie"], undefined);
});

test("Logout does not clear the cookie when session invalidation fails", async () => {
  const app = createTestApp({
    invalidateSessions: async () => {
      throw new AppError(503, "Session invalidation unavailable.");
    },
  });

  const response = await request(app).post("/logout");

  assert.equal(response.status, 503);
  assert.equal(response.headers["set-cookie"], undefined);
});
