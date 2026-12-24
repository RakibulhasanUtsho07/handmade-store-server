import type { RequestHandler } from "express";

import {
  invalidateUserSessions,
  loginUser,
  registerCustomer,
} from "../services/auth.service.js";
import { AppError } from "../utils/appError.js";
import { googleLoginUser } from "../services/google-auth.service.js";
import type {
  LoginInput,
  RegisterInput,
  GoogleLoginInput,
} from "../validators/auth.validators.js";

import {
  createSessionToken,
  getClearSessionCookieOptions,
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
// The version increment revokes every active session for this account.
// The current browser cookie is then explicitly expired.
export const createLogoutController = (
  invalidateSessions: typeof invalidateUserSessions = invalidateUserSessions
): RequestHandler => {
  return async (req, res) => {
    const user = req.authUser;

    if (!user) {
      throw new AppError(
        401,
        "Authentication required."
      );
    }

    await invalidateSessions(user.id);

    res.clearCookie(
      SESSION_COOKIE_NAME,
      getClearSessionCookieOptions()
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message: "Logged out successfully. All active sessions have been revoked.",
    });
  };
};

export const logoutController = createLogoutController();


export const createGoogleLoginController = (
  login: typeof googleLoginUser = googleLoginUser
): RequestHandler => {
  return async (req, res) => {
    const input = req.body as GoogleLoginInput;
    const { user, sessionVersion } = await login(input.idToken);

    const token = createSessionToken(user.id, sessionVersion);

    res.setHeader("Cache-Control", "no-store");
    res.cookie(
      SESSION_COOKIE_NAME,
      token,
      getSessionCookieOptions()
    );

    res.status(200).json({
      success: true,
      message: "Google sign-in successful.",
      data: { user },
    });
  };
};

export const googleLoginController = createGoogleLoginController();
