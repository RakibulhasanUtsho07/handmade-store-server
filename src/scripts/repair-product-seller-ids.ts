import "dotenv/config";

import mongoose, { Types } from "mongoose";

import { connectDB } from "../config/db.js";
import { normalizeMongoObjectId } from "../utils/mongo-object-id.js";

interface ProductDocument extends Record<string, unknown> {
  _id: Types.ObjectId;
  name?: string;
  sellerId?: unknown;
}

interface SellerAccount {
  _id: Types.ObjectId;
  name?: string;
  isBlocked?: boolean;
}

interface RepairIssue {
  productId: string;
  productName: string;
  reason: string;
  sellerIdRuntimeType: string;
  sellerIdConstructor: string | null;
  sellerIdKeys: string[];
  sellerIdPreview: string;
  normalizedSellerId?: string;
}

const APPLY_CHANGES = process.argv.includes("--apply");

const getOption = (name: string): string | undefined => {
  const equalsPrefix = name + "=";
  const inlineValue = process.argv.find((argument) =>
    argument.startsWith(equalsPrefix)
  );

  if (inlineValue) {
    return inlineValue.slice(equalsPrefix.length).trim() || undefined;
  }

  const optionIndex = process.argv.indexOf(name);

  if (optionIndex < 0) {
    return undefined;
  }

  const value = process.argv[optionIndex + 1];

  return value && !value.startsWith("--") ? value.trim() : undefined;
};

const isSellerPlaceholder = (value: unknown, depth = 0): boolean => {
  if (depth > 5 || value === null || value === undefined) {
    return false;
  }

  if (typeof value === "string") {
    const candidate = value.trim();

    if (candidate === "SELLER_OBJECT_ID_HERE") {
      return true;
    }

    if (candidate.startsWith("{") && candidate.endsWith("}")) {
      try {
        return isSellerPlaceholder(JSON.parse(candidate), depth + 1);
      } catch {
        return false;
      }
    }

    return false;
  }

  if (typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;

  return Object.prototype.hasOwnProperty.call(record, "$oid")
    ? isSellerPlaceholder(record.$oid, depth + 1)
    : false;
};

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

const main = async (): Promise<void> => {
  try {
    const connected = await connectDB();

    if (!connected) {
      throw new Error("MongoDB connection is required for seller ID repair.");
    }

    const products = mongoose.connection.collection("products");
    const users = mongoose.connection.collection("users");

    const sellerAccounts = (await users
      .find(
        { role: "seller" },
        {
          projection: {
            _id: 1,
            name: 1,
            isBlocked: 1,
          },
        }
      )
      .toArray()) as SellerAccount[];

    const rawTargetSellerId = getOption("--seller-id");
    const targetSellerId = rawTargetSellerId
      ? normalizeMongoObjectId(rawTargetSellerId)
      : null;

    if (rawTargetSellerId && !targetSellerId) {
      throw new Error(
        "--seller-id must be a valid 24-character MongoDB ObjectId."
      );
    }

    const targetSeller = targetSellerId
      ? sellerAccounts.find((seller) =>
          seller._id.equals(targetSellerId)
        )
      : undefined;

    if (targetSellerId && !targetSeller) {
      throw new Error(
        "The selected --seller-id does not belong to an existing user with role 'seller'. No product records were changed."
      );
    }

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
    let placeholderMatches = 0;
    const unresolved: RepairIssue[] = [];

    for (const product of invalidProducts) {
      const isPlaceholder = isSellerPlaceholder(product.sellerId);

      if (isPlaceholder) {
        placeholderMatches += 1;
      }

      const normalizedExistingSellerId =
        normalizeMongoObjectId(product.sellerId);

      // The known placeholder does not contain an actual account ID.
      // It can only be replaced when the operator explicitly chooses a
      // seller account using --seller-id and that account was verified above.
      const sellerObjectId =
        normalizedExistingSellerId ??
        (isPlaceholder ? targetSellerId : null);

      if (!sellerObjectId) {
        unresolved.push({
          productId: String(product._id),
          productName: product.name ?? "Unnamed product",
          reason: isPlaceholder
            ? "SELLER_OBJECT_ID_HERE is a placeholder; rerun with an explicitly selected --seller-id"
            : "sellerId is not a supported ObjectId representation",
          ...describeSellerId(product.sellerId),
        });
        continue;
      }

      const seller = sellerAccounts.find((account) =>
        account._id.equals(sellerObjectId)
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
          selectedSeller: targetSeller
            ? {
                id: targetSeller._id.toString(),
                name: targetSeller.name ?? null,
                isBlocked: targetSeller.isBlocked ?? false,
              }
            : null,
          availableSellerAccounts: sellerAccounts.map((seller) => ({
            id: seller._id.toString(),
            name: seller.name ?? null,
            isBlocked: seller.isBlocked ?? false,
          })),
          totalInvalidAtStart: invalidProducts.length,
          placeholderMatches,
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
        "Dry run only: no database records were changed. Choose the correct seller account and rerun with --seller-id <id>; add --apply only after reviewing the report."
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
