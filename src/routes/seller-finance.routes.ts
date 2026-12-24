import { Router } from "express";
import type { RequestHandler } from "express";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import { validateBody, validateQuery } from "../middleware/validateBody.middleware.js";
import {
  createSellerPayoutSchema,
  sellerLedgerQuerySchema,
  sellerPayoutsQuerySchema,
} from "../validators/seller-finance.validators.js";
import {
  sellerFinanceControllers,
  type SellerFinanceControllers,
} from "../controllers/seller-finance.controller.js";

export const createSellerFinanceRouter = (
  controllers: SellerFinanceControllers = sellerFinanceControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  router.get(
    "/me/earnings",
    authenticate,
    verifyRole("seller"),
    controllers.getEarnings
  );
  router.get(
    "/me/ledger",
    authenticate,
    verifyRole("seller"),
    validateQuery(sellerLedgerQuerySchema),
    controllers.listLedger
  );
  router.get(
    "/me/payouts",
    authenticate,
    verifyRole("seller"),
    validateQuery(sellerPayoutsQuerySchema),
    controllers.listPayouts
  );
  router.post(
    "/me/payouts",
    authenticate,
    verifyRole("seller"),
    validateBody(createSellerPayoutSchema),
    controllers.createPayout
  );

  return router;
};

export default createSellerFinanceRouter();
