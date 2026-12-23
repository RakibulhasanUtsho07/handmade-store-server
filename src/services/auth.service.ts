import { hash } from "bcryptjs";

import User, {
  type UserRole,
} from "../models/user.model.js";

import type {
  RegisterInput,
} from "../validators/auth.validators.js";

import { AppError } from "../utils/appError.js";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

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

export const registerCustomer = async (
  input: RegisterInput
): Promise<PublicUser> => {
  const email = input.email.toLowerCase().trim();

  // Ensure unique database indexes are initialized.
  await User.init();

  const existingUser = await User.exists({ email });

  if (existingUser) {
    throw new AppError(
      409,
      "An account with this email already exists."
    );
  }

  // Hash password before saving.
  const passwordHash = await hash(input.password, 12);

  try {
    const user = await User.create({
      name: input.name,
      email,
      passwordHash,
      role: "customer",
      isBlocked: false,
    });

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
    };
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