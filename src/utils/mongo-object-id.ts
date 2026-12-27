import { Types } from "mongoose";

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

/**
 * Converts supported MongoDB ObjectId representations to a real BSON ObjectId.
 *
 * Supports BSON ObjectIds, 24-character hex strings, and MongoDB Extended
 * JSON wrappers such as { "$oid": "..." }. The wrapper is recursively
 * unwrapped because older imports may have nested Extended JSON values.
 *
 * Unknown objects are deliberately rejected instead of guessing an owner.
 */
export const normalizeMongoObjectId = (
  value: unknown,
  depth = 0
): Types.ObjectId | null => {
  if (depth > 5 || value === null || value === undefined) {
    return null;
  }

  if (value instanceof Types.ObjectId) {
    return new Types.ObjectId(value.toHexString());
  }

  if (typeof value === "string") {
    const candidate = value.trim();

    if (OBJECT_ID_HEX.test(candidate)) {
      return new Types.ObjectId(candidate);
    }

    // Some old imports stored the Extended JSON document as a JSON string.
    if (candidate.startsWith("{") && candidate.endsWith("}")) {
      try {
        return normalizeMongoObjectId(JSON.parse(candidate), depth + 1);
      } catch {
        return null;
      }
    }

    return null;
  }

  if (typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;

  if (typeof record.toHexString === "function") {
    try {
      const hex = record.toHexString.call(value);

      if (typeof hex === "string" && OBJECT_ID_HEX.test(hex)) {
        return new Types.ObjectId(hex);
      }
    } catch {
      // Continue with supported Extended JSON wrappers.
    }
  }

  if (Object.prototype.hasOwnProperty.call(record, "$oid")) {
    return normalizeMongoObjectId(record.$oid, depth + 1);
  }

  // Some serializers wrap an ID in an "_id" property.
  if (Object.prototype.hasOwnProperty.call(record, "_id")) {
    return normalizeMongoObjectId(record._id, depth + 1);
  }

  // Accept custom BSON-like wrappers only when their string form is an
  // unambiguous 24-character ObjectId. Plain "[object Object]" is rejected.
  if (
    typeof record.toString === "function" &&
    record.toString !== Object.prototype.toString
  ) {
    try {
      const hex = record.toString.call(value);

      if (typeof hex === "string" && OBJECT_ID_HEX.test(hex)) {
        return new Types.ObjectId(hex);
      }
    } catch {
      return null;
    }
  }

  return null;
};
