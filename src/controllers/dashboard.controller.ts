import type { RequestHandler } from "express";

import {
  dashboardStatsService,
  type DashboardStats,
} from "../services/dashboard.service.js";
import type { UserRole } from "../models/user.model.js";
import { AppError } from "../utils/appError.js";
import type { DashboardQuery } from "../validators/dashboard.validators.js";

export interface DashboardService {
  getStats(
    actor: { id: string; role: UserRole },
    query: DashboardQuery
  ): Promise<DashboardStats>;
}

export interface DashboardControllers {
  getStats: RequestHandler;
}

export const createDashboardControllers = (
  service: DashboardService = dashboardStatsService
): DashboardControllers => ({
  getStats: async (req, res) => {
    const user = req.authUser;

    if (!user) {
      throw new AppError(401, "Authentication required.");
    }

    const query = res.locals.validatedQuery as DashboardQuery;

    const stats = await service.getStats(
      {
        id: user.id,
        role: user.role,
      },
      query
    );

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: { stats },
    });
  },
});

export const dashboardControllers =
  createDashboardControllers();
