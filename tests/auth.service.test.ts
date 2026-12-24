import { test } from "node:test";
import assert from "node:assert/strict";

import { AppError } from "../src/utils/appError.js";
import {
  createInvalidateUserSessions,
} from "../src/services/auth.service.js";

const USER_ID = "507f1f77bcf86cd799439011";

test("Invalidates all sessions by incrementing the requested user's version", async () => {
  let receivedUserId = "";

  const invalidateUserSessions = createInvalidateUserSessions(
    async (userId) => {
      receivedUserId = userId;
      return { matchedCount: 1 };
    }
  );

  await invalidateUserSessions(USER_ID);

  assert.equal(receivedUserId, USER_ID);
});

test("Rejects session invalidation when the user no longer exists", async () => {
  const invalidateUserSessions = createInvalidateUserSessions(
    async () => ({ matchedCount: 0 })
  );

  await assert.rejects(
    invalidateUserSessions(USER_ID),
    (error: unknown) =>
      error instanceof AppError && error.statusCode === 401
  );
});

test("Rejects an empty user ID before attempting database update", async () => {
  let updateCalled = false;

  const invalidateUserSessions = createInvalidateUserSessions(
    async () => {
      updateCalled = true;
      return { matchedCount: 1 };
    }
  );

  await assert.rejects(
    invalidateUserSessions(""),
    /User ID is required\./
  );

  assert.equal(updateCalled, false);
});
