import type { RequestHandler } from "express";

import {
  loginUser,
  registerCustomer,
} from "../services/auth.service.js";
import { AppError } from "../utils/appError.js";
import type {
  LoginInput,
  RegisterInput,
} from "../validators/auth.validators.js";

import {
  createSessionToken,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
} from "../utils/authToken.js";

export const registerController: RequestHandler = async (
  req,
  res
) => {
  const input = req.body as RegisterInput;

  const user = await registerCustomer(input);

  res.status(201).json({
    success: true,
    message: "Customer account created successfully.",
    data: {
      user,
    },
  });
};

export const loginController: RequestHandler = async (
  req,
  res
) => {
  const input = req.body as LoginInput;

  const { user, sessionVersion } = await loginUser(input);

  const token = createSessionToken(
    user.id,
    sessionVersion
  );

  res.setHeader("Cache-Control", "no-store");

  res.cookie(
    SESSION_COOKIE_NAME,
    token,
    getSessionCookieOptions()
  );

  res.status(200).json({
    success: true,
    message: "Login successful.",
    data: {
      user,
    },
  });
};
export const meController: RequestHandler = (
  req,
  res
) => {
  const user = req.authUser;

  if (!user) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  res.setHeader("Cache-Control", "no-store");

  res.status(200).json({
    success: true,
    data: {
      user,
    },
  });
};