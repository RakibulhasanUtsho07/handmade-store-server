import { Types } from "mongoose";

import Order, {
  type OrderStatus,
  type PaymentStatus,
} from "../models/order.model.js";
import Product from "../models/product.model.js";
import User from "../models/user.model.js";
import type { UserRole } from "../models/user.model.js";
import { AppError } from "../utils/appError.js";
import type { DashboardPeriod } from "../validators/dashboard.validators.js";

const PERIOD_DAYS: Record<DashboardPeriod, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

export interface DashboardActor {
  id: string;
  role: UserRole;
}

export interface DashboardQuery {
  period: DashboardPeriod;
}

export interface DashboardTrendPoint {
  date: string;
  paidOrders: number;
  revenue: number;
}

export interface DashboardTopProduct {
  productId: string;
  name: string;
  unitsSold: number;
  revenue: number;
}

export interface DashboardStats {
  role: UserRole;
  period: DashboardPeriod;
  generatedAt: Date;
  orders: {
    total: number;
    byStatus: Record<OrderStatus, number>;
  };
  payments: {
    total: number;
    byStatus: Record<PaymentStatus, number>;
  };
  financials: {
    currency: "BDT";
    grossRevenue: number;
    paidOrderCount: number;
    averageOrderValue: number;
    trend: DashboardTrendPoint[];
    topProducts?: DashboardTopProduct[];
  };
  products?: {
    total: number;
    inStock: number;
    outOfStock: number;
  };
  users?: {
    total: number;
    customers: number;
    sellers: number;
    admins: number;
    blocked: number;
  };
}

interface OrderSummaryAggregate {
  _id: null;
  totalOrders: number;
  pendingOrders: number;
  paidOrders: number;
  approvedOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  totalPayments: number;
  pendingPayments: number;
  paidPayments: number;
  failedPayments: number;
  refundDuePayments: number;
  underReviewPayments: number;
  refundedPayments: number;
}

interface SalesAggregate {
  _id: null;
  grossRevenue: number;
  paidOrderCount: number;
  averageOrderValue: number;
}

interface TrendAggregate {
  _id: string;
  paidOrders: number;
  revenue: number;
}

interface TopProductAggregate {
  productId: string;
  name: string;
  unitsSold: number;
  revenue: number;
}

interface ProductAggregate {
  _id: null;
  total: number;
  inStock: number;
  outOfStock: number;
}

interface UserAggregate {
  _id: null;
  total: number;
  customers: number;
  sellers: number;
  admins: number;
  blocked: number;
}

type DashboardOrderSummary = Omit<
  OrderSummaryAggregate,
  "_id"
>;

type DashboardSalesSummary = Omit<
  SalesAggregate,
  "_id"
>;

/** Normalized result consumed by dashboard response formatting. */
interface DashboardOrderAggregate {
  summary: DashboardOrderSummary;
  sales: DashboardSalesSummary;
  trend: TrendAggregate[];
  topProducts: TopProductAggregate[];
}

/** Raw MongoDB $facet result: every facet returns an array. */
interface DashboardOrderFacetAggregate {
  summary: OrderSummaryAggregate[];
  sales: SalesAggregate[];
  trend: TrendAggregate[];
  topProducts: TopProductAggregate[];
}

export interface DashboardRepository {
  getOrderMetrics(
    actor: DashboardActor,
    from: Date,
    to: Date
  ): Promise<DashboardOrderAggregate>;
  getProductMetrics(
    actor: DashboardActor
  ): Promise<Omit<ProductAggregate, "_id">>;
  getUserMetrics(): Promise<Omit<UserAggregate, "_id">>;
}

const roundMoney = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const emptyOrderSummary = (): Omit<OrderSummaryAggregate, "_id"> => ({
  totalOrders: 0,
  pendingOrders: 0,
  paidOrders: 0,
  approvedOrders: 0,
  completedOrders: 0,
  cancelledOrders: 0,
  totalPayments: 0,
  pendingPayments: 0,
  paidPayments: 0,
  failedPayments: 0,
  refundDuePayments: 0,
  underReviewPayments: 0,
  refundedPayments: 0,
});

const emptyProductMetrics = (): Omit<ProductAggregate, "_id"> => ({
  total: 0,
  inStock: 0,
  outOfStock: 0,
});

