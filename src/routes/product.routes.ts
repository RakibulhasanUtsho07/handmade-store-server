import { Router } from "express";
import type { RequestHandler } from "express";

import {
  productControllers,
  type ProductControllers,
} from "../controllers/product.controller.js";

import {
  verifyToken,
} from "../middleware/verifyToken.middleware.js";

import {
  verifyRole,
} from "../middleware/verifyRole.middleware.js";

import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validateBody.middleware.js";

import {
  createProductSchema,
  productIdParamsSchema,
  productsQuerySchema,
  updateProductSchema,
} from "../validators/product.validators.js";

export const createProductRouter = (
  controllers: ProductControllers = productControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  // Public product listing.
  router.get(
    "/",
    validateQuery(productsQuerySchema),
    controllers.listProducts
  );

  // Authenticated sellers can list only products owned by their account.
  router.get(
    "/mine",
    authenticate,
    verifyRole("seller"),
    validateQuery(productsQuerySchema),
    controllers.listMyProducts ?? controllers.listProducts
  );

  // Public product details.
  router.get(
    "/:productId",
    validateParams(productIdParamsSchema),
    controllers.getProduct
  );

  // Only authenticated sellers can create products.
  router.post(
    "/",
    authenticate,
    verifyRole("seller"),
    validateBody(createProductSchema),
    controllers.createProduct
  );

  // Only the owning seller can update a product.
  router.patch(
    "/:productId",
    authenticate,
    verifyRole("seller"),
    validateParams(productIdParamsSchema),
    validateBody(updateProductSchema),
    controllers.updateProduct
  );

  // Only the owning seller can delete a product.
  router.delete(
    "/:productId",
    authenticate,
    verifyRole("seller"),
    validateParams(productIdParamsSchema),
    controllers.deleteProduct
  );

  return router;
};

export default createProductRouter();