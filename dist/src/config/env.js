import "dotenv/config";
import { z } from "zod";
const envSchema = z.object({
    NODE_ENV: z
        .enum(["development", "test", "production"])
        .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    CLIENT_URL: z.string().url().default("http://localhost:3000"),
    MONGODB_URI: z.string().trim().min(1),
    JWT_SECRET: z.string().min(32),
});
const result = envSchema.safeParse(process.env);
if (!result.success) {
    console.error("Environment validation failed:", result.error.issues);
    throw new Error("Invalid environment configuration.");
}
export const env = result.data;
//# sourceMappingURL=env.js.map