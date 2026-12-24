import type { RequestHandler } from "express";

import {
  sellerStorefrontService,
  type SellerStorefrontService,
} from "../services/seller-storefront.service.js";
import { AppError } from "../utils/appError.js";
import type {
  SellerSlugParams,
  StorefrontProductsQuery,
  UpdateStorefrontInput,
} from "../validators/seller-storefront.validators.js";

const getSellerId = (
  req: Parameters<RequestHandler>[0]
): string => {
  if (!req.authUser) {
    throw new AppError(401, "Authentication required.");
  }
  if (req.authUser.role !== "seller") {
    throw new AppError(403, "Seller access is required.");
  }
  return req.authUser.id;
};

export interface SellerStorefrontControllers {
  getMyStorefront: RequestHandler;
  updateMyStorefront: RequestHandler;
  getPublicStorefront: RequestHandler;
}

export const createSellerStorefrontControllers = (
  service: SellerStorefrontService
): SellerStorefrontControllers => ({
  getMyStorefront: async (req, res) => {
    const sellerId = getSellerId(req);
    const result = await service.getMyStorefront(sellerId);

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      data: result,
    });
  },

  updateMyStorefront: async (req, res) => {
    const sellerId = getSellerId(req);
    const input = req.body as UpdateStorefrontInput;
    const storefront = await service.updateMyStorefront(sellerId, input);

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Storefront updated successfully.",
      data: { storefront },
    });
  },

  getPublicStorefront: async (req, res) => {
    const { slug } = res.locals.validatedParams as SellerSlugParams;
    const query = res.locals.validatedQuery as StorefrontProductsQuery;
    const result = await service.getPublicStorefront(slug, query);

    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    res.status(200).json({
      success: true,
      data: result,
    });
  },
});

export const sellerStorefrontControllers =
  createSellerStorefrontControllers(sellerStorefrontService);
