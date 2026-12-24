import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createProductSchema,
  updateProductSchema,
  productIdParamsSchema,
  productsQuerySchema,
} from "../src/validators/product.validators.js";

const PRODUCT_ID = "507f1f77bcf86cd799439011";

const validProduct = {
  name: "Handmade Basket",
  description: "A handmade woven basket.",
  category: "home-decor",
  price: 1200,
  stock: 5,
  imageUrl: "https://example.com/basket.jpg",
};

test("Accepts valid product creation details", () => {
  assert.equal(
    createProductSchema.safeParse(validProduct).success,
    true
  );
});

test("Normalizes product name and category", () => {
  const result = createProductSchema.parse({
    ...validProduct,
    name: "  Handmade Basket  ",
    category: "  HOME-DECOR  ",
  });

  assert.equal(result.name, "Handmade Basket");
  assert.equal(result.category, "home-decor");
});

test("Rejects zero or negative product prices", () => {
  assert.equal(
    createProductSchema.safeParse({
      ...validProduct,
      price: 0,
    }).success,
    false
  );

  assert.equal(
    createProductSchema.safeParse({
      ...validProduct,
      price: -10,
    }).success,
    false
  );
});

test("Rejects fractional stock values", () => {
  assert.equal(
    createProductSchema.safeParse({
      ...validProduct,
      stock: 2.5,
    }).success,
    false
  );
});

test("Allows zero stock", () => {
  assert.equal(
    createProductSchema.safeParse({
      ...validProduct,
      stock: 0,
    }).success,
    true
  );
});

test("Rejects non-HTTP image URLs", () => {
  assert.equal(
    createProductSchema.safeParse({
      ...validProduct,
      imageUrl: "javascript:alert(1)",
    }).success,
    false
  );
});

test("Allows product details updates but prevents direct stock changes", () => {
  assert.equal(updateProductSchema.safeParse({ price: 1500 }).success, true);
  assert.equal(updateProductSchema.safeParse({ stock: 0 }).success, false);
});

test("Rejects empty product updates", () => {
  assert.equal(
    updateProductSchema.safeParse({}).success,
    false
  );
});

test("Rejects unknown fields in product input", () => {
  assert.equal(
    createProductSchema.safeParse({
      ...validProduct,
      sellerId: PRODUCT_ID,
    }).success,
    false
  );
});

test("Accepts valid Mongo product IDs", () => {
  assert.equal(
    productIdParamsSchema.safeParse({
      productId: PRODUCT_ID,
    }).success,
    true
  );
});

test("Rejects malformed Mongo product IDs", () => {
  assert.equal(
    productIdParamsSchema.safeParse({
      productId: "invalid",
    }).success,
    false
  );
});

test("Applies public product listing defaults", () => {
  const result = productsQuerySchema.parse({});

  assert.equal(result.page, 1);
  assert.equal(result.limit, 12);
  assert.equal(result.sort, "newest");
});

test("Parses product listing filters", () => {
  const result = productsQuerySchema.parse({
    page: "2",
    limit: "24",
    search: " basket ",
    category: " HOME-DECOR ",
    minPrice: "100",
    maxPrice: "2000",
    sort: "price_asc",
  });

  assert.deepEqual(result, {
    page: 2,
    limit: 24,
    search: "basket",
    category: "home-decor",
    minPrice: 100,
    maxPrice: 2000,
    sort: "price_asc",
  });
});

test("Rejects minimum price greater than maximum price", () => {
  assert.equal(
    productsQuerySchema.safeParse({
      minPrice: "500",
      maxPrice: "100",
    }).success,
    false
  );
});

test("Rejects excessive product listing page size", () => {
  assert.equal(
    productsQuerySchema.safeParse({
      limit: "101",
    }).success,
    false
  );
});