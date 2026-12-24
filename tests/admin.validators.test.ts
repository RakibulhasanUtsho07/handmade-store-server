import { test } from "node:test";
import assert from "node:assert/strict";

import {
  adminUserIdParamsSchema,
  adminUsersQuerySchema,
  updateUserBlockStatusSchema,
  updateUserRoleSchema,
} from "../src/validators/admin.validators.js";

const VALID_USER_ID = "507f1f77bcf86cd799439011";

test("Admin user list query applies safe pagination defaults", () => {
  const result = adminUsersQuerySchema.parse({});

  assert.equal(result.page, 1);
  assert.equal(result.limit, 20);
});

test("Admin user list query parses filters and search", () => {
  const result = adminUsersQuerySchema.parse({
    page: "2",
    limit: "50",
    role: "seller",
    isBlocked: "false",
    search: " maker ",
  });

  assert.deepEqual(result, {
    page: 2,
    limit: 50,
    role: "seller",
    isBlocked: false,
    search: "maker",
  });
});

test("Admin user list query rejects excessive page size", () => {
  assert.equal(
    adminUsersQuerySchema.safeParse({
      limit: "101",
    }).success,
    false
  );
});

test("Admin user list query rejects unknown query fields", () => {
  assert.equal(
    adminUsersQuerySchema.safeParse({
      includePassword: "true",
    }).success,
    false
  );
});

test("Admin user ID validation accepts a Mongo ObjectId", () => {
  assert.equal(
    adminUserIdParamsSchema.safeParse({
      userId: VALID_USER_ID,
    }).success,
    true
  );
});

test("Admin user ID validation rejects malformed IDs", () => {
  assert.equal(
    adminUserIdParamsSchema.safeParse({
      userId: "not-an-id",
    }).success,
    false
  );
});

test("Role update accepts customer or seller only", () => {
  assert.equal(
    updateUserRoleSchema.safeParse({
      role: "seller",
    }).success,
    true
  );

  assert.equal(
    updateUserRoleSchema.safeParse({
      role: "customer",
    }).success,
    true
  );

  assert.equal(
    updateUserRoleSchema.safeParse({
      role: "admin",
    }).success,
    false
  );
});

test("Role update rejects extra properties", () => {
  assert.equal(
    updateUserRoleSchema.safeParse({
      role: "seller",
      isBlocked: false,
    }).success,
    false
  );
});

test("Block status requires a boolean", () => {
  assert.equal(
    updateUserBlockStatusSchema.safeParse({
      isBlocked: true,
    }).success,
    true
  );

  assert.equal(
    updateUserBlockStatusSchema.safeParse({
      isBlocked: "true",
    }).success,
    false
  );
});