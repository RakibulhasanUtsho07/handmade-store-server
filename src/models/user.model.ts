import { Schema, model } from "mongoose";

export const USER_ROLES = [
  "customer",
  "seller",
  "admin",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export interface UserRecord {
  name: string;
  email: string;
  passwordHash?: string;
  googleId?: string;
  role: UserRole;
  isBlocked: boolean;
  sessionVersion?: number;
}

const userSchema = new Schema<UserRecord>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },

    passwordHash: {
      type: String,
      select: false,
    },

    googleId: {
      type: String,
      unique: true,
      sparse: true,
      default: undefined,
      select: false,
    },

    role: {
      type: String,
      enum: [...USER_ROLES],
      default: "customer",
      required: true,
    },

    isBlocked: {
      type: Boolean,
      default: false,
      required: true,
    },

    sessionVersion: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

const User = model<UserRecord>("User", userSchema);

export default User;