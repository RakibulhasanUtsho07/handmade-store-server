import type { Request, RequestHandler } from "express";

import {
  cartService,
  type CartService,
} from "../services/cart.service.js";
import { AppError } from "../utils/appError.js";

import type {
  AddCartItemInput,
  CartCheckoutInput,
  CartProductParams,
  UpdateCartItemInput,
} from "../validators/cart.validators.js";

const getCustomerId = (req: Request): string => {
  if (!req.authUser) {
    throw new AppError(401, "Authentication required.");
  }

  if (req.authUser.role !== "customer") {
    throw new AppError(403, "Customer access is required.");
  }

  return req.authUser.id;
};

export interface CartControllers {
  getCart: RequestHandler;
  addItem: RequestHandler;
  updateItem: RequestHandler;
  removeItem: RequestHandler;
  clearCart: RequestHandler;
  checkout: RequestHandler;
}

export const createCartControllers = (
  service: CartService
): CartControllers => ({
  getCart: async (req, res) => {
    const cart = await service.getCart(getCustomerId(req));

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      data: { cart },
    });
  },

  addItem: async (req, res) => {
    const input = req.body as AddCartItemInput;
    const cart = await service.addItem(getCustomerId(req), input);

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Product added to cart.",
      data: { cart },
    });
  },

  updateItem: async (req, res) => {
    const { productId } =
      res.locals.validatedParams as CartProductParams;
    const input = req.body as UpdateCartItemInput;
    const cart = await service.updateItem(
      getCustomerId(req),
      productId,
      input
    );

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Cart quantity updated.",
      data: { cart },
    });
  },

  removeItem: async (req, res) => {
    const { productId } =
      res.locals.validatedParams as CartProductParams;
    const cart = await service.removeItem(
      getCustomerId(req),
      productId
    );

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Product removed from cart.",
      data: { cart },
    });
  },

  clearCart: async (req, res) => {
    const cart = await service.clearCart(getCustomerId(req));

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Cart cleared.",
      data: { cart },
    });
  },

  checkout: async (req, res) => {
    const input = req.body as CartCheckoutInput;
    const order = await service.checkout(getCustomerId(req), input);

    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({
      success: true,
      message:
        "Order created successfully. Complete payment within 30 minutes.",
      data: { order },
    });
  },
});

export const cartControllers = createCartControllers(cartService);
