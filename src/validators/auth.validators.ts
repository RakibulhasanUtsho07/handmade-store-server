import { z } from "zod";

const passwordSchema = z
  .string()
  .min(8)
  .max(72)
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= 72,
    "Password must not exceed 72 UTF-8 bytes"
  );

export const registerSchema = z
  .object({
    name: z.string().trim().min(2).max(80),

    email: z
      .string()
      .trim()
      .toLowerCase()
      .email()
      .max(254),

    password: passwordSchema,
  })
  .strict();

export const loginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email()
      .max(254),

    password: passwordSchema,
  })
  .strict();

export type RegisterInput = z.infer<
  typeof registerSchema
>;

export type LoginInput = z.infer<
  typeof loginSchema
>;

export const googleLoginSchema = z
  .object({
    idToken: z.string().trim().min(20).max(8192),
  })
  .strict();

export type GoogleLoginInput = z.infer<
  typeof googleLoginSchema
>;
