import type {
  Request,
  RequestHandler,
} from "express";

import {
  reviewService,
  type ReviewService,
} from "../services/review.service.js";

import { AppError } from "../utils/appError.js";

import type {
  CreateReviewInput,
  ProductReviewParams,
  ReviewIdParams,
  ReviewsQuery,
  UpdateReviewInput,
} from "../validators/review.validators.js";

export interface ReviewControllers {
  listProductReviews: RequestHandler;
  createProductReview: RequestHandler;
  updateReview: RequestHandler;
  deleteReview: RequestHandler;
}

const getCustomerId = (req: Request): string => {
  if (!req.authUser) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  if (req.authUser.role !== "customer") {
    throw new AppError(
      403,
      "Only customers can manage product reviews."
    );
  }

  return req.authUser.id;
};

export const createReviewControllers = (
  service: ReviewService
): ReviewControllers => ({
  listProductReviews: async (_req, res) => {
    const { productId } =
      res.locals.validatedParams as ProductReviewParams;

    const query =
      res.locals.validatedQuery as ReviewsQuery;

    const result = await service.listProductReviews(
      productId,
      query
    );

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  createProductReview: async (req, res) => {
    const customerId = getCustomerId(req);

    const { productId } =
      res.locals.validatedParams as ProductReviewParams;

    const input = req.body as CreateReviewInput;

    const review = await service.createProductReview(
      customerId,
      productId,
      input
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(201).json({
      success: true,
      message: "Product review created successfully.",
      data: {
        review,
      },
    });
  },

  updateReview: async (req, res) => {
    const customerId = getCustomerId(req);

    const { reviewId } =
      res.locals.validatedParams as ReviewIdParams;

    const input = req.body as UpdateReviewInput;

    const review = await service.updateReview(
      customerId,
      reviewId,
      input
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message: "Product review updated successfully.",
      data: {
        review,
      },
    });
  },

  deleteReview: async (req, res) => {
    const customerId = getCustomerId(req);

    const { reviewId } =
      res.locals.validatedParams as ReviewIdParams;

    await service.deleteReview(
      customerId,
      reviewId
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message: "Product review deleted successfully.",
    });
  },
});

export const reviewControllers =
  createReviewControllers(reviewService);
