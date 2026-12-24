import jwt, {
  type JwtPayload,
} from "jsonwebtoken";

import type { CookieOptions } from "express";

import { env } from "../config/env.js";
import { AppError } from "./appError.js";

export const SESSION_TOKEN_TTL_SECONDS =
  7 * 24 * 60 * 60;

export const SESSION_COOKIE_NAME =
  "handmade_store_session";

const JWT_ISSUER = "handmade-store-api";
const JWT_AUDIENCE = "handmade-store-client";

export interface SessionTokenClaims {
  userId: string;
  sessionVersion: number;
}

export const createSessionToken = (
  userId: string,
  sessionVersion = 0
): string => {
  if (!userId) {
    throw new Error("User ID is required.");
  }

  if (
    !Number.isSafeInteger(sessionVersion) ||
    sessionVersion < 0
  ) {
    throw new Error("Invalid session version.");
  }

  return jwt.sign(
    { sv: sessionVersion },
    env.JWT_SECRET,
    {
      algorithm: "HS256",
      subject: userId,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: SESSION_TOKEN_TTL_SECONDS,
    }
  );
};

export const verifySessionToken = (
  token: string
): SessionTokenClaims => {
  let payload: string | JwtPayload;

  try {
    payload = jwt.verify(
      token,
      env.JWT_SECRET,
      {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      }
    );
  } catch {
    throw new AppError(
      401,
      "Invalid or expired authentication session."
    );
  }

  if (
    typeof payload === "string" ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    typeof payload.sv !== "number" ||
    !Number.isSafeInteger(payload.sv) ||
    payload.sv < 0
  ) {
    throw new AppError(
      401,
      "Invalid authentication session."
    );
  }

  return {
    userId: payload.sub,
    sessionVersion: payload.sv,
  };
};

export const getSessionCookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: SESSION_TOKEN_TTL_SECONDS * 1000,
});
// Use the same cookie scope and security attributes when expiring the cookie.
// Do not include maxAge here: a positive Max-Age could prevent cookie deletion.
export const getClearSessionCookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
});
