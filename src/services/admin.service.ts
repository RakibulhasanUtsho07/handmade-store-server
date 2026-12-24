import User, {
  type UserRole,
} from "../models/user.model.js";

import { AppError } from "../utils/appError.js";

import type {
  AdminUsersQuery,
  UpdateUserBlockStatusInput,
  UpdateUserRoleInput,
} from "../validators/admin.validators.js";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
}

export interface AdminUsersResult {
  users: AdminUser[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export type AdminManagedRole =
  UpdateUserRoleInput["role"];

export interface AdminUserRepository {
  listUsers(query: AdminUsersQuery): Promise<{
    users: AdminUser[];
    total: number;
  }>;

  updateUserRole(
    userId: string,
    role: AdminManagedRole
  ): Promise<AdminUser | null>;

  updateUserBlockStatus(
    userId: string,
    isBlocked: boolean
  ): Promise<AdminUser | null>;
}

const toAdminUser = (user: {
  _id: { toString(): string };
  name: string;
  email: string;
  role: UserRole;
  isBlocked: boolean;
}): AdminUser => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
  isBlocked: user.isBlocked,
});

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const adminUserRepository: AdminUserRepository = {
  async listUsers(query) {
    const filter = {
      ...(query.role
        ? { role: query.role }
        : {}),

      ...(query.isBlocked !== undefined
        ? { isBlocked: query.isBlocked }
        : {}),

      ...(query.search
        ? {
            $or: [
              {
                name: new RegExp(
                  escapeRegExp(query.search),
                  "i"
                ),
              },
              {
                email: new RegExp(
                  escapeRegExp(query.search),
                  "i"
                ),
              },
            ],
          }
        : {}),
    };

    const [documents, total] = await Promise.all([
      User.find(filter)
        .select("name email role isBlocked")
        .sort({ createdAt: -1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),

      User.countDocuments(filter),
    ]);

    return {
      users: documents.map(toAdminUser),
      total,
    };
  },

  async updateUserRole(userId, role) {
    const user = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          role,
        },
        $inc: {
          sessionVersion: 1,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      }
    ).select("name email role isBlocked");

    return user ? toAdminUser(user) : null;
  },

  async updateUserBlockStatus(userId, isBlocked) {
    const user = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          isBlocked,
        },
        $inc: {
          sessionVersion: 1,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      }
    ).select("name email role isBlocked");

    return user ? toAdminUser(user) : null;
  },
};

export interface AdminService {
  listUsers(
    query: AdminUsersQuery
  ): Promise<AdminUsersResult>;

  updateUserRole(
    actorId: string,
    targetUserId: string,
    input: UpdateUserRoleInput
  ): Promise<AdminUser>;

  updateUserBlockStatus(
    actorId: string,
    targetUserId: string,
    input: UpdateUserBlockStatusInput
  ): Promise<AdminUser>;
}

export const createAdminService = (
  repository: AdminUserRepository = adminUserRepository
): AdminService => ({
  async listUsers(query) {
    const { users, total } =
      await repository.listUsers(query);

    return {
      users,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async updateUserRole(
    actorId,
    targetUserId,
    input
  ) {
    if (
      actorId.toLowerCase() ===
      targetUserId.toLowerCase()
    ) {
      throw new AppError(
        403,
        "You cannot change your own role."
      );
    }

    const user = await repository.updateUserRole(
      targetUserId,
      input.role
    );

    if (!user) {
      throw new AppError(
        404,
        "User not found."
      );
    }

    return user;
  },

  async updateUserBlockStatus(
    actorId,
    targetUserId,
    input
  ) {
    if (
      actorId.toLowerCase() ===
        targetUserId.toLowerCase() &&
      input.isBlocked
    ) {
      throw new AppError(
        403,
        "You cannot block your own account."
      );
    }

    const user =
      await repository.updateUserBlockStatus(
        targetUserId,
        input.isBlocked
      );

    if (!user) {
      throw new AppError(
        404,
        "User not found."
      );
    }

    return user;
  },
});

export const adminService = createAdminService();