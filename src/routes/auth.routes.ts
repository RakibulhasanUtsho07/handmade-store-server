import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import {
  loginController,
  googleLoginController,
  logoutController,
  meController,
  registerController,
} from "../controllers/auth.controller.js";
import { verifyToken } from "../middleware/verifyToken.middleware.js";
import { validateBody } from "../middleware/validateBody.middleware.js";

import {
  loginSchema,
  googleLoginSchema,
  registerSchema,
} from "../validators/auth.validators.js";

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

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many login attempts. Please try again later.",
  },
});

router.get(
  "/me",
  verifyToken,
  meController
);

router.post(
  "/logout",
  verifyToken,
  logoutController
);

router.post(
  "/register",
  registrationLimiter,
  validateBody(registerSchema),
  registerController
);

router.post(
  "/login",
  loginLimiter,
  validateBody(loginSchema),
  loginController
);

router.post(
  "/google",
  loginLimiter,
  validateBody(googleLoginSchema),
  googleLoginController
);

export default router;