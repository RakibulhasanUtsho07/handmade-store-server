import { test } from "node:test";
import assert from "node:assert/strict";
import { adminInventoryQuerySchema } from "../src/validators/admin-inventory.validators.js";

test("Admin inventory query applies safe defaults", () => {
  assert.deepEqual(adminInventoryQuerySchema.parse({}), {
    page: 1,
    limit: 20,
    stock: "all",
  });
});

test("Admin inventory query parses pagination, search and stock filters", () => {
  assert.deepEqual(
    adminInventoryQuerySchema.parse({
      page: "2",
      limit: "40",
      search: " woven basket ",
      stock: "low_stock",
      category: " Home Decor ",
    }),
    {
      page: 2,
      limit: 40,
      search: "woven basket",
      stock: "low_stock",
      category: "Home Decor",
    },
  );
});

test("Admin inventory query rejects unsafe pagination and unsupported filters", () => {
  assert.equal(adminInventoryQuerySchema.safeParse({ limit: "101" }).success, false);
  assert.equal(adminInventoryQuerySchema.safeParse({ stock: "negative" }).success, false);
  assert.equal(adminInventoryQuerySchema.safeParse({ includePrivateData: "true" }).success, false);
});
