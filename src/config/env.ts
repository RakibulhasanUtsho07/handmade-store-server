import "dotenv/config";
import { z } from "zod";

const optionalSslCredential = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === ""
      ? undefined
      : value,
  z.string().trim().min(1).max(30).optional()
);

const optionalGoogleClientId = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === ""
      ? undefined
      : value,
  z.string().trim().min(1).max(512).optional()
);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),

    PORT: z.coerce.number().int().min(1).max(65535).default(5000),

    CLIENT_URL: z
      .string()
      .url()
      .default("http://localhost:3000"),

    SERVER_URL: z
      .string()
      .url()
      .default("http://localhost:5000"),

    MONGODB_URI: z.string().trim().min(1),

    JWT_SECRET: z.string().min(32),

    PAYOUT_ENCRYPTION_KEY: z.string().min(32).optional(),

    GOOGLE_CLIENT_ID: optionalGoogleClientId,

    SSLC_STORE_ID: optionalSslCredential,

    SSLC_STORE_PASSWORD: optionalSslCredential,

    SSLC_IS_SANDBOX: z
      .enum(["true", "false"])
      .default("true")
      .transform((value) => value === "true"),
  })
  .superRefine((value, context) => {
    const hasStoreId = Boolean(value.SSLC_STORE_ID);
    const hasStorePassword = Boolean(value.SSLC_STORE_PASSWORD);

    if (hasStoreId !== hasStorePassword) {
      context.addIssue({
        code: "custom",
        path: ["SSLC_STORE_PASSWORD"],
        message:
          "SSLCommerz Store ID and Store Password must be configured together.",
      });
    }
  });

const result = envSchema.safeParse(process.env);

if (!result.success) {
  console.error(
    "Environment validation failed:",
    result.error.issues
  );

  throw new Error("Invalid environment configuration.");
}

export const env = result.data;