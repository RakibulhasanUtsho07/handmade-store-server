import { test } from "node:test";
import assert from "node:assert/strict";

import { Types } from "mongoose";

import { normalizeMongoObjectId } from "../src/utils/mongo-object-id.js";

const HEX_ID = "64f123456789012345678901";

test("normalizes a BSON ObjectId", () => {
  const result = normalizeMongoObjectId(new Types.ObjectId(HEX_ID));

  assert.ok(result instanceof Types.ObjectId);
  assert.equal(result.toHexString(), HEX_ID);
});

test("normalizes a 24-character ObjectId string", () => {
  const result = normalizeMongoObjectId(HEX_ID);

  assert.ok(result instanceof Types.ObjectId);
  assert.equal(result.toHexString(), HEX_ID);
});

test("normalizes a MongoDB Extended JSON $oid wrapper", () => {
  const result = normalizeMongoObjectId({ $oid: HEX_ID });

  assert.ok(result instanceof Types.ObjectId);
  assert.equal(result.toHexString(), HEX_ID);
});

test("normalizes nested Extended JSON wrappers", () => {
  const result = normalizeMongoObjectId({
    $oid: {
      $oid: HEX_ID,
    },
  });

  assert.ok(result instanceof Types.ObjectId);
  assert.equal(result.toHexString(), HEX_ID);
});

test("normalizes an Extended JSON document stored as a JSON string", () => {
  const result = normalizeMongoObjectId(JSON.stringify({ $oid: HEX_ID }));

  assert.ok(result instanceof Types.ObjectId);
  assert.equal(result.toHexString(), HEX_ID);
});

test("normalizes an object with an _id wrapper", () => {
  const result = normalizeMongoObjectId({ _id: HEX_ID });

  assert.ok(result instanceof Types.ObjectId);
  assert.equal(result.toHexString(), HEX_ID);
});

test("rejects malformed or ambiguous seller IDs", () => {
  assert.equal(normalizeMongoObjectId(null), null);
  assert.equal(normalizeMongoObjectId("not-an-object-id"), null);
  assert.equal(normalizeMongoObjectId({ $oid: "invalid" }), null);
  assert.equal(normalizeMongoObjectId({ $oid: "SELLER_OBJECT_ID_HERE" }), null);
  assert.equal(normalizeMongoObjectId({ unexpected: HEX_ID }), null);
});
