import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import { registerController } from "../controllers/auth.controller.js";

import { validateBody } from "../middleware/validateBody.middleware.js";

import { registerSchema } from "../validators/auth.validators.js";

const router = Router();

const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: 10,

  standardHeaders: true,

  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many registration attempts. Please try again later.",
  },
});

router.post(
  "/register",
  registrationLimiter,
  validateBody(registerSchema),
  registerController
);

export default router;