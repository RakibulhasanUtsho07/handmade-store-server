import type { RequestHandler } from "express";
import { z } from "zod";

import { AppError } from "../utils/appError.js";

const formatIssues = (
  issues: z.ZodIssue[],
  source: "body" | "query" | "params"
): string => {
  return issues
    .map((issue) => {
      const field = issue.path.join(".");
      return `${field || source}: ${issue.message}`;
    })
    .join("; ");
};

export const validateBody = (
  schema: z.ZodType
): RequestHandler => {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      return next(
        new AppError(
          400,
          formatIssues(result.error.issues, "body")
        )
      );
    }

    req.body = result.data;

    next();
  };
};

export const validateQuery = (
  schema: z.ZodType
): RequestHandler => {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      return next(
        new AppError(
          400,
          formatIssues(result.error.issues, "query")
        )
      );
    }

    res.locals.validatedQuery = result.data;

    next();
  };
};

export const validateParams = (
  schema: z.ZodType
): RequestHandler => {
  return (req, res, next) => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      return next(
        new AppError(
          400,
          formatIssues(result.error.issues, "params")
        )
      );
    }

    res.locals.validatedParams = result.data;

    next();
  };
};