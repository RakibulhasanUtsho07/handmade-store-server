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

import {
  createPaymentService,
} from "../src/services/payment.service.js";

import type {
  PaymentGateway,
} from "../src/services/payment.service.js";

import type {
  GatewayValidation,
} from "../src/services/sslcommerz.client.js";

import { env } from "../src/config/env.js";
import { AppError } from "../src/utils/appError.js";

// --------------------------------------------------
// TEST CONFIGURATION
// --------------------------------------------------

const TEST_DATABASE_NAME =
  `hms_payment_it_${randomUUID().replace(/-/g, "").slice(0, 18)}`;

const TEST_ADDRESS =
  "Payment Integration Test Address, Dhaka, Bangladesh";

const TEST_PHONE = "+8801700000000";

const gatewayHost = env.SSLC_IS_SANDBOX
  ? "sandbox.sslcommerz.com"
  : "securepay.sslcommerz.com";

// Mock credentials are used only by the test service.
// No real SSLCommerz credentials are required.
const getTestCredentials = () => ({
  storeId: "test-store-id",
  storePassword: "test-store-password",
});

const buildGatewaySession = (suffix: string) => ({
  gatewayPageUrl:
    `https://${gatewayHost}/gwprocess/v4/gw.php?session=${suffix}`,
  sessionKey: `test-session-${suffix}`,
});

// --------------------------------------------------
// INTEGRATION TESTS
// --------------------------------------------------

