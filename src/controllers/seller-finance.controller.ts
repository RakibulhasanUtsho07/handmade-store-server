import type { RequestHandler } from "express";
import { sellerFinanceService, type SellerFinanceService } from "../services/seller-finance.service.js";
import { AppError } from "../utils/appError.js";
import type {
  CreateSellerPayoutInput,
  SellerLedgerQuery,
  SellerPayoutsQuery,
} from "../validators/seller-finance.validators.js";

const getSellerId = (req: Parameters<RequestHandler>[0]): string => {
  if (!req.authUser) throw new AppError(401, "Authentication required.");
  if (req.authUser.role !== "seller") throw new AppError(403, "Seller access is required.");
  return req.authUser.id;
};

export interface SellerFinanceControllers {
  getEarnings: RequestHandler;
  listLedger: RequestHandler;
  listPayouts: RequestHandler;
  createPayout: RequestHandler;
}

export const createSellerFinanceControllers = (
  service: SellerFinanceService
): SellerFinanceControllers => ({
  getEarnings: async (req, res) => {
    const summary = await service.getEarnings(getSellerId(req));
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: { earnings: summary } });
  },

  listLedger: async (req, res) => {
    const query = res.locals.validatedQuery as SellerLedgerQuery;
    const result = await service.listLedger(getSellerId(req), query);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: result });
  },

  listPayouts: async (req, res) => {
    const query = res.locals.validatedQuery as SellerPayoutsQuery;
    const result = await service.listMyPayouts(getSellerId(req), query);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: result });
  },

  createPayout: async (req, res) => {
    const input = req.body as CreateSellerPayoutInput;
    const result = await service.createPayout(getSellerId(req), input);
    res.setHeader("Cache-Control", "no-store");
    res.status(result.idempotent ? 200 : 201).json({
      success: true,
      message: result.idempotent
        ? "The existing payout request was returned."
        : "Payout request submitted and funds reserved successfully.",
      data: result,
    });
  },
});

export const sellerFinanceControllers =
  createSellerFinanceControllers(sellerFinanceService);
