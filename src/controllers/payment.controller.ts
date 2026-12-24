import type {
  RequestHandler,
} from "express";

import { z } from "zod";

import {
  paymentService,
} from "../services/payment.service.js";

import type {
  PaymentService,
} from "../services/payment.service.js";

import { env } from "../config/env.js";

import { AppError } from "../utils/appError.js";

import type {
  OrderIdParams,
} from "../validators/order.validators.js";

const callbackSchema = z
  .object({
    tran_id: z.string().trim().min(1).max(30),
    val_id: z.string().trim().min(1).max(50).optional(),
  })
  .passthrough();

export interface PaymentControllers {
  createPaymentSession: RequestHandler;
  success: RequestHandler;
  fail: RequestHandler;
  cancel: RequestHandler;
  ipn: RequestHandler;
}

export const createPaymentControllers = (
  service: PaymentService
): PaymentControllers => {
  const handleCallback = (
    type: "success" | "fail" | "cancel" | "ipn"
  ): RequestHandler => async (req, res) => {
    const parsed = callbackSchema.safeParse(req.body);

    if (!parsed.success) {
      throw new AppError(
        400,
        "Invalid payment callback payload."
      );
    }

    const callback = parsed.data;

    if (
      (type === "success" || type === "ipn") &&
      !callback.val_id
    ) {
      throw new AppError(
        400,
        "Payment validation ID is required."
      );
    }

    const result = await service.handleGatewayCallback({
      transactionId: callback.tran_id,
      validationId: callback.val_id,
    });

    // IPN is a server-to-server notification.
    // Always acknowledge a processed request.
    if (type === "ipn") {
      res.status(200).type("text/plain").send("OK");
      return;
    }

    // Browser callback is only a redirect.
    // The frontend must fetch the order from the API
    // before showing its final payment status.
    const redirectUrl = new URL(
      "/payment/result",
      env.CLIENT_URL
    );

    redirectUrl.searchParams.set(
      "orderId",
      result.orderId
    );

    redirectUrl.searchParams.set(
      "result",
      result.outcome
    );

    res.redirect(
      303,
      redirectUrl.toString()
    );
  };

  return {
    createPaymentSession: async (req, res) => {
      if (
        !req.authUser ||
        req.authUser.role !== "customer"
      ) {
        throw new AppError(
          403,
          "Customer access is required."
        );
      }

      const { orderId } =
        res.locals.validatedParams as OrderIdParams;

      const payment =
        await service.createPaymentSession(
          req.authUser.id,
          orderId
        );

      res.setHeader("Cache-Control", "no-store");

      res.status(200).json({
        success: true,
        message:
          "Payment session created successfully.",
        data: {
          payment,
        },
      });
    },

    success: handleCallback("success"),
    fail: handleCallback("fail"),
    cancel: handleCallback("cancel"),
    ipn: handleCallback("ipn"),
  };
};

export const paymentControllers =
  createPaymentControllers(paymentService);