const emptyUserMetrics = (): Omit<UserAggregate, "_id"> => ({
  total: 0,
  customers: 0,
  sellers: 0,
  admins: 0,
  blocked: 0,
});

const orderMatchFor = (actor: DashboardActor) => {
  if (actor.role === "admin") {
    return {};
  }

  const actorId = new Types.ObjectId(actor.id);

  return actor.role === "seller"
    ? { sellerId: actorId }
    : { customerId: actorId };
};

const productMatchFor = (actor: DashboardActor) =>
  actor.role === "admin"
    ? {}
    : { sellerId: new Types.ObjectId(actor.id) };

const dashboardRepository: DashboardRepository = {
  async getOrderMetrics(actor, from, to) {
    const paidPeriodMatch = {
      "payment.status": "paid",
      createdAt: {
        $gte: from,
        $lte: to,
      },
    };

    const [result] = await Order.aggregate<DashboardOrderFacetAggregate>([
      {
        $match: orderMatchFor(actor),
      },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                pendingOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
                },
                paidOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] },
                },
                approvedOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] },
                },
                completedOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
                },
                totalPayments: { $sum: 1 },
                pendingPayments: {
                  $sum: { $cond: [{ $eq: ["$payment.status", "pending"] }, 1, 0] },
                },
                paidPayments: {
                  $sum: { $cond: [{ $eq: ["$payment.status", "paid"] }, 1, 0] },
                },
                failedPayments: {
                  $sum: { $cond: [{ $eq: ["$payment.status", "failed"] }, 1, 0] },
                },
                refundDuePayments: {
                  $sum: { $cond: [{ $eq: ["$payment.status", "refund_due"] }, 1, 0] },
                },
                underReviewPayments: {
                  $sum: { $cond: [{ $eq: ["$payment.status", "under_review"] }, 1, 0] },
                },
                refundedPayments: {
                  $sum: { $cond: [{ $eq: ["$payment.status", "refunded"] }, 1, 0] },
                },
              },
            },
          ],
          sales: [
            { $match: paidPeriodMatch },
            {
              $group: {
                _id: null,
                grossRevenue: { $sum: "$payment.amount" },
                paidOrderCount: { $sum: 1 },
                averageOrderValue: { $avg: "$payment.amount" },
              },
            },
          ],
          trend: [
            { $match: paidPeriodMatch },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: "%Y-%m-%d",
                    date: "$createdAt",
                    timezone: "Asia/Dhaka",
                  },
                },
                paidOrders: { $sum: 1 },
                revenue: { $sum: "$payment.amount" },
              },
            },
            { $sort: { _id: 1 } },
          ],
          topProducts: [
            { $match: paidPeriodMatch },
            { $unwind: "$items" },
            {
              $group: {
                _id: {
                  productId: "$items.productId",
                  name: "$items.name",
                },
                unitsSold: { $sum: "$items.quantity" },
                revenue: {
                  $sum: {
                    $multiply: ["$items.price", "$items.quantity"],
                  },
                },
              },
            },
            { $sort: { unitsSold: -1, revenue: -1, "_id.name": 1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                productId: { $toString: "$_id.productId" },
                name: "$_id.name",
                unitsSold: 1,
                revenue: { $round: ["$revenue", 2] },
              },
            },
          ],
        },
      },
    ]);

    const empty = emptyOrderSummary();
    const rawSummary = result?.summary[0];
    const rawSales = result?.sales[0];

    const summary: DashboardOrderSummary = rawSummary
      ? {
          totalOrders: rawSummary.totalOrders,
          pendingOrders: rawSummary.pendingOrders,
          paidOrders: rawSummary.paidOrders,
          approvedOrders: rawSummary.approvedOrders,
          completedOrders: rawSummary.completedOrders,
          cancelledOrders: rawSummary.cancelledOrders,
          totalPayments: rawSummary.totalPayments,
          pendingPayments: rawSummary.pendingPayments,
          paidPayments: rawSummary.paidPayments,
          failedPayments: rawSummary.failedPayments,
          refundDuePayments: rawSummary.refundDuePayments,
          underReviewPayments: rawSummary.underReviewPayments,
          refundedPayments: rawSummary.refundedPayments,
        }
      : empty;

    const sales: DashboardSalesSummary = rawSales
      ? {
          grossRevenue: rawSales.grossRevenue,
          paidOrderCount: rawSales.paidOrderCount,
          averageOrderValue: rawSales.averageOrderValue,
        }
      : {
          grossRevenue: 0,
          paidOrderCount: 0,
          averageOrderValue: 0,
        };

    return {
      summary,
      sales,
      trend: result?.trend ?? [],
      topProducts: result?.topProducts ?? [],
    };
  },

  async getProductMetrics(actor) {
    if (actor.role === "customer") {
      return emptyProductMetrics();
    }

    const [result] = await Product.aggregate<ProductAggregate>([
      { $match: productMatchFor(actor) },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          inStock: {
            $sum: { $cond: [{ $gt: ["$stock", 0] }, 1, 0] },
          },
          outOfStock: {
            $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] },
          },
        },
      },
    ]);

    return result
      ? {
          total: result.total,
          inStock: result.inStock,
          outOfStock: result.outOfStock,
        }
      : emptyProductMetrics();
  },

  async getUserMetrics() {
    const [result] = await User.aggregate<UserAggregate>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          customers: {
            $sum: { $cond: [{ $eq: ["$role", "customer"] }, 1, 0] },
          },
          sellers: {
            $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] },
          },
          admins: {
            $sum: { $cond: [{ $eq: ["$role", "admin"] }, 1, 0] },
          },
          blocked: {
            $sum: { $cond: [{ $eq: ["$isBlocked", true] }, 1, 0] },
          },
        },
      },
    ]);

    return result
      ? {
          total: result.total,
          customers: result.customers,
          sellers: result.sellers,
          admins: result.admins,
          blocked: result.blocked,
        }
      : emptyUserMetrics();
  },
};

