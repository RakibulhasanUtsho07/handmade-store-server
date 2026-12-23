import type { RequestHandler } from "express";
import { z } from "zod";

import { AppError } from "../utils/appError.js";

export const validateBody = (
  schema: z.ZodType
): RequestHandler => {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const message = result.error.issues
        .map((issue) => {
          const field = issue.path.join(".");
          return `${field || "body"}: ${issue.message}`;
        })
        .join("; ");

      return next(new AppError(400, message));
    }

    req.body = result.data;

    next();
  };
};