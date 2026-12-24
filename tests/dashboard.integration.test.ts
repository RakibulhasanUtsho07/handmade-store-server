import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import User from "../src/models/user.model.js";
import Product from "../src/models/product.model.js";
import Order, {
  type OrderStatus,
  type PaymentStatus,
} from "../src/models/order.model.js";
import {
  createDashboardStatsService,
} from "../src/services/dashboard.service.js";
import type { UserRole } from "../src/models/user.model.js";

const TEST_DATABASE_NAME =
  `hms_dashboard_${randomUUID().replace(/-/g, "").slice(0, 18)}`;

const ADDRESS = "Dashboard Integration Test, Dhaka, Bangladesh";
const PHONE = "+8801700000000";

test(
  "Dashboard analytics enforce role scope and exclude unpaid or refunded money from revenue",
  { timeout: 120000 },
  async (t) => {
    const mongoUri = process.env.MONGODB_TEST_URI;

    assert.ok(
      mongoUri,
      "MONGODB_TEST_URI is required. Configure it in your local .env file."
    );

    const userIds: Types.ObjectId[] = [];
    const productIds: Types.ObjectId[] = [];
    let connected = false;

    try {
      await mongoose.connect(mongoUri, {
        dbName: TEST_DATABASE_NAME,
        serverSelectionTimeoutMS: 10000,
        appName: "handmade-store-dashboard-integration-tests",
      });
      connected = true;

      assert.equal(mongoose.connection.name, TEST_DATABASE_NAME);

      await Promise.all([
        User.init(),
        Product.init(),
        Order.init(),
      ]);

      const now = new Date("2026-12-24T12:00:00.000Z");
      const runId = randomUUID().replace(/-/g, "").slice(0, 12);
      let userSequence = 0;
      let productSequence = 0;
      let orderSequence = 0;

      const createUser = async (
        role: UserRole,
        isBlocked = false
      ) => {
        userSequence += 1;

        const user = await User.create({
          name: `Dashboard ${role} ${userSequence}`,
          email: `dashboard-${runId}-${userSequence}@example.test`,
          role,
          isBlocked,
        });

        userIds.push(user._id);
        return user;
      };

      const admin = await createUser("admin");
      const sellerA = await createUser("seller");
      const sellerB = await createUser("seller");
      const customerA = await createUser("customer");
      const customerB = await createUser("customer", true);

      const createProduct = async (
        sellerId: Types.ObjectId,
        name: string,
        price: number,
        stock: number
      ) => {
        productSequence += 1;

        const product = await Product.create({
          sellerId,
          name: `${name} ${productSequence}`,
          description: "Dashboard aggregate integration fixture.",
          category: "dashboard-test",
          price,
          stock,
          imageUrl: "https://example.com/dashboard-product.jpg",
        });

        productIds.push(product._id);
        return product;
      };

      const productA = await createProduct(
        sellerA._id,
        "Seller A Basket",
        100,
        5
      );
      const productAOutOfStock = await createProduct(
        sellerA._id,
        "Seller A Sculpture",
        50,
        0
      );
      const productB = await createProduct(
        sellerB._id,
        "Seller B Textile",
        100,
        10
      );

      const createOrder = async (input: {
        sellerId: Types.ObjectId;
        customerId: Types.ObjectId;
        productId: Types.ObjectId;
        productName: string;
        price: number;
        quantity: number;
        status: OrderStatus;
        paymentStatus: PaymentStatus;
        createdAt?: Date;
      }) => {
        orderSequence += 1;
        const total = Math.round(input.price * input.quantity * 100) / 100;
        const createdAt = input.createdAt ?? now;

        const order = await Order.create({
          customerId: input.customerId,
          sellerId: input.sellerId,
          items: [{
            productId: input.productId,
            name: input.productName,
            price: input.price,
            quantity: input.quantity,
          }],
          total,
          address: ADDRESS,
          phone: PHONE,
          status: input.status,
          statusHistory: [],
          expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
          payment: {
            transactionId: `DASH-${runId}-${orderSequence}`,
            status: input.paymentStatus,
            amount: total,
            currency: "BDT",
            auditHistory: [],
          },
          createdAt,
          updatedAt: createdAt,
        });

        if (input.createdAt) {
          await Order.collection.updateOne(
            { _id: order._id },
            { $set: { createdAt: input.createdAt } }
          );
        }

        return order;
      };

      await createOrder({
        sellerId: sellerA._id,
        customerId: customerA._id,
        productId: productA._id,
        productName: productA.name,
        price: 100,
        quantity: 2,
        status: "completed",
        paymentStatus: "paid",
      });

      await createOrder({
        sellerId: sellerA._id,
        customerId: customerB._id,
        productId: productAOutOfStock._id,
        productName: productAOutOfStock.name,
        price: 50,
        quantity: 1,
        status: "cancelled",
        paymentStatus: "refund_due",
      });

      await createOrder({
        sellerId: sellerB._id,
        customerId: customerB._id,
        productId: productB._id,
        productName: productB.name,
        price: 100,
        quantity: 3,
        status: "paid",
        paymentStatus: "paid",
      });

      await createOrder({
        sellerId: sellerB._id,
        customerId: customerB._id,
        productId: productB._id,
        productName: productB.name,
        price: 100,
        quantity: 1,
        status: "pending",
        paymentStatus: "pending",
      });

      await createOrder({
        sellerId: sellerB._id,
        customerId: customerA._id,
        productId: productB._id,
        productName: productB.name,
        price: 100,
        quantity: 1,
        status: "completed",
        paymentStatus: "paid",
        createdAt: new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000),
      });

      const service = createDashboardStatsService(
        undefined,
        () => now
      );

      await t.test("Admin receives store-wide totals and paid revenue only", async () => {
        const stats = await service.getStats(
          { id: admin._id.toString(), role: "admin" },
          { period: "30d" }
        );

        assert.equal(stats.orders.total, 5);
        assert.deepEqual(stats.orders.byStatus, {
          pending: 1,
          paid: 1,
          approved: 0,
          completed: 2,
          cancelled: 1,
        });

        assert.deepEqual(stats.payments.byStatus, {
          pending: 1,
          paid: 3,
          failed: 0,
          refund_due: 1,
          under_review: 0,
          refunded: 0,
        });

        assert.equal(stats.financials.currency, "BDT");
        assert.equal(stats.financials.grossRevenue, 500);
        assert.equal(stats.financials.paidOrderCount, 2);
        assert.equal(stats.financials.averageOrderValue, 250);
        assert.equal(stats.financials.trend.length, 1);

        assert.deepEqual(
          stats.financials.topProducts?.map((product) => ({
            name: product.name,
            unitsSold: product.unitsSold,
            revenue: product.revenue,
          })),
          [
            {
              name: productB.name,
              unitsSold: 3,
              revenue: 300,
            },
            {
              name: productA.name,
              unitsSold: 2,
              revenue: 200,
            },
          ]
        );

        assert.deepEqual(stats.products, {
          total: 3,
          inStock: 2,
          outOfStock: 1,
        });

        assert.deepEqual(stats.users, {
          total: 5,
          customers: 2,
          sellers: 2,
          admins: 1,
          blocked: 1,
        });
      });

      await t.test("Seller sees only their own products, orders and sales", async () => {
        const stats = await service.getStats(
          { id: sellerA._id.toString(), role: "seller" },
          { period: "30d" }
        );

        assert.equal(stats.orders.total, 2);
        assert.equal(stats.orders.byStatus.completed, 1);
        assert.equal(stats.orders.byStatus.cancelled, 1);
        assert.equal(stats.payments.byStatus.paid, 1);
        assert.equal(stats.payments.byStatus.refund_due, 1);
        assert.equal(stats.financials.grossRevenue, 200);
        assert.equal(stats.financials.paidOrderCount, 1);
        assert.deepEqual(stats.products, {
          total: 2,
          inStock: 1,
          outOfStock: 1,
        });
        assert.equal(stats.financials.topProducts?.length, 1);
        assert.equal(
          stats.financials.topProducts?.[0]?.productId,
          productA._id.toString()
        );
        assert.equal(stats.users, undefined);
      });

      await t.test("Customer sees only their own order and spending statistics", async () => {
        const stats = await service.getStats(
          { id: customerA._id.toString(), role: "customer" },
          { period: "30d" }
        );

        assert.equal(stats.orders.total, 2);
        assert.equal(stats.orders.byStatus.completed, 2);
        assert.equal(stats.financials.grossRevenue, 200);
        assert.equal(stats.financials.paidOrderCount, 1);
        assert.equal(stats.products, undefined);
        assert.equal(stats.users, undefined);
        assert.equal(stats.financials.topProducts, undefined);
      });

      await t.test("Seller period filters revenue while retaining lifetime order counts", async () => {
        const stats = await service.getStats(
          { id: sellerB._id.toString(), role: "seller" },
          { period: "30d" }
        );

        assert.equal(stats.orders.total, 3);
        assert.equal(stats.financials.grossRevenue, 300);
        assert.equal(stats.financials.paidOrderCount, 1);
      });

      await t.test("Rejects an invalid authenticated user ID", async () => {
        await assert.rejects(
          () => service.getStats(
            { id: "not-a-mongo-id", role: "seller" },
            { period: "30d" }
          ),
          /Authenticated user ID is invalid\./
        );
      });

      console.log(
        `Dashboard analytics checks used isolated database: ${TEST_DATABASE_NAME}`
      );
    } finally {
      if (connected) {
        try {
          if (userIds.length > 0) {
            await Order.deleteMany({
              $or: [
                { customerId: { $in: userIds } },
                { sellerId: { $in: userIds } },
              ],
            });
          }

          if (productIds.length > 0) {
            await Product.deleteMany({ _id: { $in: productIds } });
          }

          if (userIds.length > 0) {
            await User.deleteMany({ _id: { $in: userIds } });
          }
        } finally {
          await mongoose.connection.dropDatabase();
          await mongoose.disconnect();
        }
      }
    }
  }
);
