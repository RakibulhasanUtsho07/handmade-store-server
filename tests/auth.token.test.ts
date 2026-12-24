import { test } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";

import {
  createSessionToken,
  verifySessionToken,
  getSessionCookieOptions,
} from "../src/utils/authToken.js";

test("Creates and verifies a valid session token", () => {
  const userId = new Types.ObjectId().toString();

  const token = createSessionToken(userId);

  const result = verifySessionToken(token);

  assert.equal(result.userId, userId);
  assert.equal(result.sessionVersion, 0);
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

test("Session cookie uses secure defaults", () => {
  const options = getSessionCookieOptions();

  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, "lax");
  assert.equal(options.path, "/");

  assert.equal(
    options.maxAge,
    7 * 24 * 60 * 60 * 1000
  );

  assert.equal(typeof options.secure, "boolean");
});

test("Rejects empty user ID", () => {
  assert.throws(
    () => createSessionToken(""),
    {
      message: "User ID is required.",
    }
  );
});

test("JWT contains the correct session version", () => {
  const userId = new Types.ObjectId().toString();

  const token = createSessionToken(userId, 5);

  const result = verifySessionToken(token);

  assert.equal(result.userId, userId);
  assert.equal(result.sessionVersion, 5);
});

test("Rejects negative session versions", () => {
  assert.throws(
    () => createSessionToken(
      new Types.ObjectId().toString(),
      -1
    ),
    {
      message: "Invalid session version.",
    }
  );
});