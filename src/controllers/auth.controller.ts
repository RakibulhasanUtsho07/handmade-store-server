import type { RequestHandler } from "express";

import { registerCustomer } from "../services/auth.service.js";

import type { RegisterInput } from "../validators/auth.validators.js";

export const registerController: RequestHandler = async (
  req,
  res
) => {
  const input = req.body as RegisterInput;

  const user = await registerCustomer(input);

  res.status(201).json({
    success: true,

    message: "Customer account created successfully.",

    data: {
      user,
    },
  });
};