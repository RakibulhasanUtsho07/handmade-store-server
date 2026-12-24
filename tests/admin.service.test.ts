import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createAdminService,
  type AdminUser,
  type AdminUserRepository,
} from "../src/services/admin.service.js";

import { AppError } from "../src/utils/appError.js";

import type {
  AdminUsersQuery,
} from "../src/validators/admin.validators.js";

const ADMIN_ID = "507f1f77bcf86cd799439011";
const TARGET_ID = "507f1f77bcf86cd799439012";

const targetUser: AdminUser = {
  id: TARGET_ID,
  name: "Maker User",
  email: "maker@example.com",
  role: "seller",
  isBlocked: false,
};

const createRepository = (
  overrides: Partial<AdminUserRepository> = {}
): AdminUserRepository => ({
  listUsers: async () => ({
    users: [targetUser],
    total: 1,
  }),

  updateUserRole: async () => targetUser,

  updateUserBlockStatus: async () => ({
    ...targetUser,
    isBlocked: true,
  }),

  ...overrides,
});

test("Admin user listing returns pagination metadata", async () => {
  let receivedQuery: AdminUsersQuery | undefined;

  const service = createAdminService(
    createRepository({
      listUsers: async (query) => {
        receivedQuery = query;

        return {
          users: [targetUser],
          total: 41,
        };
      },
    })
  );

  const result = await service.listUsers({
    page: 2,
    limit: 20,
  });

  assert.deepEqual(receivedQuery, {
    page: 2,
    limit: 20,
  });

  assert.equal(result.pagination.total, 41);
  assert.equal(result.pagination.totalPages, 3);
  assert.equal(result.pagination.page, 2);
  assert.equal(result.users[0]?.email, targetUser.email);
});

test("Admin can promote another customer to seller", async () => {
  let received: {
    userId: string;
    role: string;
  } | undefined;

  const service = createAdminService(
    createRepository({
      updateUserRole: async (userId, role) => {
        received = { userId, role };

        return {
          ...targetUser,
          role,
        };
      },
    })
  );

  const result = await service.updateUserRole(
    ADMIN_ID,
    TARGET_ID,
    { role: "seller" }
  );

  assert.deepEqual(received, {
    userId: TARGET_ID,
    role: "seller",
  });

  assert.equal(result.role, "seller");
});

test("Admin cannot change their own role", async () => {
  let updateCalled = false;

  const service = createAdminService(
    createRepository({
      updateUserRole: async () => {
        updateCalled = true;
        return targetUser;
      },
    })
  );

  await assert.rejects(
    service.updateUserRole(
      ADMIN_ID,
      ADMIN_ID,
      { role: "customer" }
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 403
  );

  assert.equal(updateCalled, false);
});

test("Self-role protection is case-insensitive for Mongo ObjectIds", async () => {
  let updateCalled = false;

  const service = createAdminService(
    createRepository({
      updateUserRole: async () => {
        updateCalled = true;
        return targetUser;
      },
    })
  );

  await assert.rejects(
    service.updateUserRole(
      ADMIN_ID,
      ADMIN_ID.toUpperCase(),
      { role: "seller" }
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 403
  );

  assert.equal(updateCalled, false);
});

test("Admin cannot block their own account", async () => {
  let updateCalled = false;

  const service = createAdminService(
    createRepository({
      updateUserBlockStatus: async () => {
        updateCalled = true;
        return targetUser;
      },
    })
  );

  await assert.rejects(
    service.updateUserBlockStatus(
      ADMIN_ID,
      ADMIN_ID,
      { isBlocked: true }
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 403
  );

  assert.equal(updateCalled, false);
});

test("Admin can unblock their own account", async () => {
  const service = createAdminService(
    createRepository({
      updateUserBlockStatus: async (_userId, isBlocked) => ({
        ...targetUser,
        isBlocked,
      }),
    })
  );

  const result = await service.updateUserBlockStatus(
    ADMIN_ID,
    ADMIN_ID,
    { isBlocked: false }
  );

  assert.equal(result.isBlocked, false);
});

test("Block status update is passed to the repository", async () => {
  let received: {
    userId: string;
    isBlocked: boolean;
  } | undefined;

  const service = createAdminService(
    createRepository({
      updateUserBlockStatus: async (userId, isBlocked) => {
        received = { userId, isBlocked };

        return {
          ...targetUser,
          isBlocked,
        };
      },
    })
  );

  const result = await service.updateUserBlockStatus(
    ADMIN_ID,
    TARGET_ID,
    { isBlocked: true }
  );

  assert.deepEqual(received, {
    userId: TARGET_ID,
    isBlocked: true,
  });

  assert.equal(result.isBlocked, true);
});

test("Role update returns 404 when target user does not exist", async () => {
  const service = createAdminService(
    createRepository({
      updateUserRole: async () => null,
    })
  );

  await assert.rejects(
    service.updateUserRole(
      ADMIN_ID,
      TARGET_ID,
      { role: "seller" }
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 404
  );
});

test("Block update returns 404 when target user does not exist", async () => {
  const service = createAdminService(
    createRepository({
      updateUserBlockStatus: async () => null,
    })
  );

  await assert.rejects(
    service.updateUserBlockStatus(
      ADMIN_ID,
      TARGET_ID,
      { isBlocked: true }
    ),
    (error: unknown) =>
      error instanceof AppError &&
      error.statusCode === 404
  );
});