import { test } from "node:test";
import assert from "node:assert/strict";

import {
  registerSchema,
  loginSchema,
} from "../src/validators/auth.validators.js";

test("Registration accepts valid customer details", () => {
  const result = registerSchema.safeParse({
    name: "Handmade Maker",
    email: "MAKER@example.com",
    password: "SecurePass123!",
  });

  assert.equal(result.success, true);

  if (result.success) {
    assert.equal(
      result.data.email,
      "maker@example.com"
    );
  }
});

test("Registration rejects client-selected roles", () => {
  const result = registerSchema.safeParse({
    name: "Admin User",
    email: "admin@example.com",
    password: "SecurePass123!",
    role: "admin",
  });

  assert.equal(result.success, false);
});

test("Registration rejects weak passwords", () => {
  const result = registerSchema.safeParse({
    name: "Test User",
    email: "test@example.com",
    password: "123",
  });

  assert.equal(result.success, false);
});

test("Registration rejects passwords exceeding bcrypt byte limit", () => {
  const result = registerSchema.safeParse({
    name: "Test User",
    email: "test@example.com",
    password: "é".repeat(37),
  });

  assert.equal(result.success, false);
});

test("Login normalizes email", () => {
  const result = loginSchema.safeParse({
    email: "TEST@example.com",
    password: "SecurePass123!",
  });

  assert.equal(result.success, true);

  if (result.success) {
    assert.equal(
      result.data.email,
      "test@example.com"
    );
  }
});