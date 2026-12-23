import { test } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";

import {
  createSessionToken,
  verifySessionToken,
} from "../src/utils/authToken.js";

test("Creates and verifies a valid session token", () => {
  const userId = new Types.ObjectId().toString();

  const token = createSessionToken(userId);

  const result = verifySessionToken(token);

  assert.equal(result.userId, userId);
});

test("Rejects malformed JWT", () => {
  assert.throws(
    () => verifySessionToken("invalid-token"),
    {
      message:
        "Invalid or expired authentication session.",
    }
  );
});

test("Rejects tampered JWT", () => {
  const userId = new Types.ObjectId().toString();

  const token = createSessionToken(userId);

  const tamperedToken = `${token}tampered`;

  assert.throws(
    () => verifySessionToken(tamperedToken),
    {
      message:
        "Invalid or expired authentication session.",
    }
  );
});

test("Rejects empty user ID", () => {
  assert.throws(
    () => createSessionToken(""),
    {
      message: "User ID is required.",
    }
  );
});