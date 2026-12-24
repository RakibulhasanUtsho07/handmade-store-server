import { Router } from "express";
import type { RequestHandler } from "express";

import {
  cartControllers,
  type CartControllers,
} from "../controllers/cart.controller.js";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";
import {
  validateBody,
  validateParams,
} from "../middleware/validateBody.middleware.js";
import {
  addCartItemSchema,
  cartCheckoutSchema,
  cartProductParamsSchema,
  updateCartItemSchema,
} from "../validators/cart.validators.js";

export const createCartRouter = (
  controllers: CartControllers = cartControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  router.use(authenticate, verifyRole("customer"));

  router.get("/", controllers.getCart);

  router.post(
    "/items",
    validateBody(addCartItemSchema),
    controllers.addItem
  );

  router.patch(
    "/items/:productId",
    validateParams(cartProductParamsSchema),
    validateBody(updateCartItemSchema),
    controllers.updateItem
  );

  router.delete(
    "/items/:productId",
    validateParams(cartProductParamsSchema),
    controllers.removeItem
  );

  router.delete("/", controllers.clearCart);

  router.post(
    "/checkout",
    validateBody(cartCheckoutSchema),
    controllers.checkout
  );

  return router;
};

export default createCartRouter();
