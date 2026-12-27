import "dotenv/config";

import mongoose, { Types } from "mongoose";

import { connectDB } from "../config/db.js";
import { normalizeMongoObjectId } from "../utils/mongo-object-id.js";

interface ProductDocument extends Record<string, unknown> {
  _id: Types.ObjectId;
  name?: string;
  sellerId?: unknown;
}

interface RepairIssue {
  productId: string;
  productName: string;
  reason: string;
  sellerIdRuntimeType: string;
  sellerIdConstructor: string | null;
  sellerIdKeys: string[];
  sellerIdPreview: string;
}

const describeSellerId = (value: unknown) => {
  const sellerIdRuntimeType =
    value === null ? "null" : typeof value;

  const sellerIdConstructor =
    typeof value === "object" && value !== null
      ? value.constructor?.name ?? null
      : null;

  const sellerIdKeys =
    typeof value === "object" && value !== null
      ? Object.keys(value).slice(0, 20)
      : [];

  let sellerIdPreview: string;

  try {
    sellerIdPreview = JSON.stringify(value) ?? String(value);
  } catch {
    sellerIdPreview = String(value);
  }

  if (sellerIdPreview.length > 500) {
    sellerIdPreview = sellerIdPreview.slice(0, 500) + "...";
  }

  return {
    sellerIdRuntimeType,
    sellerIdConstructor,
    sellerIdKeys,
    sellerIdPreview,
  };
};

const APPLY_CHANGES = process.argv.includes("--apply");

const main = async (): Promise<void> => {
  try {
    const connected = await connectDB();

    if (!connected) {
      throw new Error("MongoDB connection is required for seller ID repair.");
    }

    const products = mongoose.connection.collection("products");
    const users = mongoose.connection.collection("users");

    const invalidProducts = (await products
      .find(
        {
          $expr: {
            $ne: [{ $type: "$sellerId" }, "objectId"],
          },
        },
        {
          projection: {
            _id: 1,
            name: 1,
            sellerId: 1,
          },
        }
      )
      .toArray()) as ProductDocument[];

    let repairable = 0;
    let repaired = 0;
    let skippedBecauseChanged = 0;
    const unresolved: RepairIssue[] = [];

    for (const product of invalidProducts) {
      const sellerObjectId = normalizeMongoObjectId(product.sellerId);

      if (!sellerObjectId) {
        unresolved.push({
          productId: String(product._id),
          productName: product.name ?? "Unnamed product",
          reason: "sellerId is not a supported ObjectId representation",
          ...describeSellerId(product.sellerId),
        });
        continue;
      }

      const seller = await users.findOne(
        {
          _id: sellerObjectId,
          role: "seller",
        },
        {
          projection: {
            _id: 1,
          },
        }
      );

      if (!seller) {
        unresolved.push({
          productId: String(product._id),
          productName: product.name ?? "Unnamed product",
          reason: "No matching user with role 'seller' exists",
          ...describeSellerId(product.sellerId),
          normalizedSellerId: sellerObjectId.toHexString(),
        });
        continue;
      }

      repairable += 1;

      if (!APPLY_CHANGES) {
        continue;
      }

      // The $literal keeps legacy objects containing "$oid" from being
      // interpreted as query operators. The type check prevents overwriting
      // a sellerId that another process has already repaired.
      const update = await products.updateOne(
        {
          _id: product._id,
          $expr: {
            $and: [
              {
                $ne: [{ $type: "$sellerId" }, "objectId"],
              },
              {
                $eq: ["$sellerId", { $literal: product.sellerId }],
              },
            ],
          },
        },
        {
          $set: {
            sellerId: sellerObjectId,
          },
        }
      );

      if (update.modifiedCount === 1) {
        repaired += 1;
      } else {
        skippedBecauseChanged += 1;
      }
    }

    const remainingInvalid = await products.countDocuments({
      $expr: {
        $ne: [{ $type: "$sellerId" }, "objectId"],
      },
    });

    console.log(
      JSON.stringify(
        {
          mode: APPLY_CHANGES ? "apply" : "dry-run",
          database: mongoose.connection.name,
          totalInvalidAtStart: invalidProducts.length,
          repairable,
          repaired,
          skippedBecauseChanged,
          remainingInvalid,
          unresolved,
        },
        null,
        2
      )
    );

    if (!APPLY_CHANGES) {
      console.log(
        "Dry run only: no database records were changed. Re-run with --apply to repair verified seller IDs."
      );
    }

    if (unresolved.length > 0 || (APPLY_CHANGES && remainingInvalid > 0)) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(
      "Product seller ID repair failed:",
      error instanceof Error ? error.message : "Unknown error."
    );
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
};

void main();
