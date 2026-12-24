import { test } from "node:test";
import assert from "node:assert/strict";

import {
  addCartItemSchema,
  cartCheckoutSchema,
  cartProductParamsSchema,
  updateCartItemSchema,
} from "../src/validators/cart.validators.js";

const PRODUCT_ID = "507f1f77bcf86cd799439011";

test("Cart add validator normalizes product IDs and accepts bounded quantity", () => {
  const result = addCartItemSchema.safeParse({
    productId: PRODUCT_ID.toUpperCase(),
    quantity: 2,
  });

  assert.equal(result.success, true);

  if (result.success) {
    assert.equal(result.data.productId, PRODUCT_ID);
    assert.equal(result.data.quantity, 2);
  }
});

test("Cart validators reject client-supplied price and unknown fields", () => {
  assert.equal(
    addCartItemSchema.safeParse({
      productId: PRODUCT_ID,
      quantity: 1,
      price: 0.01,
    }).success,
    false
  );

  assert.equal(
    updateCartItemSchema.safeParse({
      quantity: 1,
      total: 1,
    }).success,
    false
  );
});

test("Cart validators reject invalid IDs and unsafe quantities", () => {
  assert.equal(
    cartProductParamsSchema.safeParse({ productId: "invalid" }).success,
    false
  );

  assert.equal(
    addCartItemSchema.safeParse({
      productId: PRODUCT_ID,
      quantity: 0,
    }).success,
    false
  );

  assert.equal(
    updateCartItemSchema.safeParse({ quantity: 1001 }).success,
    false
  );
});

test("Cart checkout validates delivery address and phone", () => {
  assert.equal(
    cartCheckoutSchema.safeParse({
      address: "House 10, Road 5, Dhaka",
      phone: "+8801712345678",
    }).success,
    true
  );

  assert.equal(
    cartCheckoutSchema.safeParse({
      address: "Dhaka",
      phone: "not-a-phone",
    }).success,
    false
  );
});
