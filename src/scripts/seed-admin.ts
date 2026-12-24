import "dotenv/config";

import mongoose from "mongoose";
import { hash } from "bcryptjs";
import { z } from "zod";

import { connectDB } from "../config/db.js";
import User from "../models/user.model.js";

const seedAdminSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z
    .string()
    .min(12)
    .max(72)
    .refine(
      (value) => Buffer.byteLength(value, "utf8") <= 72,
      "Password must not exceed 72 UTF-8 bytes."
    ),
});

const LOCK_ID = new mongoose.Types.ObjectId(
  "000000000000000000000001"
);

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

const main = async (): Promise<void> => {
  let lockAcquired = false;

  try {
    const credentials = seedAdminSchema.safeParse({
      name: process.env.ADMIN_NAME,
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    });

    if (!credentials.success) {
      const issues = credentials.error.issues
        .map((issue) => {
          return `${issue.path.join(".")}: ${issue.message}`;
        })
        .join("\n");

      throw new Error(
        `Invalid Admin seed configuration:\n${issues}`
      );
    }

    const connected = await connectDB();

    if (!connected) {
      throw new Error(
        "MongoDB connection is required for Admin seeding."
      );
    }

    await User.init();

    const lockCollection =
      mongoose.connection.collection("system_locks");

    try {
      await lockCollection.insertOne({
        _id: LOCK_ID,
        createdAt: new Date(),
      });

      lockAcquired = true;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const existingAdmin = await User.exists({
          role: "admin",
        });

        if (existingAdmin) {
          console.log(
            "An Admin account already exists. No changes made."
          );
          return;
        }

        throw new Error(
          "Admin bootstrap is already running or a previous run left a stale lock. Check system_locks before retrying."
        );
      }

      throw error;
    }

    const existingAdmin = await User.exists({
      role: "admin",
    });

    if (existingAdmin) {
      console.log(
        "An Admin account already exists. No changes made."
      );
      return;
    }

    const existingEmail = await User.exists({
      email: credentials.data.email,
    });

    if (existingEmail) {
      throw new Error(
        "The configured Admin email is already used by another account. No account was changed."
      );
    }

    const passwordHash = await hash(
      credentials.data.password,
      12
    );

    await User.create({
      name: credentials.data.name,
      email: credentials.data.email,
      passwordHash,
      role: "admin",
      isBlocked: false,
      sessionVersion: 0,
    });

    console.log(
      `Initial Admin account created: ${credentials.data.email}`
    );
  } catch (error) {
    console.error(
      "Admin seed failed:",
      error instanceof Error
        ? error.message
        : "Unknown error."
    );

    process.exitCode = 1;
  } finally {
    if (lockAcquired && mongoose.connection.readyState === 1) {
      try {
        await mongoose.connection
          .collection("system_locks")
          .deleteOne({ _id: LOCK_ID });
      } catch (error) {
        console.error(
          "Could not release Admin bootstrap lock:",
          error
        );

        process.exitCode = 1;
      }
    }

    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
};

void main();