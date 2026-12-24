import { Router } from "express";
import type { RequestHandler } from "express";

import {
  sellerStorefrontControllers,
  type SellerStorefrontControllers,
} from "../controllers/seller-storefront.controller.js";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validateBody.middleware.js";
import {
  sellerSlugParamsSchema,
  storefrontProductsQuerySchema,
  updateStorefrontSchema,
} from "../validators/seller-storefront.validators.js";

export const createSellerStorefrontRouter = (
  controllers: SellerStorefrontControllers = sellerStorefrontControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  router.get(
    "/me/storefront",
    authenticate,
    verifyRole("seller"),
    controllers.getMyStorefront
  );

  router.patch(
    "/me/storefront",
    authenticate,
    verifyRole("seller"),
    validateBody(updateStorefrontSchema),
    controllers.updateMyStorefront
  );

  router.get(
    "/:slug",
    validateParams(sellerSlugParamsSchema),
    validateQuery(storefrontProductsQuerySchema),
    controllers.getPublicStorefront
  );

  return router;
};

export default createSellerStorefrontRouter();
