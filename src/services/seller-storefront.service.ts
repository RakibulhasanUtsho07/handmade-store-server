import { Types } from "mongoose";

import Product from "../models/product.model.js";
import { expirePendingOrders } from "./order.service.js";
import SellerStorefront from "../models/seller-storefront.model.js";
import User from "../models/user.model.js";
import type { SellerStorefrontRecord } from "../models/seller-storefront.model.js";
import type { ProductRecord } from "../models/product.model.js";
import { AppError } from "../utils/appError.js";
import type {
  StorefrontProductsQuery,
  UpdateStorefrontInput,
} from "../validators/seller-storefront.validators.js";

export interface StorefrontProfileResponse {
  id: string;
  sellerId: string;
  storeName: string;
  slug: string;
  description: string;
  logoUrl?: string;
  bannerUrl?: string;
  location?: string;
  contactPhone?: string;
  shippingPolicy?: string;
  returnPolicy?: string;
  links: {
    website?: string;
    facebook?: string;
    instagram?: string;
  };
  isPublished: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface StorefrontProduct {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  imageUrl: string;
  ratingAverage: number;
  ratingCount: number;
}

export interface PublicStorefrontResponse {
  seller: {
    id: string;
    displayName: string;
  };
  storefront: StorefrontProfileResponse;
  products: StorefrontProduct[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface SellerStorefrontService {
  getMyStorefront(sellerId: string): Promise<{
    seller: { id: string; displayName: string };
    storefront: StorefrontProfileResponse | null;
  }>;
  updateMyStorefront(
    sellerId: string,
    input: UpdateStorefrontInput
  ): Promise<StorefrontProfileResponse>;
  getPublicStorefront(
    slug: string,
    query: StorefrontProductsQuery
  ): Promise<PublicStorefrontResponse>;
}

const toProfileResponse = (
  profile: SellerStorefrontRecord & { _id: Types.ObjectId }
): StorefrontProfileResponse => ({
  id: profile._id.toString(),
  sellerId: profile.sellerId.toString(),
  storeName: profile.storeName,
  slug: profile.slug,
  description: profile.description,
  ...(profile.logoUrl ? { logoUrl: profile.logoUrl } : {}),
  ...(profile.bannerUrl ? { bannerUrl: profile.bannerUrl } : {}),
  ...(profile.location ? { location: profile.location } : {}),
  ...(profile.contactPhone ? { contactPhone: profile.contactPhone } : {}),
  ...(profile.shippingPolicy ? { shippingPolicy: profile.shippingPolicy } : {}),
  ...(profile.returnPolicy ? { returnPolicy: profile.returnPolicy } : {}),
  links: {
    ...(profile.links?.website ? { website: profile.links.website } : {}),
    ...(profile.links?.facebook ? { facebook: profile.links.facebook } : {}),
    ...(profile.links?.instagram ? { instagram: profile.links.instagram } : {}),
  },
  isPublished: profile.isPublished,
  ...(profile.createdAt ? { createdAt: profile.createdAt } : {}),
  ...(profile.updatedAt ? { updatedAt: profile.updatedAt } : {}),
});

const toStorefrontProduct = (
  product: Pick<ProductRecord, "name" | "description" | "category" | "price" | "stock" | "imageUrl" | "ratingAverage" | "ratingCount"> & { _id: Types.ObjectId }
): StorefrontProduct => ({
  id: product._id.toString(),
  name: product.name,
  description: product.description,
  category: product.category,
  price: product.price,
  stock: product.stock,
  imageUrl: product.imageUrl,
  ratingAverage: product.ratingAverage ?? 0,
  ratingCount: product.ratingCount ?? 0,
});

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

const getSeller = async (sellerId: Types.ObjectId) => {
  const seller = await User.findOne({
    _id: sellerId,
    role: "seller",
    isBlocked: false,
  })
    .select("_id name")
    .lean();

  if (!seller) {
    throw new AppError(404, "Seller not found.");
  }

  return seller;
};

export const createSellerStorefrontService = (): SellerStorefrontService => ({
  async getMyStorefront(sellerId) {
    if (!Types.ObjectId.isValid(sellerId)) {
      throw new AppError(401, "Authentication required.");
    }

    const sellerObjectId = new Types.ObjectId(sellerId);
    const seller = await getSeller(sellerObjectId);
    const profile = await SellerStorefront.findOne({
      sellerId: sellerObjectId,
    }).lean();

    return {
      seller: {
        id: seller._id.toString(),
        displayName: seller.name,
      },
      storefront: profile
        ? toProfileResponse(profile as SellerStorefrontRecord & { _id: Types.ObjectId })
        : null,
    };
  },

  async updateMyStorefront(sellerId, input) {
    if (!Types.ObjectId.isValid(sellerId)) {
      throw new AppError(401, "Authentication required.");
    }

    const sellerObjectId = new Types.ObjectId(sellerId);
    await getSeller(sellerObjectId);

    const existing = await SellerStorefront.findOne({
      sellerId: sellerObjectId,
    }).select("_id").lean();

    if (!existing) {
      if (!input.storeName || !input.slug || !input.description) {
        throw new AppError(
          400,
          "Creating a storefront requires storeName, slug and description."
        );
      }
    }

    const setFields: Record<string, unknown> = {};
    const unsetFields: Record<string, 1> = {};

    const directFields = [
      "storeName",
      "slug",
      "description",
      "isPublished",
    ] as const;

    for (const field of directFields) {
      const value = input[field];
      if (value !== undefined) {
        setFields[field] = value;
      }
    }

    const optionalFields = [
      "logoUrl",
      "bannerUrl",
      "location",
      "contactPhone",
      "shippingPolicy",
      "returnPolicy",
    ] as const;

    for (const field of optionalFields) {
      const value = input[field];
      if (value === null) {
        unsetFields[field] = 1;
      } else if (value !== undefined) {
        setFields[field] = value;
      }
    }

    if (input.links) {
      for (const field of ["website", "facebook", "instagram"] as const) {
        const value = input.links[field];
        const path = `links.${field}`;
        if (value === null) {
          unsetFields[path] = 1;
        } else if (value !== undefined) {
          setFields[path] = value;
        }
      }
    }

    const update: Record<string, unknown> = {
      $setOnInsert: { sellerId: sellerObjectId },
    };
    if (Object.keys(setFields).length > 0) {
      update.$set = setFields;
    }
    if (Object.keys(unsetFields).length > 0) {
      update.$unset = unsetFields;
    }

    try {
      const updated = await SellerStorefront.findOneAndUpdate(
        { sellerId: sellerObjectId },
        update,
        {
          upsert: true,
          returnDocument: "after",
          runValidators: true,
          setDefaultsOnInsert: true,
        }
      );

      if (!updated) {
        throw new Error("Storefront update returned no document.");
      }
      return toProfileResponse(updated);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          409,
          "That storefront slug is already in use."
        );
      }
      throw error;
    }
  },

  async getPublicStorefront(slug, query) {
    const normalizedSlug = slug.trim().toLowerCase();
    const profile = await SellerStorefront.findOne({
      slug: normalizedSlug,
      isPublished: true,
    }).lean();

    if (!profile) {
      throw new AppError(404, "Storefront not found.");
    }

    const seller = await getSeller(profile.sellerId);

    // Match the public catalog behavior: never return stock that is stale
    // because an unpaid order has already passed its reservation window.
    await expirePendingOrders();

    const sort =
      query.sort === "price_asc"
        ? { price: 1 as const, _id: 1 as const }
        : query.sort === "price_desc"
          ? { price: -1 as const, _id: 1 as const }
          : { createdAt: -1 as const, _id: 1 as const };

    const filter = { sellerId: profile.sellerId };
    const [products, total] = await Promise.all([
      Product.find(filter)
        .select("name description category price stock imageUrl ratingAverage ratingCount")
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    return {
      seller: {
        id: seller._id.toString(),
        displayName: seller.name,
      },
      storefront: toProfileResponse(
        profile as SellerStorefrontRecord & { _id: Types.ObjectId }
      ),
      products: products.map((product) =>
        toStorefrontProduct(product as Pick<ProductRecord, "name" | "description" | "category" | "price" | "stock" | "imageUrl" | "ratingAverage" | "ratingCount"> & { _id: Types.ObjectId })
      ),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },
});

export const sellerStorefrontService = createSellerStorefrontService();