export const createDashboardStatsService = (
  repository: DashboardRepository = dashboardRepository,
  clock: () => Date = () => new Date()
) => {
  return {
    async getStats(
      actor: DashboardActor,
      query: DashboardQuery
    ): Promise<DashboardStats> {
      if (!Types.ObjectId.isValid(actor.id)) {
        throw new AppError(401, "Authenticated user ID is invalid.");
      }

      const generatedAt = clock();

      if (Number.isNaN(generatedAt.getTime())) {
        throw new Error("Dashboard clock returned an invalid date.");
      }

      const from = new Date(
        generatedAt.getTime() - PERIOD_DAYS[query.period] * 24 * 60 * 60 * 1000
      );

      const [orderMetrics, productMetrics, userMetrics] =
        await Promise.all([
          repository.getOrderMetrics(actor, from, generatedAt),
          repository.getProductMetrics(actor),
          actor.role === "admin"
            ? repository.getUserMetrics()
            : Promise.resolve(null),
        ]);

      const summary = orderMetrics.summary;
      const sales = orderMetrics.sales;

      const byStatus: Record<OrderStatus, number> = {
        pending: summary.pendingOrders,
        paid: summary.paidOrders,
        approved: summary.approvedOrders,
        completed: summary.completedOrders,
        cancelled: summary.cancelledOrders,
      };

      const paymentByStatus: Record<PaymentStatus, number> = {
        pending: summary.pendingPayments,
        paid: summary.paidPayments,
        failed: summary.failedPayments,
        refund_due: summary.refundDuePayments,
        under_review: summary.underReviewPayments,
        refunded: summary.refundedPayments,
      };

      return {
        role: actor.role,
        period: query.period,
        generatedAt,
        orders: {
          total: summary.totalOrders,
          byStatus,
        },
        payments: {
          total: summary.totalPayments,
          byStatus: paymentByStatus,
        },
        financials: {
          currency: "BDT",
          grossRevenue: roundMoney(sales.grossRevenue),
          paidOrderCount: sales.paidOrderCount,
          averageOrderValue: roundMoney(sales.averageOrderValue),
          trend: orderMetrics.trend.map((point) => ({
            date: point._id,
            paidOrders: point.paidOrders,
            revenue: roundMoney(point.revenue),
          })),
          ...(actor.role !== "customer"
            ? {
                topProducts: orderMetrics.topProducts.map((product) => ({
                  productId: product.productId,
                  name: product.name,
                  unitsSold: product.unitsSold,
                  revenue: roundMoney(product.revenue),
                })),
              }
            : {}),
        },
        ...(actor.role !== "customer"
          ? {
              products: productMetrics,
            }
          : {}),
        ...(userMetrics
          ? {
              users: userMetrics,
            }
          : {}),
      };
    },
  };
};

export const dashboardStatsService = createDashboardStatsService();
