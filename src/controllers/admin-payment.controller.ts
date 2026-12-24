
import type {
  Request,
  RequestHandler,
} from "express";

import {
  adminPaymentService,
} from "../services/admin-payment.service.js";

import type {
  AdminPaymentService,
} from "../services/admin-payment.service.js";

import { AppError } from "../utils/appError.js";

import type {
  AdminPaymentOrderParams,
  AdminPaymentsQuery,
  AdminRefundsQuery,
  ReviewPaymentInput,
  UpdateRefundStatusInput,
} from "../validators/admin-payment.validators.js";

export interface AdminPaymentControllers {
  listPayments: RequestHandler;
  listRefunds: RequestHandler;
  getPayment: RequestHandler;
  reviewPayment: RequestHandler;
  updateRefundStatus: RequestHandler;
}

const getAdminId = (
  req: Request
): string => {
  if (!req.authUser) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  return req.authUser.id;
};

export const createAdminPaymentControllers = (
  service: AdminPaymentService
): AdminPaymentControllers => ({
  listPayments: async (_req, res) => {
    const query =
      res.locals.validatedQuery as AdminPaymentsQuery;

    const result =
      await service.listPayments(query);

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  listRefunds: async (_req, res) => {
    const query =
      res.locals.validatedQuery as AdminRefundsQuery;

    const result =
      await service.listRefunds(query);

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  getPayment: async (req, res) => {
    const { orderId } =
      res.locals.validatedParams as AdminPaymentOrderParams;

    const payment =
      await service.getPayment(orderId);

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: {
        payment,
      },
    });
  },

  reviewPayment: async (req, res) => {
    const adminId = getAdminId(req);

    const { orderId } =
      res.locals.validatedParams as AdminPaymentOrderParams;

    const input =
      req.body as ReviewPaymentInput;

    const payment =
      await service.reviewPayment(
        adminId,
        orderId,
        input
      );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message:
        input.decision === "approve"
          ? "Payment review approved successfully."
          : "Payment review rejected. Refund is due.",
      data: {
        payment,
      },
    });
  },

  updateRefundStatus: async (req, res) => {
    const adminId = getAdminId(req);

    const { orderId } =
      res.locals.validatedParams as AdminPaymentOrderParams;

    const input =
      req.body as UpdateRefundStatusInput;

    const payment =
      await service.updateRefundStatus(
        adminId,
        orderId,
        input
      );

    const refundStatus =
      payment.payment.refund?.status;

    const message =
      refundStatus === "refunded"
        ? "Refund successfully verified by SSLCommerz."
        : refundStatus === "failed"
          ? "SSLCommerz reported a failed or cancelled refund. Reconciliation is required."
          : input.action === "initiate"
            ? "Refund initiation result received from SSLCommerz."
            : "Refund status checked with SSLCommerz.";

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message,
      data: {
        payment,
      },
    });
  },
});

export const adminPaymentControllers =
  createAdminPaymentControllers(
    adminPaymentService
  );
