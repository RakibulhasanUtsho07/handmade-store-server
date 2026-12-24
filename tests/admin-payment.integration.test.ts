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
} from "../src/services/order.service.js";

import {
  createAdminPaymentService,
} from "../src/services/admin-payment.service.js";

import { AppError } from "../src/utils/appError.js";

import type {
  GatewayRefundInput,
  GatewayRefundInitiation,
  GatewayRefundQuery,
  GatewayRefundQueryInput,
} from "../src/services/sslcommerz.client.js";

const TEST_DATABASE_NAME =
  `hms_admin_payment_${randomUUID()
    .replace(/-/g, "")
    .slice(0, 16)}`;

const ADDRESS =
  "Admin Payment Integration Test, Dhaka, Bangladesh";

const PHONE = "+8801700000000";

test(
  "Admin payment review and real refund lifecycle preserves stock, audit and idempotency",
  { timeout: 180000 },
  async (t) => {
    const mongoUri = process.env.MONGODB_TEST_URI;

    assert.ok(
      mongoUri,
      "MONGODB_TEST_URI is required."
    );

    const userIds: Types.ObjectId[] = [];
    const productIds: Types.ObjectId[] = [];

    let connected = false;

    let initiationMode:
      | "success"
      | "failed"
      | "timeout" = "success";

    let queryStatus:
      GatewayRefundQuery["status"] = "processing";

    const initiationCalls: GatewayRefundInput[] = [];
    const queryCalls: GatewayRefundQueryInput[] = [];

    let refundSequence = 0;

    const gateway = {
      initiateRefund: async (
        input: GatewayRefundInput
      ): Promise<GatewayRefundInitiation> => {
        initiationCalls.push(input);

        if (initiationMode === "timeout") {
          throw new Error(
            "Simulated gateway timeout."
          );
        }

        if (initiationMode === "failed") {
          return {
            bankTransactionId:
              input.bankTransactionId,
            refundTransactionId:
              input.refundTransactionId,
            refundReferenceId: null,
            status: "failed",
            errorReason:
              "Simulated gateway rejection.",
          };
        }

        return {
          bankTransactionId:
            input.bankTransactionId,
          refundTransactionId:
            input.refundTransactionId,
          refundReferenceId:
            `REF-${input.refundTransactionId}`,
          status: "success",
          errorReason: null,
        };
      },

      queryRefund: async (
        input: GatewayRefundQueryInput
      ): Promise<GatewayRefundQuery> => {
        queryCalls.push(input);

        return {
          refundReferenceId:
            input.refundReferenceId,

          bankTransactionId:
            input.bankTransactionId ?? "BANK123456789",

          status: queryStatus,

          initiatedAt:
            "2026-12-24 10:00:00",

          refundedAt:
            queryStatus === "refunded"
              ? "2026-12-24 12:00:00"
              : null,

          errorReason:
            queryStatus === "cancelled"
              ? "Refund cancelled by gateway."
              : null,
        };
      },
    };

    try {
      await mongoose.connect(mongoUri, {
        dbName: TEST_DATABASE_NAME,
        serverSelectionTimeoutMS: 10000,
        appName:
          "handmade-store-admin-refund-tests",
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

      const admin = await User.create({
        name: "Payment Admin",
        email: `admin-${runId}@example.test`,
        role: "admin",
        isBlocked: false,
      });

      const seller = await User.create({
        name: "Payment Seller",
        email: `seller-${runId}@example.test`,
        role: "seller",
        isBlocked: false,
      });

      const customer = await User.create({
        name: "Payment Customer",
        email: `customer-${runId}@example.test`,
        role: "customer",
        isBlocked: false,
      });

      userIds.push(
        admin._id,
        seller._id,
        customer._id
      );

      const createTestProduct = async (
        stock: number,
        price = 100
      ) => {
        const product = await Product.create({
          sellerId: seller._id,
          name:
            `Admin Refund Product ${productIds.length + 1}`,
          description:
            "Temporary refund integration product.",
          category: "admin-refund-test",
          price,
          stock,
          imageUrl:
            "https://example.com/admin-refund-test.jpg",
        });

        productIds.push(product._id);

        return product;
      };

      const createTestOrder = async (
        product: { _id: Types.ObjectId },
        quantity = 1
      ) =>
        createOrder(
          customer._id.toString(),
          {
            items: [
              {
                productId: product._id.toString(),
                quantity,
              },
            ],
            address: ADDRESS,
            phone: PHONE,
          }
        );

      const getStock = async (
        productId: Types.ObjectId
      ): Promise<number> => {
        const product = await Product.findById(
          productId
        )
          .select("stock")
          .lean();

        assert.ok(product);

        return product.stock;
      };

      const markAsUnderReview = async (
        orderId: string,
        validationId: string
      ) => {
        const result = await Order.updateOne(
          {
            _id: orderId,
            status: "pending",
            "payment.status": "pending",
          },
          {
            $set: {
              "payment.status": "under_review",
              "payment.validationId": validationId,
              "payment.bankTransactionId":
                "BANK123456789",
              "payment.riskLevel": 1,
              "payment.riskTitle":
                "Integration Test Risk",
              "payment.paidAt": new Date(),
            },
          }
        );

        assert.equal(result.matchedCount, 1);
      };

      const service = createAdminPaymentService({
        gateway,

        createRefundTransactionId: () => {
          refundSequence += 1;

          return `HMR${String(refundSequence).padStart(24, "0")}`;
        },
      });

      const createRefundableOrder = async () => {
        const product =
          await createTestProduct(5, 100);

        const order =
          await createTestOrder(product, 2);

        await markAsUnderReview(
          order.id,
          `admin-refund-${randomUUID()}`
        );

        const rejected =
          await service.reviewPayment(
            admin._id.toString(),
            order.id,
            {
              decision: "reject",
              note: "Risk review rejected.",
            }
          );

        assert.equal(
          rejected.payment.status,
          "refund_due"
        );

        assert.equal(
          rejected.payment.refund?.status,
          "due"
        );

        assert.equal(
          await getStock(product._id),
          5
        );

        return {
          product,
          order,
        };
      };

      // --------------------------------------------
      // 1. PAYMENT APPROVAL
      // --------------------------------------------

      await t.test(
        "approves high-risk payment without restoring reserved stock",
        async () => {
          const product =
            await createTestProduct(5, 100);

          const order =
            await createTestOrder(product, 2);

          assert.equal(
            await getStock(product._id),
            3
          );

          await markAsUnderReview(
            order.id,
            `approve-${runId}`
          );

          const result =
            await service.reviewPayment(
              admin._id.toString(),
              order.id,
              {
                decision: "approve",
                note: "Payment verified.",
              }
            );

          assert.equal(result.orderStatus, "paid");
          assert.equal(result.payment.status, "paid");

          assert.equal(
            result.payment.review?.status,
            "approved"
          );

          assert.equal(
            result.payment.auditHistory[0]?.action,
            "risk_review_approved"
          );

          assert.equal(
            await getStock(product._id),
            3
          );

          await assert.rejects(
            () =>
              service.reviewPayment(
                admin._id.toString(),
                order.id,
                {
                  decision: "approve",
                  note: "Duplicate approval.",
                }
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );
        }
      );

      // --------------------------------------------
      // 2. PAYMENT REJECTION
      // --------------------------------------------

      let rejectedOrderId = "";
      let rejectedProductId!: Types.ObjectId;

      await t.test(
        "rejects high-risk payment and restores stock once",
        async () => {
          const product =
            await createTestProduct(5, 100);

          rejectedProductId = product._id;

          const order =
            await createTestOrder(product, 2);

          rejectedOrderId = order.id;

          assert.equal(
            await getStock(product._id),
            3
          );

          await markAsUnderReview(
            order.id,
            `reject-${runId}`
          );

          const result =
            await service.reviewPayment(
              admin._id.toString(),
              order.id,
              {
                decision: "reject",
                note: "Risk checks failed.",
              }
            );

          assert.equal(
            result.orderStatus,
            "cancelled"
          );

          assert.equal(
            result.payment.status,
            "refund_due"
          );

          assert.equal(
            result.payment.review?.status,
            "rejected"
          );

          assert.equal(
            result.payment.refund?.status,
            "due"
          );

          assert.equal(
            result.payment.refund?.amount,
            200
          );

          assert.equal(
            await getStock(product._id),
            5
          );
        }
      );

      // --------------------------------------------
      // 3. REFUND QUEUE
      // --------------------------------------------

      await t.test(
        "lists refund due records",
        async () => {
          const result =
            await service.listRefunds({
              page: 1,
              limit: 20,
              status: "due",
            });

          assert.ok(
            result.refunds.some(
              (refund) =>
                refund.orderId === rejectedOrderId
            )
          );
        }
      );

      // --------------------------------------------
      // 4. REAL REFUND INITIATION
      // --------------------------------------------

      await t.test(
        "initiates refund with a persisted unique transaction ID",
        async () => {
          const result =
            await service.updateRefundStatus(
              admin._id.toString(),
              rejectedOrderId,
              {
                action: "initiate",
                note: "Initiate customer refund.",
              }
            );

          assert.equal(
            result.payment.status,
            "refund_due"
          );

          assert.equal(
            result.payment.refund?.status,
            "processing"
          );

          assert.equal(
            result.payment.refund?.gatewayStatus,
            "success"
          );

          assert.ok(
            result.payment.refund?.refundTransactionId
          );

          assert.equal(
            result.payment.refund?.refundTransactionId?.length,
            27
          );

          assert.ok(
            result.payment.refund?.refundReferenceId
          );

          assert.equal(
            initiationCalls.length,
            1
          );

          assert.equal(
            initiationCalls[0]?.bankTransactionId,
            "BANK123456789"
          );

          assert.equal(
            initiationCalls[0]?.amount,
            200
          );

          assert.equal(
            await getStock(rejectedProductId),
            5
          );
        }
      );

      // --------------------------------------------
      // 5. DUPLICATE INITIATION
      // --------------------------------------------

      await t.test(
        "prevents duplicate refund initiation after gateway reference is stored",
        async () => {
          await assert.rejects(
            () =>
              service.updateRefundStatus(
                admin._id.toString(),
                rejectedOrderId,
                {
                  action: "initiate",
                  note: "Duplicate initiation attempt.",
                }
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 409
          );

          assert.equal(
            initiationCalls.length,
            1
          );
        }
      );

      // --------------------------------------------
      // 6. QUERY PROCESSING STATUS
      // --------------------------------------------

      await t.test(
        "keeps payment refund_due while gateway reports processing",
        async () => {
          queryStatus = "processing";

          const result =
            await service.updateRefundStatus(
              admin._id.toString(),
              rejectedOrderId,
              {
                action: "check",
                note: "Check refund progress.",
              }
            );

          assert.equal(
            result.payment.status,
            "refund_due"
          );

          assert.equal(
            result.payment.refund?.status,
            "processing"
          );

          assert.equal(
            queryCalls.length,
            1
          );
        }
      );

      // --------------------------------------------
      // 7. CONFIRMED REFUND
      // --------------------------------------------

      await t.test(
        "marks payment refunded only after gateway confirms refunded",
        async () => {
          queryStatus = "refunded";

          const result =
            await service.updateRefundStatus(
              admin._id.toString(),
              rejectedOrderId,
              {
                action: "check",
                note: "Verify refund completion.",
              }
            );

          assert.equal(
            result.payment.status,
            "refunded"
          );

          assert.equal(
            result.payment.refund?.status,
            "refunded"
          );

          assert.equal(
            result.payment.refund?.gatewayStatus,
            "refunded"
          );

          assert.ok(
            result.payment.refund?.refundedAt
          );

          assert.equal(
            result.payment.auditHistory.at(-1)?.action,
            "refund_completed"
          );

          assert.equal(
            await getStock(rejectedProductId),
            5
          );
        }
      );

      // --------------------------------------------
      // 8. COMPLETED REFUND LIST
      // --------------------------------------------

      await t.test(
        "lists completed refunds",
        async () => {
          const result =
            await service.listRefunds({
              page: 1,
              limit: 20,
              status: "refunded",
            });

          assert.ok(
            result.refunds.some(
              (refund) =>
                refund.orderId === rejectedOrderId
            )
          );
        }
      );

      // --------------------------------------------
      // 9. REFUND DETAILS
      // --------------------------------------------

      await t.test(
        "returns refund details without gateway session credentials",
        async () => {
          const result =
            await service.getPayment(rejectedOrderId);

          assert.equal(
            result.payment.status,
            "refunded"
          );

          assert.equal(
            "sessionKey" in result.payment,
            false
          );

          assert.equal(
            "gatewayPageUrl" in result.payment,
            false
          );
        }
      );

      // --------------------------------------------
      // 10. EXPLICIT INITIATION FAILURE AND RETRY
      // --------------------------------------------

      await t.test(
        "retries an explicitly failed initiation using the same transaction ID",
        async () => {
          const { order } =
            await createRefundableOrder();

          initiationMode = "failed";

          const first =
            await service.updateRefundStatus(
              admin._id.toString(),
              order.id,
              {
                action: "initiate",
                note: "First refund attempt.",
              }
            );

          assert.equal(
            first.payment.refund?.status,
            "failed"
          );

          const originalId =
            first.payment.refund?.refundTransactionId;

          assert.ok(originalId);

          initiationMode = "success";

          const second =
            await service.updateRefundStatus(
              admin._id.toString(),
              order.id,
              {
                action: "initiate",
                note: "Retry failed refund.",
              }
            );

          assert.equal(
            second.payment.refund?.status,
            "processing"
          );

          assert.equal(
            second.payment.refund?.refundTransactionId,
            originalId
          );
        }
      );

      // --------------------------------------------
      // 11. UNCERTAIN TIMEOUT
      // --------------------------------------------

      await t.test(
        "preserves the refund transaction ID after an uncertain gateway timeout",
        async () => {
          const { order } =
            await createRefundableOrder();

          initiationMode = "timeout";

          await assert.rejects(
            () =>
              service.updateRefundStatus(
                admin._id.toString(),
                order.id,
                {
                  action: "initiate",
                  note: "Simulated gateway timeout.",
                }
              ),
            (error: unknown) =>
              error instanceof AppError &&
              error.statusCode === 502
          );

          const afterTimeout =
            await service.getPayment(order.id);

          assert.equal(
            afterTimeout.payment.refund?.status,
            "processing"
          );

          const originalId =
            afterTimeout.payment.refund?.refundTransactionId;

          assert.ok(originalId);

          assert.ok(
            afterTimeout.payment.refund?.lastError
          );

          initiationMode = "success";

          const retried =
            await service.updateRefundStatus(
              admin._id.toString(),
              order.id,
              {
                action: "initiate",
                note: "Reconcile and retry using the same ID.",
              }
            );

          assert.equal(
            retried.payment.refund?.refundTransactionId,
            originalId
          );

          assert.equal(
            retried.payment.refund?.status,
            "processing"
          );
        }
      );

      // --------------------------------------------
      // 12. CANCELLED GATEWAY REFUND
      // --------------------------------------------

      await t.test(
        "does not mark a cancelled gateway refund as completed",
        async () => {
          const { order } =
            await createRefundableOrder();

          initiationMode = "success";

          const initiated =
            await service.updateRefundStatus(
              admin._id.toString(),
              order.id,
              {
                action: "initiate",
                note: "Start refund before cancellation test.",
              }
            );

          assert.ok(
            initiated.payment.refund?.refundReferenceId
          );

          queryStatus = "cancelled";

          const result =
            await service.updateRefundStatus(
              admin._id.toString(),
              order.id,
              {
                action: "check",
                note: "Check cancelled gateway response.",
              }
            );

          assert.equal(
            result.payment.status,
            "refund_due"
          );

          assert.equal(
            result.payment.refund?.status,
            "failed"
          );

          assert.equal(
            result.payment.refund?.gatewayStatus,
            "cancelled"
          );

          assert.ok(
            result.payment.refund?.lastError
          );
        }
      );

      // --------------------------------------------
      // 13. PAYMENT LIST
      // --------------------------------------------

      await t.test(
        "lists payments with admin status filters",
        async () => {
          const result =
            await service.listPayments({
              page: 1,
              limit: 20,
              status: "paid",
            });

          assert.ok(
            result.payments.some(
              (payment) =>
                payment.customer?.email ===
                customer.email
            )
          );
        }
      );

      console.log(
        `Admin refund tests used isolated database: ${TEST_DATABASE_NAME}`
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