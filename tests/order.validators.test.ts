import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createOrderSchema,
  orderIdParamsSchema,
} from "../src/validators/order.validators.js";

const PRODUCT_ID = "507f1f77bcf86cd799439011";

const validOrder = {
  items: [
    {
      productId: PRODUCT_ID,
      quantity: 2,
    },
  ],
  address: "House 10, Road 5, Dhaka",
  phone: "+8801712345678",
};

test("Accepts valid order details", () => {
  assert.equal(
    createOrderSchema.safeParse(validOrder).success,
    true
  );
});

test("Normalizes product IDs and trims customer details", () => {
  const result = createOrderSchema.parse({
    ...validOrder,
    items: [
      {
        productId: PRODUCT_ID.toUpperCase(),
        quantity: 2,
      },
    ],
    address: "  House 10, Road 5, Dhaka  ",
    phone: " +8801712345678 ",
  });

  assert.equal(
    result.items[0]?.productId,
    PRODUCT_ID
  );
  assert.equal(result.address, "House 10, Road 5, Dhaka");
  assert.equal(result.phone, "+8801712345678");
});

test("Rejects empty order items", () => {
  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      items: [],
    }).success,
    false
  );
});

test("Rejects duplicate product IDs case-insensitively", () => {
  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      items: [
        { productId: PRODUCT_ID, quantity: 1 },
        { productId: PRODUCT_ID.toUpperCase(), quantity: 2 },
      ],
    }).success,
    false
  );
});

test("Rejects invalid product IDs", () => {
  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      items: [
        {
          productId: "invalid-id",
          quantity: 1,
        },
      ],
    }).success,
    false
  );
});

test("Rejects zero, negative and fractional quantities", () => {
  for (const quantity of [0, -1, 1.5, 1001]) {
    assert.equal(
      createOrderSchema.safeParse({
        ...validOrder,
        items: [{ productId: PRODUCT_ID, quantity }],
      }).success,
      false,
      `Expected quantity ${quantity} to be rejected`
    );
  }
});

test("Rejects missing address or invalid phone", () => {
  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      address: "",
    }).success,
    false
  );

  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      phone: "abc123",
    }).success,
    false
  );
});

test("Rejects client-supplied price, total and seller ID", () => {
  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      sellerId: PRODUCT_ID,
      total: 100,
    }).success,
    false
  );

  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      items: [
        {
          productId: PRODUCT_ID,
          quantity: 1,
          price: 1,
        },
      ],
    }).success,
    false
  );
});

test("Rejects unknown order properties", () => {
  assert.equal(
    createOrderSchema.safeParse({
      ...validOrder,
      paymentStatus: "paid",
    }).success,
    false
  );
});

test("Accepts valid order ID", () => {
  assert.equal(
    orderIdParamsSchema.safeParse({
      orderId: PRODUCT_ID,
    }).success,
    true
  );
});

test("Rejects malformed order ID", () => {
  assert.equal(
    orderIdParamsSchema.safeParse({
      orderId: "invalid",
    }).success,
    false
  );
});