import type { RequestHandler } from "express";
import { sellerFinanceService, type SellerFinanceService } from "../services/seller-finance.service.js";
import { AppError } from "../utils/appError.js";
import type {
  AdminPayoutIdParams,
  AdminPayoutsQuery,
  ReconcileSellerEarningsInput,
  UpdateSellerPayoutInput,
} from "../validators/seller-finance.validators.js";

const getAdminId = (req: Parameters<RequestHandler>[0]): string => {
  if (!req.authUser) throw new AppError(401, "Authentication required.");
  if (req.authUser.role !== "admin") throw new AppError(403, "Admin access is required.");
  return req.authUser.id;
};

export interface AdminPayoutControllers {
  listPayouts: RequestHandler;
  getPayout: RequestHandler;
  updatePayout: RequestHandler;
  reconcileEarnings: RequestHandler;
}

export const createAdminPayoutControllers = (
  service: SellerFinanceService
): AdminPayoutControllers => ({
  listPayouts: async (req, res) => {
    const adminId = getAdminId(req);
    const query = res.locals.validatedQuery as AdminPayoutsQuery;
    const result = await service.listAdminPayouts(adminId, query);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: result });
  },

  getPayout: async (req, res) => {
    const adminId = getAdminId(req);
    const { payoutId } = res.locals.validatedParams as AdminPayoutIdParams;
    const payout = await service.getAdminPayout(adminId, payoutId);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ success: true, data: { payout } });
  },

  updatePayout: async (req, res) => {
    const adminId = getAdminId(req);
    const { payoutId } = res.locals.validatedParams as AdminPayoutIdParams;
    const input = req.body as UpdateSellerPayoutInput;
    const payout = await service.updateAdminPayout(adminId, payoutId, input);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message:
        input.action === "approve"
          ? "Payout approved. Funds remain reserved."
          : input.action === "reject"
            ? "Payout rejected and reserved funds released."
            : "Payout marked paid with transfer reference recorded.",
      data: { payout },
    });
  },

  reconcileEarnings: async (req, res) => {
    const adminId = getAdminId(req);
    const input = req.body as ReconcileSellerEarningsInput;
    const result = await service.reconcileCompletedEarnings(adminId, input);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      success: true,
      message: "Completed paid-order earnings reconciliation batch processed.",
      data: result,
    });
  },
});

export const adminPayoutControllers =
  createAdminPayoutControllers(sellerFinanceService);
