import type { RequestHandler } from "express";

import {
  createOrder as createOrderService,
  getOrder as getOrderService,
  listOrders as listOrdersService,
  updateOrderStatus as updateOrderStatusService,
  type OrderResponse,
  type OrdersResult,
} from "../services/order.service.js";

import type { UserRole } from "../models/user.model.js";

import { AppError } from "../utils/appError.js";

import type {
  CreateOrderInput,
  OrdersQuery,
  OrderIdParams,
  UpdateOrderStatusInput,
} from "../validators/order.validators.js";

export interface OrderCreationService {
  createOrder(
    customerId: string,
    input: CreateOrderInput
  ): Promise<OrderResponse>;
}

export interface OrderManagementService
  extends OrderCreationService {
  listOrders(
    actorId: string,
    role: UserRole,
    query: OrdersQuery
  ): Promise<OrdersResult>;

  getOrder(
    actorId: string,
    role: UserRole,
    orderId: string
  ): Promise<OrderResponse>;

  updateOrderStatus(
    actorId: string,
    role: UserRole,
    orderId: string,
    input: UpdateOrderStatusInput
  ): Promise<OrderResponse>;
}

export interface OrderControllers {
  createOrder: RequestHandler;
  listOrders: RequestHandler;
  getOrder: RequestHandler;
  updateOrderStatus: RequestHandler;
}

const getAuthenticatedUser = (
  req: Parameters<RequestHandler>[0]
): { id: string; role: UserRole } => {
  if (!req.authUser) {
    throw new AppError(401, "Authentication required.");
  }

  return {
    id: req.authUser.id,
    role: req.authUser.role,
  };
};

export const createOrderControllers = (
  service: OrderManagementService
): OrderControllers => ({
  createOrder: async (req, res) => {
    const user = getAuthenticatedUser(req);

    if (user.role !== "customer") {
      throw new AppError(
        403,
        "Customer access is required."
      );
    }

    const input = req.body as CreateOrderInput;

    const order = await service.createOrder(
      user.id,
      input
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(201).json({
      success: true,
      message:
        "Order created successfully. Complete payment within 30 minutes.",
      data: { order },
    });
  },

  listOrders: async (req, res) => {
    const user = getAuthenticatedUser(req);
    const query = res.locals.validatedQuery as OrdersQuery;

    const result = await service.listOrders(
      user.id,
      user.role,
      query
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  getOrder: async (req, res) => {
    const user = getAuthenticatedUser(req);

    const { orderId } =
      res.locals.validatedParams as OrderIdParams;

    const order = await service.getOrder(
      user.id,
      user.role,
      orderId
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: { order },
    });
  },

  updateOrderStatus: async (req, res) => {
    const user = getAuthenticatedUser(req);

    const { orderId } =
      res.locals.validatedParams as OrderIdParams;

    const input =
      req.body as UpdateOrderStatusInput;

    const order = await service.updateOrderStatus(
      user.id,
      user.role,
      orderId,
      input
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message: "Order status updated successfully.",
      data: { order },
    });
  },
});

const orderManagementService: OrderManagementService = {
  createOrder: createOrderService,
  listOrders: listOrdersService,
  getOrder: getOrderService,
  updateOrderStatus: updateOrderStatusService,
};

export const orderControllers =
  createOrderControllers(orderManagementService);