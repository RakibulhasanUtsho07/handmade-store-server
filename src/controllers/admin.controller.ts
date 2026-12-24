import type { RequestHandler } from "express";

import type { AdminService } from "../services/admin.service.js";
import { adminService } from "../services/admin.service.js";

import { AppError } from "../utils/appError.js";

import type {
  AdminUserIdParams,
  AdminUsersQuery,
  UpdateUserBlockStatusInput,
  UpdateUserRoleInput,
} from "../validators/admin.validators.js";

export interface AdminControllers {
  listUsers: RequestHandler;
  updateUserRole: RequestHandler;
  updateUserBlockStatus: RequestHandler;
}

const getAdminId = (
  req: Parameters<RequestHandler>[0]
): string => {
  if (!req.authUser) {
    throw new AppError(
      401,
      "Authentication required."
    );
  }

  return req.authUser.id;
};

export const createAdminControllers = (
  service: AdminService
): AdminControllers => ({
  listUsers: async (_req, res) => {
    const query = res.locals.validatedQuery as AdminUsersQuery;

    const result = await service.listUsers(query);

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  updateUserRole: async (req, res) => {
    const actorId = getAdminId(req);

    const { userId } =
      res.locals.validatedParams as AdminUserIdParams;

    const input = req.body as UpdateUserRoleInput;

    const user = await service.updateUserRole(
      actorId,
      userId,
      input
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message:
        "User role updated successfully. Existing sessions have been revoked.",
      data: { user },
    });
  },

  updateUserBlockStatus: async (req, res) => {
    const actorId = getAdminId(req);

    const { userId } =
      res.locals.validatedParams as AdminUserIdParams;

    const input = req.body as UpdateUserBlockStatusInput;

    const user = await service.updateUserBlockStatus(
      actorId,
      userId,
      input
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      message: input.isBlocked
        ? "User blocked successfully. Existing sessions have been revoked."
        : "User unblocked successfully. Existing sessions have been revoked.",
      data: { user },
    });
  },
});

export const adminControllers =
  createAdminControllers(adminService);