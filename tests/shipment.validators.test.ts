import { test } from "node:test";
import assert from "node:assert/strict";

import { SHIPMENT_STATUSES } from "../src/models/shipment.model.js";
import {
  createShipmentSchema,
  shipmentOrderParamsSchema,
  shipmentsQuerySchema,
  updateShipmentStatusSchema,
} from "../src/validators/shipment.validators.js";

const ORDER_ID = "507f1f77bcf86cd799439011";

test("Shipment creation trims carrier and tracking data", () => {
  const result = createShipmentSchema.safeParse({
    carrier: "  Sundarban Courier ",
    trackingNumber: "  SD-123456  ",
    trackingUrl: "https://tracking.example.test/SD-123456",
    estimatedDeliveryAt: "2027-01-10T10:00:00+06:00",
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.carrier, "Sundarban Courier");
    assert.equal(result.data.trackingNumber, "SD-123456");
    assert.equal(result.data.estimatedDeliveryAt instanceof Date, true);
  }
});

test("Shipment creation rejects insecure URLs, missing tracking data and unknown fields", () => {
  assert.equal(
    createShipmentSchema.safeParse({
      carrier: "Courier",
      trackingNumber: "ABC-1",
      trackingUrl: "http://tracking.example.test/ABC-1",
    }).success,
    false
  );

  assert.equal(
    createShipmentSchema.safeParse({
      carrier: "C",
      trackingNumber: "ABC-1",
    }).success,
    false
  );

  assert.equal(
    createShipmentSchema.safeParse({
      carrier: "Courier",
      trackingNumber: "ABC-1",
      unexpected: true,
    }).success,
    false
  );
});

test("Shipment order params accepts only Mongo ObjectIds", () => {
  assert.equal(
    shipmentOrderParamsSchema.safeParse({ orderId: ORDER_ID.toUpperCase() }).success,
    true
  );
  assert.equal(
    shipmentOrderParamsSchema.safeParse({ orderId: "bad-id" }).success,
    false
  );
});

test("Shipment status updates accept only defined next statuses and bounded metadata", () => {
  assert.equal(
    updateShipmentStatusSchema.safeParse({
      status: "in_transit",
      note: "  Parcel reached Dhaka hub  ",
      location: "Dhaka",
    }).success,
    true
  );
  assert.equal(
    updateShipmentStatusSchema.safeParse({ status: "processing" }).success,
    false
  );
  assert.equal(
    updateShipmentStatusSchema.safeParse({ status: "delivered", role: "admin" }).success,
    false
  );
  assert.equal(
    updateShipmentStatusSchema.safeParse({
      status: "delivered",
      note: "x",
    }).success,
    false
  );
});

test("Shipment list query applies defaults and supports every shipment status", () => {
  const result = shipmentsQuerySchema.safeParse({});
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.page, 1);
    assert.equal(result.data.limit, 20);
  }

  for (const status of SHIPMENT_STATUSES) {
    assert.equal(shipmentsQuerySchema.safeParse({ status }).success, true);
  }
  assert.equal(shipmentsQuerySchema.safeParse({ limit: 101 }).success, false);
  assert.equal(shipmentsQuerySchema.safeParse({ unknown: true }).success, false);
});
