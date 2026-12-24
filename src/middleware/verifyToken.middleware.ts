import type { RequestHandler } from "express";

import User, {
  type UserRole,
} from "../models/user.model.js";

import {
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "../utils/authToken.js";

import { AppError } from "../utils/appError.js";

interface SessionUser {
  _id: {
    toString(): string;
  };
  name: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
  sessionVersion?: number;
}

type SessionUserLookup = (
  userId: string
) => Promise<SessionUser | null>;

const findSessionUser: SessionUserLookup = async (
  userId
) => {
  return User.findById(userId).select("+sessionVersion");
};

export const createVerifyTokenMiddleware = (
  findUser: SessionUserLookup = findSessionUser
): RequestHandler => {
  return async (req, res, next) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME];

    if (typeof token !== "string" || !token) {
      throw new AppError(
        401,
        "Authentication required."
      );
    }

    const claims = verifySessionToken(token);

    const user = await findUser(claims.userId);

    if (!user) {
      throw new AppError(
        401,
        "Authentication session is no longer valid. Please log in again."
      );
    }

    if (user.isBlocked) {
      throw new AppError(
        403,
        "Your account has been blocked."
      );
    }

    const currentSessionVersion =
      user.sessionVersion ?? 0;

    if (
      !Number.isSafeInteger(currentSessionVersion) ||
      currentSessionVersion < 0 ||
      currentSessionVersion !== claims.sessionVersion
    ) {
      throw new AppError(
        401,
        "Your session is no longer valid. Please log in again."
      );
    }

    // Always use the latest user data from MongoDB.
    req.authUser = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
    };

    res.setHeader("Cache-Control", "no-store");

    next();
  };
};

export const verifyToken =
  createVerifyTokenMiddleware();