test(
  "Payment sessions and callbacks preserve payment, stock, and expiry invariants",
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
        appName: "handmade-store-payment-integration-tests",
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

      const runId = randomUUID()
        .replace(/-/g, "")
        .slice(0, 12);

      let userSequence = 0;
      let productSequence = 0;

      let currentTime = new Date();

      let validationResponse: GatewayValidation | null = null;

      let advanceClockAfterValidationMs = 0;

      let sessionCallCount = 0;

      let lastSessionParameters: URLSearchParams | null = null;

      // --------------------------------------------
      // USER FIXTURE
      // --------------------------------------------

      const createTestUser = async (
        role: "customer" | "seller"
      ) => {
        userSequence += 1;

        const user = await User.create({
          name: `Payment ${role}`,
          email: `pay-${runId}-${userSequence}@ex.test`,
          role,
          isBlocked: false,
        });

        userIds.push(user._id);

        return user;
      };

      const seller = await createTestUser("seller");

      const customer = await createTestUser("customer");

      const otherCustomer =
        await createTestUser("customer");

      // --------------------------------------------
      // PRODUCT FIXTURE
      // --------------------------------------------

          // --------------------------------------------
      // PRODUCT FIXTURE
      // --------------------------------------------

      const createTestProduct = async (
        stock: number,
        price = 100
      ) => {
        productSequence += 1;

        const product = await Product.create({
          sellerId: seller._id,
          name: `Payment Test Product ${productSequence}`,
          description:
            "Temporary payment integration test product.",
          category: "payment-integration-test",
          price,
          stock,
          imageUrl:
            "https://example.com/payment-test-product.jpg",
        });

        productIds.push(product._id);

        return product;
      };

      // --------------------------------------------
      // ORDER FIXTURE
      // --------------------------------------------

      const placeOrder = async (
        product: { _id: Types.ObjectId },
        quantity = 1,
        customerId = customer._id.toString()
      ) =>
        createOrder(customerId, {
          items: [
            {
              productId: product._id.toString(),
              quantity,
            },
          ],
          address: TEST_ADDRESS,
          phone: TEST_PHONE,
        });

      const getOrder = async (orderId: string) => {
        const order = await Order.findById(orderId);

        assert.ok(
          order,
          `Order ${orderId} should exist.`
        );

        return order;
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

      // --------------------------------------------
      // MOCK PAYMENT GATEWAY
      // --------------------------------------------

      const gateway: PaymentGateway = {
        initiateSession: async (parameters) => {
          sessionCallCount += 1;

          lastSessionParameters =
            new URLSearchParams(parameters.toString());

          return buildGatewaySession(
            `session-${sessionCallCount}`
          );
        },

        validateTransaction: async (validationId) => {
          assert.ok(
            validationResponse,
            "A validation response must be configured by the test."
          );

          assert.equal(
            validationResponse.validationId,
            validationId
          );

          const response = validationResponse;

          if (advanceClockAfterValidationMs > 0) {
            currentTime = new Date(
              currentTime.getTime() +
                advanceClockAfterValidationMs
            );

            advanceClockAfterValidationMs = 0;
          }

          return response;
        },
      };

      // --------------------------------------------
      // PAYMENT SERVICE
      // --------------------------------------------

      const paymentService = createPaymentService({
        gateway,
        now: () => new Date(currentTime),
        expireOrders: async () => 0,
        getCredentials: getTestCredentials,
      });

      // --------------------------------------------
      // VALIDATION RESPONSE FIXTURE
      // --------------------------------------------

      const makeValidation = (
        order: Awaited<ReturnType<typeof getOrder>>,
        validationId: string,
        overrides: Partial<GatewayValidation> = {}
      ): GatewayValidation => ({
        status: "VALID",
        transactionId: order.payment.transactionId,
        validationId,
        amount: order.payment.amount,
        currency: "BDT",
        currencyType: "BDT",
        riskLevel: 0,
        riskTitle: "Safe",
        ...overrides,
bankTransactionId:
  overrides.bankTransactionId ?? "BANK123456789",
      });

      // --------------------------------------------
      // CALLBACK HELPER
      // --------------------------------------------

      const invokeCallback = async (
        orderId: string,
        validationId: string,
        overrides: Partial<GatewayValidation> = {}
      ) => {
        const order = await getOrder(orderId);

        const transactionId = String(
          order.payment.transactionId ?? ""
        );

        assert.ok(
          transactionId.length > 0 &&
            transactionId.length <= 30,
          `Invalid test fixture transaction ID: ${transactionId}`
        );

        validationResponse = makeValidation(
          order,
          validationId,
          overrides
        );

        return paymentService.handleGatewayCallback({
          transactionId,
          validationId,
        });
      };

      // ============================================
      // 1. PAYMENT SESSION CREATION AND IDEMPOTENCY
      // ============================================

      await t.test(
        "creates one hosted session and reuses it for repeated requests",
        async () => {
          const product =
            await createTestProduct(5, 125.5);

          const order =
            await placeOrder(product, 2);

          const firstSession =
            await paymentService.createPaymentSession(
              customer._id.toString(),
              order.id
            );

          assert.equal(sessionCallCount, 1);

          assert.equal(
            firstSession.orderId,
            order.id
          );

          assert.equal(
            firstSession.gatewayPageUrl,
            buildGatewaySession("session-1").gatewayPageUrl
          );

          assert.ok(lastSessionParameters);

          assert.equal(
            lastSessionParameters.get("store_id"),
            "test-store-id"
          );

          assert.equal(
            lastSessionParameters.get("store_passwd"),
            "test-store-password"
          );

          assert.equal(
            lastSessionParameters.get("total_amount"),
            "251.00"
          );

          assert.equal(
            lastSessionParameters.get("currency"),
            "BDT"
          );

          assert.equal(
            lastSessionParameters.get("tran_id"),
            firstSession.transactionId
          );

          assert.ok(
            firstSession.transactionId.length <= 30
          );

          assert.equal(
            lastSessionParameters.get("success_url"),
            new URL(
              "/api/payments/success",
              env.SERVER_URL
            ).toString()
          );

          assert.equal(
            lastSessionParameters.get("fail_url"),
            new URL(
              "/api/payments/fail",
              env.SERVER_URL
            ).toString()
          );

          assert.equal(
            lastSessionParameters.get("cancel_url"),
            new URL(
              "/api/payments/cancel",
              env.SERVER_URL
            ).toString()
          );

          assert.equal(
            lastSessionParameters.get("ipn_url"),
            new URL(
              "/api/payments/ipn",
              env.SERVER_URL
            ).toString()
          );

          const repeatedSession =
            await paymentService.createPaymentSession(
              customer._id.toString(),
              order.id
            );

          assert.equal(sessionCallCount, 1);

          assert.equal(
            repeatedSession.gatewayPageUrl,
            firstSession.gatewayPageUrl
          );

          await assert.rejects(
            () =>
              paymentService.createPaymentSession(
                otherCustomer._id.toString(),
                order.id
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 404
          );
        }
      );

      // ============================================
      // 2. CONCURRENT SESSION CREATION LOCK
      // ============================================

      await t.test(
        "prevents concurrent gateway session creation",
        async () => {
          const product =
            await createTestProduct(3, 100);

          const order =
            await placeOrder(product);

          let markStarted!: () => void;
          let releaseGateway!: () => void;

          const started = new Promise<void>(
            (resolve) => {
              markStarted = resolve;
            }
          );

          const blocked = new Promise<void>(
            (resolve) => {
              releaseGateway = resolve;
            }
          );

          const blockingGateway: PaymentGateway = {
            initiateSession: async () => {
              markStarted();

              await blocked;

              return buildGatewaySession(
                "locked-session"
              );
            },

            validateTransaction: async () => {
              throw new Error(
                "Not used in initiation lock test."
              );
            },
          };

          const lockingService =
            createPaymentService({
              gateway: blockingGateway,
              now: () => new Date(currentTime),
              expireOrders: async () => 0,
              getCredentials: getTestCredentials,
            });

          const firstRequest =
            lockingService.createPaymentSession(
              customer._id.toString(),
              order.id
            );

          await started;

          await assert.rejects(
            () =>
              lockingService.createPaymentSession(
                customer._id.toString(),
                order.id
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          releaseGateway();

          const created = await firstRequest;

          assert.equal(
            created.gatewayPageUrl,
            buildGatewaySession("locked-session").gatewayPageUrl
          );
        }
      );

      // ============================================
      // 3. FAILED GATEWAY VALIDATION
      // ============================================

      await t.test(
        "does not mark payment successful for FAILED validation",
        async () => {
          const product =
            await createTestProduct(3, 100);

          const order =
            await placeOrder(product);

          const validationId =
            `failed-${runId}-1`;

          const result = await invokeCallback(
            order.id,
            validationId,
            {
              status: "FAILED",
            }
          );

          assert.equal(
            result.outcome,
            "unverified"
          );

          assert.equal(
            result.orderStatus,
            "pending"
          );

          assert.equal(
            result.paymentStatus,
            "pending"
          );

          assert.equal(
            (await getOrder(order.id))
              .payment.validationId,
            undefined
          );

          assert.equal(
            await getStock(product._id),
            2
          );
        }
      );

      // ============================================
      // 4. AMOUNT, CURRENCY AND IDENTITY VALIDATION
      // ============================================

      await t.test(
        "rejects mismatched amount, currency and transaction identity",
        async () => {
          const amountProduct =
            await createTestProduct(2, 100);

          const amountOrder =
            await placeOrder(amountProduct);

          await assert.rejects(
            () =>
              invokeCallback(
                amountOrder.id,
                `wrong-amount-${runId}`,
                {
                  amount: 99,
                }
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          assert.equal(
            (await getOrder(amountOrder.id))
              .payment.status,
            "pending"
          );

          const currencyProduct =
            await createTestProduct(2, 100);

          const currencyOrder =
            await placeOrder(currencyProduct);

          await assert.rejects(
            () =>
              invokeCallback(
                currencyOrder.id,
                `wrong-currency-${runId}`,
                {
                  currencyType: "USD",
                }
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          assert.equal(
            (await getOrder(currencyOrder.id))
              .payment.status,
            "pending"
          );

          const identityProduct =
            await createTestProduct(2, 100);

          const identityOrder =
            await placeOrder(identityProduct);

          await assert.rejects(
            () =>
              invokeCallback(
                identityOrder.id,
                `wrong-identity-${runId}`,
                {
                  transactionId:
                    "NOT-THE-ORDER-TRANSACTION",
                }
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          assert.equal(
            (await getOrder(identityOrder.id))
              .payment.status,
            "pending"
          );
        }
      );

      // ============================================
      // 5. VERIFIED PAYMENT AND DUPLICATE CALLBACK
      // ============================================

      await t.test(
        "marks valid payment as paid and handles duplicate callback",
        async () => {
          const product =
            await createTestProduct(4, 100);

          const order =
            await placeOrder(product, 2);

          const validationId =
            `valid-${runId}-1`;

          const firstResult =
            await invokeCallback(
              order.id,
              validationId
            );

          assert.equal(
            firstResult.outcome,
            "verified"
          );

          assert.equal(
            firstResult.orderStatus,
            "paid"
          );

          assert.equal(
            firstResult.paymentStatus,
            "paid"
          );

          assert.equal(
            await getStock(product._id),
            2
          );

          const secondResult =
            await invokeCallback(
              order.id,
              validationId
            );

          assert.equal(
            secondResult.outcome,
            "duplicate"
          );

          assert.equal(
            secondResult.orderStatus,
            "paid"
          );

          assert.equal(
            secondResult.paymentStatus,
            "paid"
          );

          assert.equal(
            (await getOrder(order.id))
              .payment.validationId,
            validationId
          );

          assert.equal(
            await getStock(product._id),
            2,
            "Duplicate callback must not change stock."
          );
        }
      );

      // ============================================
      // 6. HIGH-RISK PAYMENT
      // ============================================

      await t.test(
        "holds high-risk payment for manual review",
        async () => {
          const product =
            await createTestProduct(3, 100);

          const order =
            await placeOrder(product);

          const result = await invokeCallback(
            order.id,
            `risk-${runId}-1`,
            {
              riskLevel: 1,
              riskTitle: "High Risk Transaction",
            }
          );

          assert.equal(
            result.outcome,
            "under_review"
          );

          assert.equal(
            result.orderStatus,
            "pending"
          );

          assert.equal(
            result.paymentStatus,
            "under_review"
          );

          assert.equal(
            await getStock(product._id),
            2
          );

          const reviewedOrder =
            await getOrder(order.id);

          assert.equal(
            reviewedOrder.payment.riskLevel,
            1
          );

          assert.equal(
            reviewedOrder.payment.riskTitle,
            "High Risk Transaction"
          );

          // Under-review payment must not expire
          // as if it were an unpaid order.
          await Order.updateOne(
            {
              _id: order.id,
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
            await expirePendingOrders(
              new Date(Date.now() + 60_000)
            );

          assert.equal(expiredCount, 0);

          const stillHeldOrder =
            await getOrder(order.id);

          assert.equal(
            stillHeldOrder.status,
            "pending"
          );

          assert.equal(
            stillHeldOrder.payment.status,
            "under_review"
          );

          assert.equal(
            await getStock(product._id),
            2
          );
        }
      );

      // ============================================
      // 7. LATE PAYMENT AFTER CUSTOMER CANCELLATION
      // ============================================

      await t.test(
        "marks late payment refund_due without restoring stock twice",
        async () => {
          const product =
            await createTestProduct(3, 100);

          const order =
            await placeOrder(product);

          await updateOrderStatus(
            customer._id.toString(),
            "customer",
            order.id,
            {
              status: "cancelled",
            }
          );

          assert.equal(
            await getStock(product._id),
            3
          );

          const result = await invokeCallback(
            order.id,
            `late-cancel-${runId}`
          );

          assert.equal(
            result.outcome,
            "refund_due"
          );

          assert.equal(
            result.orderStatus,
            "cancelled"
          );

          assert.equal(
            result.paymentStatus,
            "refund_due"
          );

          assert.equal(
            await getStock(product._id),
            3,
            "Late payment must not restore stock again."
          );
        }
      );

      // ============================================
      // 8. PAYMENT AFTER ORDER EXPIRY
      // ============================================

      await t.test(
        "marks expired payment refund_due and restores stock once",
        async () => {
          const product =
            await createTestProduct(4, 100);

          const order =
            await placeOrder(product, 2);

          assert.equal(
            await getStock(product._id),
            2
          );

          await Order.updateOne(
            {
              _id: order.id,
            },
            {
              $set: {
                expiresAt: new Date(
                  Date.now() - 60_000
                ),
              },
            }
          );

          const validationId =
            `late-expiry-${runId}`;

          const result = await invokeCallback(
            order.id,
            validationId
          );

          assert.equal(
            result.outcome,
            "refund_due"
          );

          assert.equal(
            result.orderStatus,
            "cancelled"
          );

          assert.equal(
            result.paymentStatus,
            "refund_due"
          );

          assert.equal(
            await getStock(product._id),
            4
          );

          const repeatedResult =
            await invokeCallback(
              order.id,
              validationId
            );

          assert.equal(
            repeatedResult.outcome,
            "duplicate"
          );

          assert.equal(
            await getStock(product._id),
            4,
            "Repeated late callback must not restore stock twice."
          );
        }
      );

      // ============================================
      // 9. EXPIRY DURING REMOTE GATEWAY VALIDATION
      // ============================================

      await t.test(
        "rechecks expiry after gateway validation returns",
        async () => {
          const product =
            await createTestProduct(3, 100);

          const order =
            await placeOrder(product, 2);

          await Order.updateOne(
            {
              _id: order.id,
            },
            {
              $set: {
                expiresAt: new Date(
                  currentTime.getTime() + 5_000
                ),
              },
            }
          );

          advanceClockAfterValidationMs = 6_000;

          const result = await invokeCallback(
            order.id,
            `expires-during-validation-${runId}`
          );

          assert.equal(
            result.outcome,
            "refund_due"
          );

          assert.equal(
            result.orderStatus,
            "cancelled"
          );

          assert.equal(
            result.paymentStatus,
            "refund_due"
          );

          assert.equal(
            await getStock(product._id),
            3
          );
        }
      );

      // ============================================
      // 10. INVALID TRANSACTION ID AND MISSING ORDER
      // ============================================

      await t.test(
        "rejects malformed transaction IDs and missing orders",
        async () => {
          await assert.rejects(
            () =>
              paymentService.handleGatewayCallback({
                transactionId: " ",
              }),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 400
          );

          await assert.rejects(
            () =>
              paymentService.handleGatewayCallback({
                transactionId: `missing-${runId}`,
              }),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 404
          );
        }
      );

      console.log(
        `Payment transaction checks used isolated database: ${TEST_DATABASE_NAME}`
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