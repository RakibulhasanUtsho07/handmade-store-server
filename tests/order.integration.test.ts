import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import mongoose, { Types } from "mongoose";

import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import User from "../src/models/user.model.js";

import {
  createOrder,
  expirePendingOrders,
  updateOrderStatus,
} from "../src/services/order.service.js";

import { AppError } from "../src/utils/appError.js";
const TEST_DATABASE_NAME =
  `hms_it_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
const TEST_ADDRESS =
  "Integration Test Address, Dhaka, Bangladesh";

const TEST_PHONE = "+8801700000000";

test(
  "Order transactions preserve stock and lifecycle consistency",
  async () => {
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
        appName: "handmade-store-order-integration-tests",
      });

      connected = true;

      assert.equal(
        mongoose.connection.name,
        TEST_DATABASE_NAME
      );

      await Promise.all([
        User.init(),
        Product.init(),
        Order.init(),
      ]);

      let userSequence = 0;
      let productSequence = 0;

      const runId = randomUUID();

      const createTestUser = async (
        role: "customer" | "seller"
      ) => {
        userSequence += 1;

        const user = await User.create({
          name: `Integration ${role}`,
          email:
            `${runId}-${userSequence}@example.test`,
          role,
          isBlocked: false,
        });

        userIds.push(user._id);

        return user;
      };

      const seller = await createTestUser("seller");

      const customer = await createTestUser("customer");

      const createTestProduct = async (
        stock: number,
        price = 100
      ) => {
        productSequence += 1;

        const product = await Product.create({
          sellerId: seller._id,
          name: `Integration Product ${productSequence}`,
          description: "Temporary transaction test product.",
          category: "integration-test",
          price,
          stock,
          imageUrl: "https://example.com/test-product.jpg",
        });

        productIds.push(product._id);

        return product;
      };

      const getStock = async (
        productId: Types.ObjectId
      ): Promise<number> => {
        const product = await Product.findById(productId)
          .select("stock")
          .lean();

        assert.ok(product, "Test product should exist.");

        return product.stock;
      };

      const placeOrder = (
        customerId: string,
        productId: string,
        quantity: number
      ) =>
        createOrder(customerId, {
          items: [
            {
              productId,
              quantity,
            },
          ],
          address: TEST_ADDRESS,
          phone: TEST_PHONE,
        });

      const markOrderAsPaidForTest = async (
        orderId: string
      ) => {
        // This is a test fixture representing a payment
        // already verified by the payment gateway.
        const result = await Order.updateOne(
          {
            _id: orderId,
            status: "pending",
            "payment.status": "pending",
          },
          {
            $set: {
              status: "paid",
              "payment.status": "paid",
            },
            $push: {
              statusHistory: {
                status: "paid",
                note: "Integration test: simulated verified payment.",
                at: new Date(),
              },
            },
          }
        );

        assert.equal(result.matchedCount, 1);
      };

      // ------------------------------------------------
      // 1. Order creation reserves stock atomically.
      // ------------------------------------------------

      const cancellationProduct =
        await createTestProduct(5, 125.5);

      const cancellationOrder = await placeOrder(
        customer._id.toString(),
        cancellationProduct._id.toString(),
        2
      );

      assert.equal(cancellationOrder.total, 251);
      assert.equal(cancellationOrder.items[0]?.price, 125.5);
      assert.equal(
        await getStock(cancellationProduct._id),
        3
      );

      // ------------------------------------------------
      // 2. Customer cancellation restores stock once.
      // ------------------------------------------------

      const cancelledOrder = await updateOrderStatus(
        customer._id.toString(),
        "customer",
        cancellationOrder.id,
        {
          status: "cancelled",
        }
      );

      assert.equal(cancelledOrder.status, "cancelled");

      assert.equal(
        await getStock(cancellationProduct._id),
        5
      );

      await assert.rejects(
        () =>
          updateOrderStatus(
            customer._id.toString(),
            "customer",
            cancellationOrder.id,
            {
              status: "cancelled",
            }
          ),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 409
      );

      assert.equal(
        await getStock(cancellationProduct._id),
        5,
        "Repeated cancellation must not restore stock twice."
      );

      // ------------------------------------------------
      // 3. Failed order transaction must rollback
      //    previously reserved stock.
      // ------------------------------------------------

      const rollbackCustomer =
        await createTestUser("customer");

      const firstRollbackProduct =
        await createTestProduct(5);

      const secondRollbackProduct =
        await createTestProduct(0);

      const ordersBeforeRollback =
        await Order.countDocuments({
          customerId: rollbackCustomer._id,
        });

      await assert.rejects(
        () =>
          createOrder(
            rollbackCustomer._id.toString(),
            {
              items: [
                {
                  productId:
                    firstRollbackProduct._id.toString(),
                  quantity: 2,
                },
                {
                  productId:
                    secondRollbackProduct._id.toString(),
                  quantity: 1,
                },
              ],
              address: TEST_ADDRESS,
              phone: TEST_PHONE,
            }
          ),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 409
      );

      assert.equal(
        await getStock(firstRollbackProduct._id),
        5,
        "Earlier stock reservation must rollback."
      );

      assert.equal(
        await Order.countDocuments({
          customerId: rollbackCustomer._id,
        }),
        ordersBeforeRollback,
        "Failed checkout must not create an order."
      );

      // ------------------------------------------------
      // 4. Expired unpaid order restores stock once.
      // ------------------------------------------------

      const expiryCustomer =
        await createTestUser("customer");

      const expiryProduct =
        await createTestProduct(4);

      const expiryOrder = await placeOrder(
        expiryCustomer._id.toString(),
        expiryProduct._id.toString(),
        3
      );

      assert.equal(
        await getStock(expiryProduct._id),
        1
      );

      await Order.updateOne(
        {
          _id: expiryOrder.id,
        },
        {
          $set: {
            expiresAt: new Date(
              Date.now() - 60_000
            ),
          },
        }
      );

      const expiredCount =
        await expirePendingOrders(new Date());

      assert.equal(expiredCount, 1);

      const expiredOrder =
        await Order.findById(expiryOrder.id).lean();

      assert.ok(expiredOrder);

      assert.equal(expiredOrder.status, "cancelled");
      assert.equal(
        expiredOrder.payment.status,
        "failed"
      );

      assert.equal(
        await getStock(expiryProduct._id),
        4
      );

      const secondExpiryRun =
        await expirePendingOrders(new Date());

      assert.equal(secondExpiryRun, 0);

      assert.equal(
        await getStock(expiryProduct._id),
        4,
        "Repeated expiry must not restore stock twice."
      );

      // ------------------------------------------------
      // 5. Concurrent checkouts must not oversell.
      // ------------------------------------------------

      const concurrentCustomer1 =
        await createTestUser("customer");

      const concurrentCustomer2 =
        await createTestUser("customer");

      const concurrentProduct =
        await createTestProduct(1);

      const concurrentResults =
        await Promise.allSettled([
          placeOrder(
            concurrentCustomer1._id.toString(),
            concurrentProduct._id.toString(),
            1
          ),

          placeOrder(
            concurrentCustomer2._id.toString(),
            concurrentProduct._id.toString(),
            1
          ),
        ]);

      const successfulCheckouts =
        concurrentResults.filter(
          (result) => result.status === "fulfilled"
        );

      assert.equal(
        successfulCheckouts.length,
        1,
        "Only one checkout may reserve the last item."
      );

      assert.equal(
        await getStock(concurrentProduct._id),
        0
      );

      const concurrentOrders =
        await Order.countDocuments({
          "items.productId": concurrentProduct._id,
          status: "pending",
        });

      assert.equal(concurrentOrders, 1);

      // ------------------------------------------------
      // 6. Seller decline of a paid order marks refund_due
      //    and restores stock.
      // ------------------------------------------------

      const declineProduct =
        await createTestProduct(2);

      const declineOrder = await placeOrder(
        customer._id.toString(),
        declineProduct._id.toString(),
        1
      );

      await markOrderAsPaidForTest(
        declineOrder.id
      );

      const declinedOrder = await updateOrderStatus(
        seller._id.toString(),
        "seller",
        declineOrder.id,
        {
          status: "cancelled",
        }
      );

      assert.equal(declinedOrder.status, "cancelled");

      assert.equal(
        declinedOrder.payment.status,
        "refund_due"
      );

      assert.equal(
        await getStock(declineProduct._id),
        2
      );

      // ------------------------------------------------
      // 7. Seller approval and completion preserve
      //    the already-reserved stock.
      // ------------------------------------------------

      const completionProduct =
        await createTestProduct(2);

      const completionOrder = await placeOrder(
        customer._id.toString(),
        completionProduct._id.toString(),
        1
      );

      await markOrderAsPaidForTest(
        completionOrder.id
      );

      const approvedOrder = await updateOrderStatus(
        seller._id.toString(),
        "seller",
        completionOrder.id,
        {
          status: "approved",
        }
      );

      assert.equal(approvedOrder.status, "approved");

      const completedOrder = await updateOrderStatus(
        seller._id.toString(),
        "seller",
        completionOrder.id,
        {
          status: "completed",
        }
      );

      assert.equal(completedOrder.status, "completed");

      assert.equal(
        await getStock(completionProduct._id),
        1,
        "Completing an order must not restore reserved stock."
      );

      console.log(
        `Order transaction checks used isolated database: ${TEST_DATABASE_NAME}`
      );
    } finally {
      if (connected) {
        try {
          if (userIds.length > 0) {
            await Order.deleteMany({
              $or: [
                {
                  customerId: {
                    $in: userIds,
                  },
                },
                {
                  sellerId: {
                    $in: userIds,
                  },
                },
              ],
            });
          }

          if (productIds.length > 0) {
            await Product.deleteMany({
              _id: {
                $in: productIds,
              },
            });
          }

          if (userIds.length > 0) {
            await User.deleteMany({
              _id: {
                $in: userIds,
              },
            });
          }
        } finally {
	await mongoose.connection.dropDatabase();
          await mongoose.disconnect();
        }
      }
    }
  }
);