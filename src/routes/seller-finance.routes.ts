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

  router.use(authenticate, verifyRole("seller"));

  router.get("/me/earnings", controllers.getEarnings);
  router.get("/me/ledger", validateQuery(sellerLedgerQuerySchema), controllers.listLedger);
  router.get("/me/payouts", validateQuery(sellerPayoutsQuerySchema), controllers.listPayouts);
  router.post("/me/payouts", validateBody(createSellerPayoutSchema), controllers.createPayout);

  return router;
};

export default createSellerFinanceRouter();
