import mongoose from "mongoose";
import { env } from "./env.js";

const databaseStates: Record<number, string> = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

export const getDatabaseStatus = (): string => {
  return databaseStates[mongoose.connection.readyState] ?? "unknown";
};

let connectionPromise: Promise<boolean> | null = null;

export const connectDB = async (): Promise<boolean> => {
  if (!env.MONGODB_URI) {
    if (env.NODE_ENV === "production") {
      throw new Error("MONGODB_URI is required in production.");
    }

    console.warn("MongoDB is not configured yet.");
    return false;
  }

  if (mongoose.connection.readyState === 1) return true;
  if (connectionPromise) return connectionPromise;

  connectionPromise = mongoose
    .connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
    })
    .then(() => {
      console.log("MongoDB connected successfully.");
      return true;
    })
    .finally(() => {
      connectionPromise = null;
    });

  return connectionPromise;
};