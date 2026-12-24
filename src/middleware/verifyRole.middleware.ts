import type { RequestHandler } from "express";

import type { UserRole } from "../models/user.model.js";
import { AppError } from "../utils/appError.js";

// Use after verifyToken so the role always comes from the current database user.
export const verifyRole = (
  ...allowedRoles: UserRole[]
): RequestHandler => {
  if (allowedRoles.length === 0) {
    throw new Error("At least one allowed role is required.");
  }

  return (req, _res, next) => {
    const user = req.authUser;

    if (!user) {
      next(new AppError(401, "Authentication required."));
      return;
    }

    if (!allowedRoles.includes(user.role)) {
      next(new AppError(403, "You do not have permission to perform this action."));
      return;
    }

    next();
  };
};
