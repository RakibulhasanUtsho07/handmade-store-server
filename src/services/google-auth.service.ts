import { OAuth2Client, type TokenPayload } from "google-auth-library";

import User, { type UserRole } from "../models/user.model.js";
import { env } from "../config/env.js";
import type { LoginResult, PublicUser } from "./auth.service.js";
import { AppError } from "../utils/appError.js";

export interface GoogleIdentity {
  subject: string;
  email: string;
  name: string;
}

interface GoogleUserRecord {
  _id: { toString(): string };
  name: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
  sessionVersion?: number;
  googleId?: string;
}

export interface GoogleAuthRepository {
  findByGoogleId(googleId: string): Promise<GoogleUserRecord | null>;
  findByEmail(email: string): Promise<GoogleUserRecord | null>;
  linkGoogleId(userId: string, googleId: string): Promise<GoogleUserRecord | null>;
  createCustomer(identity: GoogleIdentity): Promise<GoogleUserRecord>;
}

interface GoogleLoginDependencies {
  verifyIdentity(idToken: string): Promise<GoogleIdentity>;
  repository: GoogleAuthRepository;
}

const googleOAuthClient = new OAuth2Client();

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

/**
 * The Google ID token is verified by Google's public keys and the configured
 * OAuth audience before any identity claims are trusted.
 */
export const parseGoogleIdentity = (
  payload: TokenPayload | undefined
): GoogleIdentity => {
  if (
    !payload ||
    typeof payload.sub !== "string" ||
    payload.sub.length < 1 ||
    typeof payload.email !== "string" ||
    payload.email_verified !== true
  ) {
    throw new AppError(
      401,
      "Google account must provide a verified email address."
    );
  }

  const email = payload.email.trim().toLowerCase();

  if (
    email.length < 3 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new AppError(401, "Google identity token contains an invalid email.");
  }

  const suppliedName =
    typeof payload.name === "string"
      ? payload.name.trim().slice(0, 80)
      : "";

  return {
    subject: payload.sub,
    email,
    name: suppliedName.length >= 2 ? suppliedName : "Google Customer",
  };
};

type GoogleTokenVerification = (
  idToken: string,
  audience: string
) => Promise<TokenPayload | undefined>;

export const createGoogleIdentityVerifier = (
  clientId: string | undefined,
  verifyToken: GoogleTokenVerification
) => {
  return async (idToken: string): Promise<GoogleIdentity> => {
    if (!clientId) {
      throw new AppError(
        503,
        "Google sign-in is not configured on this server."
      );
    }

    try {
      const payload = await verifyToken(idToken, clientId);
      return parseGoogleIdentity(payload);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw new AppError(
        401,
        "Google identity token is invalid or expired."
      );
    }
  };
};

const verifyGoogleIdentity = createGoogleIdentityVerifier(
  env.GOOGLE_CLIENT_ID,
  async (idToken, audience) => {
    const ticket = await googleOAuthClient.verifyIdToken({
      idToken,
      audience,
    });

    return ticket.getPayload();
  }
);

const googleAuthRepository: GoogleAuthRepository = {
  findByGoogleId: async (googleId) =>
    User.findOne({ googleId }).select("+googleId +sessionVersion"),

  findByEmail: async (email) =>
    User.findOne({ email }).select("+googleId +sessionVersion"),

  linkGoogleId: async (userId, googleId) =>
    User.findOneAndUpdate(
      {
        _id: userId,
        $or: [
          { googleId: { $exists: false } },
          { googleId: null },
          { googleId },
        ],
      },
      { $set: { googleId } },
      {
        new: true,
        runValidators: true,
      }
    ).select("+googleId +sessionVersion"),

  createCustomer: async (identity) =>
    User.create({
      name: identity.name,
      email: identity.email,
      googleId: identity.subject,
      role: "customer",
      isBlocked: false,
    }),
};

const toPublicUser = (user: GoogleUserRecord): PublicUser => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
});

/**
 * Existing accounts are linked only when Google has cryptographically
 * verified the same email address. Existing roles and account status remain
 * unchanged; newly created Google accounts are always customers.
 */
export const createGoogleLoginService = ({
  verifyIdentity,
  repository,
}: GoogleLoginDependencies) => {
  return async (idToken: string): Promise<LoginResult> => {
    if (typeof idToken !== "string" || !idToken.trim()) {
      throw new AppError(400, "Google identity token is required.");
    }

    const identity = await verifyIdentity(idToken);

    let user = await repository.findByGoogleId(identity.subject);

    if (!user) {
      const emailUser = await repository.findByEmail(identity.email);

      if (emailUser) {
        if (emailUser.isBlocked) {
          throw new AppError(403, "Your account has been blocked.");
        }

        if (
          emailUser.googleId &&
          emailUser.googleId !== identity.subject
        ) {
          throw new AppError(
            409,
            "This email is already linked to a different Google account."
          );
        }

        try {
          user = await repository.linkGoogleId(
            emailUser._id.toString(),
            identity.subject
          );
        } catch (error) {
          if (!isDuplicateKeyError(error)) {
            throw error;
          }

          user = await repository.findByGoogleId(identity.subject);

          if (!user) {
            throw new AppError(
              409,
              "This Google account could not be linked to the existing account."
            );
          }
        }

        // Another simultaneous login may have linked this Google subject.
        if (!user) {
          user = await repository.findByGoogleId(identity.subject);
        }

        if (!user) {
          throw new AppError(
            409,
            "This account changed while Google sign-in was being completed. Please try again."
          );
        }
      } else {
        try {
          user = await repository.createCustomer(identity);
        } catch (error) {
          if (!isDuplicateKeyError(error)) {
            throw error;
          }

          // Resolve a concurrent first sign-in for the same Google account.
          user = await repository.findByGoogleId(identity.subject);

          if (!user) {
            throw new AppError(
              409,
              "An account with this email already exists. Sign in with that account first."
            );
          }
        }
      }
    }

    if (user.isBlocked) {
      throw new AppError(403, "Your account has been blocked.");
    }

    return {
      user: toPublicUser(user),
      sessionVersion: user.sessionVersion ?? 0,
    };
  };
};

export const googleLoginUser = createGoogleLoginService({
  verifyIdentity: verifyGoogleIdentity,
  repository: googleAuthRepository,
});
