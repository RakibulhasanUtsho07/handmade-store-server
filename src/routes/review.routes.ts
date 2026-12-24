import { Router } from "express";
import type { RequestHandler } from "express";

import {
  reviewControllers,
  type ReviewControllers,
} from "../controllers/review.controller.js";

import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { verifyRole } from "../middleware/verifyRole.middleware.js";

import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validateBody.middleware.js";

import {
  createReviewSchema,
  productReviewParamsSchema,
  reviewIdParamsSchema,
  reviewsQuerySchema,
  updateReviewSchema,
} from "../validators/review.validators.js";

export const createReviewRouter = (
  controllers: ReviewControllers = reviewControllers,
  authenticate: RequestHandler = verifyToken
) => {
  const router = Router();

  // Public, paginated reviews for a product.
  router.get(
    "/products/:productId/reviews",
    validateParams(productReviewParamsSchema),
    validateQuery(reviewsQuerySchema),
    controllers.listProductReviews
  );

  // Only authenticated customers may submit verified-purchase reviews.
  router.post(
    "/products/:productId/reviews",
    authenticate,
    verifyRole("customer"),
    validateParams(productReviewParamsSchema),
    validateBody(createReviewSchema),
    controllers.createProductReview
  );

  // Customers can edit only their own review.
  router.patch(
    "/reviews/:reviewId",
    authenticate,
    verifyRole("customer"),
    validateParams(reviewIdParamsSchema),
    validateBody(updateReviewSchema),
    controllers.updateReview
  );

  // Customers can delete only their own review.
  router.delete(
    "/reviews/:reviewId",
    authenticate,
    verifyRole("customer"),
    validateParams(reviewIdParamsSchema),
    controllers.deleteReview
  );

  return router;
};

export default createReviewRouter();
