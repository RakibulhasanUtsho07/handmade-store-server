import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

import {
  createVerifyTokenMiddleware,
} from "../src/middleware/verifyToken.middleware.js";

import {
  createSessionToken,
  SESSION_COOKIE_NAME,
} from "../src/utils/authToken.js";

import { errorHandler } from "../src/middleware/error.middleware.js";

const USER_ID = "507f1f77bcf86cd799439011";

interface TestUser {
  _id: {
    toString(): string;
  };
  name: string;
  email: string;
  role: "customer" | "seller" | "admin";
  isBlocked: boolean;
  sessionVersion?: number;
}

const makeUser = (
  overrides: Partial<TestUser> = {}
): TestUser => ({
  _id: {
    toString: () => USER_ID,
  },
  name: "Test Maker",
  email: "maker@example.com",
  role: "customer",
  isBlocked: false,
  sessionVersion: 0,
  ...overrides,
});

const createTestApp = (
  findUser: (userId: string) => Promise<TestUser | null>
) => {
  const testApp = express();

  testApp.use(cookieParser());

  testApp.get(
    "/protected",
    createVerifyTokenMiddleware(findUser),
    (req, res) => {
      res.status(200).json({
        success: true,
        data: {
          user: req.authUser,
        },
      });
    }
  );

  testApp.use(errorHandler);

  return testApp;
};

test("Rejects request without session cookie", async () => {
  const app = createTestApp(async () => makeUser());

  const response = await request(app).get("/protected");

  assert.equal(response.status, 401);
});

test("Rejects malformed session token", async () => {
  let lookupCalled = false;

  const app = createTestApp(async () => {
    lookupCalled = true;
    return makeUser();
  });

  const response = await request(app)
    .get("/protected")
    .set(
      "Cookie",
      `${SESSION_COOKIE_NAME}=invalid-token`
    );

  assert.equal(response.status, 401);
  assert.equal(lookupCalled, false);
});

test("Rejects session when user no longer exists", async () => {
  const app = createTestApp(async () => null);

  const token = createSessionToken(USER_ID, 0);

  const response = await request(app)
    .get("/protected")
    .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

  assert.equal(response.status, 401);
});

test("Rejects blocked users", async () => {
  const app = createTestApp(async () =>
    makeUser({
      isBlocked: true,
      sessionVersion: 0,
    })
  );

  const token = createSessionToken(USER_ID, 0);

  const response = await request(app)
    .get("/protected")
    .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

  assert.equal(response.status, 403);
});

test("Rejects outdated session versions", async () => {
  const app = createTestApp(async () =>
    makeUser({
      sessionVersion: 5,
    })
  );

  const token = createSessionToken(USER_ID, 4);

  const response = await request(app)
    .get("/protected")
    .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

  assert.equal(response.status, 401);
});

test("Rejects invalid database session versions", async () => {
  const app = createTestApp(async () =>
    makeUser({
      sessionVersion: -1,
    })
  );

  const token = createSessionToken(USER_ID, 0);

  const response = await request(app)
    .get("/protected")
    .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

  assert.equal(response.status, 401);
});

test("Uses the latest user role from database", async () => {
  const app = createTestApp(async () =>
    makeUser({
      role: "seller",
      sessionVersion: 2,
    })
  );

  const token = createSessionToken(USER_ID, 2);

  const response = await request(app)
    .get("/protected")
    .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.role, "seller");
});

test("Supports existing users without sessionVersion field", async () => {
  const app = createTestApp(async () =>
    makeUser({
      sessionVersion: undefined,
    })
  );

  const token = createSessionToken(USER_ID, 0);

  const response = await request(app)
    .get("/protected")
    .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

  assert.equal(response.status, 200);
});