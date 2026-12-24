import { compare, hash } from "bcryptjs";

import User, {
  type UserRole,
} from "../models/user.model.js";

import type {
  LoginInput,
  RegisterInput,
} from "../validators/auth.validators.js";

import { AppError } from "../utils/appError.js";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface LoginResult {
  user: PublicUser;
  sessionVersion: number;
}

interface SessionVersionUpdateResult {
  matchedCount: number;
}

type SessionVersionIncrementer = (
  userId: string
) => Promise<SessionVersionUpdateResult>;

const incrementSessionVersion: SessionVersionIncrementer = async (
  userId
) => {
  const result = await User.updateOne(
    { _id: userId },
    { $inc: { sessionVersion: 1 } }
  );

  return {
    matchedCount: result.matchedCount,
  };
};

export const createInvalidateUserSessions = (
  incrementVersion: SessionVersionIncrementer = incrementSessionVersion
) => {
  return async (userId: string): Promise<void> => {
    if (!userId) {
      throw new Error("User ID is required.");
    }

    const result = await incrementVersion(userId);

    if (result.matchedCount !== 1) {
      throw new AppError(
        401,
        "User account is no longer available."
      );
    }
  };
};

export const invalidateUserSessions =
  createInvalidateUserSessions();

const isDuplicateKeyError = (
  error: unknown
): boolean => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
};

const toPublicUser = (user: {
  _id: { toString(): string };
  name: string;
  email: string;
  role: UserRole;
}): PublicUser => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
});

export const registerCustomer = async (
  input: RegisterInput
): Promise<PublicUser> => {
  const email = input.email.toLowerCase().trim();

  await User.init();

  const existingUser = await User.exists({ email });

  if (existingUser) {
    throw new AppError(
      409,
      "An account with this email already exists."
    );
  }

  const passwordHash = await hash(
    input.password,
    12
  );

  try {
    const user = await User.create({
      name: input.name,
      email,
      passwordHash,
      role: "customer",
      isBlocked: false,
    });

    return toPublicUser(user);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        409,
        "An account with this email already exists."
      );
    }

    throw error;
  }
};

export const loginUser = async (
  input: LoginInput
): Promise<LoginResult> => {
  const email = input.email.toLowerCase().trim();

  // Explicitly select protected authentication fields.
  const user = await User.findOne({ email }).select(
    "+passwordHash +sessionVersion"
  );

  // Prevent account enumeration.
  if (!user || !user.passwordHash) {
    throw new AppError(
      401,
      "Invalid email or password."
    );
  }

  const passwordMatches = await compare(
    input.password,
    user.passwordHash
  );

  if (!passwordMatches) {
    throw new AppError(
      401,
      "Invalid email or password."
    );
  }

  if (user.isBlocked) {
    throw new AppError(
      403,
      "Your account has been blocked."
    );
  }

  return {
    user: toPublicUser(user),
    sessionVersion: user.sessionVersion ?? 0,
  };
};