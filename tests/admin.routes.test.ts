import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

import {
  createAdminControllers,
} from "../src/controllers/admin.controller.js";

import {
  createAdminRouter,
} from "../src/routes/admin.routes.js";

import {
  createAdminService,
  type AdminUser,
  type AdminUserRepository,
} from "../src/services/admin.service.js";

import type {
  UserRole,
} from "../src/models/user.model.js";

import {
  errorHandler,
} from "../src/middleware/error.middleware.js";

const ADMIN_ID = "507f1f77bcf86cd799439011";
const TARGET_ID = "507f1f77bcf86cd799439012";

const targetUser: AdminUser = {
  id: TARGET_ID,
  name: "Maker User",
  email: "maker@example.com",
  role: "customer",
  isBlocked: false,
};

const createTestApp = (
  role: UserRole = "admin"
) => {
  const state: {
    listedQuery?: unknown;
    updatedRole?: {
      userId: string;
      role: string;
    };
    updatedBlock?: {
      userId: string;
      isBlocked: boolean;
    };
  } = {};

  const repository: AdminUserRepository = {
    listUsers: async (query) => {
      state.listedQuery = query;

      return {
        users: [targetUser],
        total: 1,
      };
    },

    updateUserRole: async (userId, nextRole) => {
      state.updatedRole = {
        userId,
        role: nextRole,
      };

      return {
        ...targetUser,
        role: nextRole,
      };
    },

    updateUserBlockStatus: async (userId, isBlocked) => {
      state.updatedBlock = {
        userId,
        isBlocked,
      };

      return {
        ...targetUser,
        isBlocked,
      };
    },
  };

  const authenticate: RequestHandler = (
    req,
    _res,
    next
  ) => {
    req.authUser = {
      id: ADMIN_ID,
      name: "Store Admin",
      email: "admin@example.com",
      role,
    };

    next();
  };

  const service = createAdminService(repository);
  const controllers = createAdminControllers(service);

  const app = express();

  app.use(express.json());

  app.use(
    "/api/admin",
    createAdminRouter(controllers, authenticate)
  );

  app.use(errorHandler);

  return { app, state };
};

test("Admin can list users with validated pagination and filters", async () => {
  const { app, state } = createTestApp();

  const response = await request(app)
    .get(
      "/api/admin/users?page=2&limit=30&role=seller&isBlocked=false&search=maker"
    );

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);

  assert.equal(
    response.body.data.pagination.page,
    2
  );

  assert.equal(
    response.body.data.pagination.totalPages,
    1
  );

  assert.deepEqual(state.listedQuery, {
    page: 2,
    limit: 30,
    role: "seller",
    isBlocked: false,
    search: "maker",
  });
});

test("Admin can promote another user to seller", async () => {
  const { app, state } = createTestApp();

  const response = await request(app)
    .patch(`/api/admin/users/${TARGET_ID}/role`)
    .send({ role: "seller" });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.role, "seller");

  assert.deepEqual(state.updatedRole, {
    userId: TARGET_ID,
    role: "seller",
  });
});

test("Admin API rejects attempts to assign the admin role", async () => {
  const { app } = createTestApp();

  const response = await request(app)
    .patch(`/api/admin/users/${TARGET_ID}/role`)
    .send({ role: "admin" });

  assert.equal(response.status, 400);
});

test("Admin can block another user's account", async () => {
  const { app, state } = createTestApp();

  const response = await request(app)
    .patch(`/api/admin/users/${TARGET_ID}/block`)
    .send({ isBlocked: true });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.isBlocked, true);

  assert.deepEqual(state.updatedBlock, {
    userId: TARGET_ID,
    isBlocked: true,
  });
});

test("Admin API rejects malformed user IDs", async () => {
  const { app } = createTestApp();

  const response = await request(app)
    .patch("/api/admin/users/not-an-id/role")
    .send({ role: "seller" });

  assert.equal(response.status, 400);
});

test("Non-admin users cannot access the admin API", async () => {
  const { app } = createTestApp("seller");

  const response = await request(app)
    .get("/api/admin/users");

  assert.equal(response.status, 403);
});