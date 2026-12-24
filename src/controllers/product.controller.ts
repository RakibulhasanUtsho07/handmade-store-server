import type {
  Request,
  RequestHandler,
} from "express";

import {
  productService,
  type ProductService,
} from "../services/product.service.js";

import { AppError } from "../utils/appError.js";

import type {
  CreateProductInput,
  ProductIdParams,
  ProductsQuery,
  UpdateProductInput,
} from "../validators/product.validators.js";

export interface ProductControllers {
  listProducts: RequestHandler;
  listMyProducts?: RequestHandler;
  getProduct: RequestHandler;
  createProduct: RequestHandler;
  updateProduct: RequestHandler;
  deleteProduct: RequestHandler;
}

const getSellerId = (req: Request): string => {
  if (!req.authUser) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  if (req.authUser.role !== "seller") {
    throw new AppError(
      403,
      "Seller access is required."
    );
  }

  return req.authUser.id;
};

export const createProductControllers = (
  service: ProductService
): ProductControllers => ({
  listProducts: async (_req, res) => {
    const query =
      res.locals.validatedQuery as ProductsQuery;

    const result = await service.listProducts(query);

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  listMyProducts: async (req, res) => {
    const sellerId = getSellerId(req);
    const query = res.locals.validatedQuery as ProductsQuery;
    if (!service.listMyProducts) {
      throw new AppError(501, "Seller product listing is not available.");
    }
    const result = await service.listMyProducts(sellerId, query);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: result });
  },

  getProduct: async (_req, res) => {
    const { productId } =
      res.locals.validatedParams as ProductIdParams;

    const product =
      await service.getProduct(productId);

    res.status(200).json({
      success: true,
      data: { product },
    });
  },

  createProduct: async (req, res) => {
    const sellerId = getSellerId(req);

    const input =
      req.body as CreateProductInput;

    const product = await service.createProduct(
      sellerId,
      input
    );

    res.status(201).json({
      success: true,
      message: "Product created successfully.",
      data: { product },
    });
  },

  updateProduct: async (req, res) => {
    const sellerId = getSellerId(req);

    const { productId } =
      res.locals.validatedParams as ProductIdParams;

    const input =
      req.body as UpdateProductInput;

    const product = await service.updateProduct(
      productId,
      sellerId,
      input
    );

    res.status(200).json({
      success: true,
      message: "Product updated successfully.",
      data: { product },
    });
  },

  deleteProduct: async (req, res) => {
    const sellerId = getSellerId(req);

    const { productId } =
      res.locals.validatedParams as ProductIdParams;

    await service.deleteProduct(
      productId,
      sellerId
    );

    res.status(200).json({
      success: true,
      message: "Product deleted successfully.",
    });
  },
});

export const productControllers =
  createProductControllers(productService);