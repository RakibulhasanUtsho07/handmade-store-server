import "dotenv/config";

import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import SellerFinancialLedger from "../src/models/seller-financial-ledger.model.js";
import SellerPayout from "../src/models/seller-payout.model.js";
import SellerWallet from "../src/models/seller-wallet.model.js";
import User from "../src/models/user.model.js";
import { updateOrderStatus } from "../src/services/order.service.js";
import { createSellerFinanceService } from "../src/services/seller-finance.service.js";
import { createAdminPaymentService } from "../src/services/admin-payment.service.js";
import { AppError } from "../src/utils/appError.js";

const DATABASE_NAME = `hms_seller_finance_${randomUUID().replace(/-/g, "").slice(0, 18)}`;
const ADDRESS = "Seller Finance Integration Test, Dhaka, Bangladesh";
const PHONE = "+8801700000000";

test(
  "seller earnings, wallet ledger, payout lifecycle and refund reversal remain atomic and idempotent",
  { timeout: 180000 },
  async () => {
    const mongoUri = process.env.MONGODB_TEST_URI;
    assert.ok(mongoUri, "MONGODB_TEST_URI is required. Configure it in your local .env file.");

    const userIds: Types.ObjectId[] = [];
    const productIds: Types.ObjectId[] = [];
    let connected = false;

    try {
      await mongoose.connect(mongoUri, {
        dbName: DATABASE_NAME,
        serverSelectionTimeoutMS: 10000,
        appName: "handmade-store-seller-finance-integration-tests",
      });
      connected = true;
      assert.equal(mongoose.connection.name, DATABASE_NAME);

      await Promise.all([
        User.init(),
        Product.init(),
        Order.init(),
        SellerWallet.init(),
        SellerFinancialLedger.init(),
        SellerPayout.init(),
      ]);

      const runId = randomUUID();
      let sequence = 0;
      const makeUser = async (role: "seller" | "customer" | "admin") => {
        sequence += 1;
        const user = await User.create({
          name: `Finance ${role} ${sequence}`,
          email: `${runId}-${sequence}@example.test`,
          role,
          isBlocked: false,
        });
        userIds.push(user._id);
        return user;
      };

      const seller = await makeUser("seller");
      const customer = await makeUser("customer");
      const admin = await makeUser("admin");

      const product = await Product.create({
        sellerId: seller._id,
        name: "Finance Test Jute Basket",
        description: "A handmade item used by seller finance integration tests.",
        category: "finance-test",
        price: 175.25,
        stock: 5,
        imageUrl: "https://example.test/finance-product.jpg",
      });
      productIds.push(product._id);

      const createOrderRecord = async (
        status: "approved" | "completed",
        total: number,
        suffix: string
      ) => {
        const now = new Date();
        const order = await Order.create({
          customerId: customer._id,
          sellerId: seller._id,
          items: [{
            productId: product._id,
            name: product.name,
            price: total,
            quantity: 1,
          }],
          total,
          address: ADDRESS,
          phone: PHONE,
          status,
          statusHistory: [
            { status: "paid", actorId: customer._id, note: "Payment verified.", at: now },
            ...(status === "approved"
              ? [{ status: "approved" as const, actorId: seller._id, note: "Seller approved.", at: now }]
              : [{ status: "completed" as const, actorId: seller._id, note: "Legacy completed sale.", at: now }]),
          ],
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          payment: {
            transactionId: `FIN-${suffix}-${randomUUID().slice(0, 8)}`,
            status: "paid",
            amount: total,
            currency: "BDT",
            paidAt: now,
            bankTransactionId: `BANK-${suffix}-${randomUUID().slice(0, 8)}`,
            auditHistory: [],
          },
        });
        return order;
      };

      const earningOrder = await createOrderRecord("approved", 175.25, "EARNING");
      const finance = createSellerFinanceService();

      // The approved -> completed transition creates the immutable credit in
      // the same transaction as the order status change.
      const completed = await updateOrderStatus(
        seller._id.toString(),
        "seller",
        earningOrder._id.toString(),
        { status: "completed" }
      );
      assert.equal(completed.status, "completed");

      let summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 175.25);
      assert.equal(summary.lifetimeEarnings, 175.25);
      assert.equal(summary.reservedBalance, 0);

      let ledger = await finance.listLedger(seller._id.toString(), {
        page: 1,
        limit: 100,
      });
      assert.equal(ledger.pagination.total, 1);
      assert.equal(ledger.entries[0]?.type, "order_earning");
      assert.equal(ledger.entries[0]?.amount, 175.25);

      // Legacy completed orders can be safely backfilled. The already
      // credited order is detected by its deterministic event key.
      await createOrderRecord("completed", 60, "LEGACY");
      const reconciliation = await finance.reconcileCompletedEarnings(
        admin._id.toString(),
        { limit: 100 }
      );
      assert.equal(reconciliation.scanned, 2);
      assert.equal(reconciliation.credited, 1);
      assert.equal(reconciliation.alreadyRecorded, 1);
      assert.equal(reconciliation.hasMore, false);

      const liveEarning = await SellerFinancialLedger.findOne({
        eventKey: `order:${earningOrder._id.toString()}:earning`,
      }).lean();
      const legacyOrder = await Order.findOne({
        total: 60,
        status: "completed",
        sellerId: seller._id,
      }).lean();
      assert.ok(legacyOrder);
      const reconciledEarning = await SellerFinancialLedger.findOne({
        eventKey: `order:${legacyOrder._id.toString()}:earning`,
      }).lean();
      assert.equal(liveEarning?.actorId?.toString(), seller._id.toString());
      assert.equal(reconciledEarning?.actorId?.toString(), admin._id.toString());

      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 235.25);
      assert.equal(summary.lifetimeEarnings, 235.25);

      const firstRequestKey = randomUUID();
      const firstPayoutInput = {
        amount: 50.25,
        requestKey: firstRequestKey,
        method: "bkash" as const,
        accountName: "Finance Seller",
        accountNumber: "01700000000",
      };

      const firstRequest = await finance.createPayout(
        seller._id.toString(),
        firstPayoutInput
      );
      assert.equal(firstRequest.payout.status, "requested");
      assert.equal(firstRequest.payout.accountNumberMasked, "*******0000");
      assert.equal(firstRequest.payout.accountNumber, undefined);
      assert.equal(firstRequest.idempotent, false);

      const repeatedRequest = await finance.createPayout(
        seller._id.toString(),
        { ...firstPayoutInput, accountNumber: "017-0000-0000" }
      );
      assert.equal(repeatedRequest.idempotent, true);
      assert.equal(repeatedRequest.payout.id, firstRequest.payout.id);
      assert.equal(await SellerPayout.countDocuments({ sellerId: seller._id }), 1);

      // Same idempotency key submitted concurrently must create one payout
      // and reserve the balance only once.
      const concurrentRequestKey = randomUUID();
      const concurrentIdempotentInput = {
        amount: 10,
        requestKey: concurrentRequestKey,
        method: "nagad" as const,
        accountName: "Finance Seller",
        accountNumber: "01800000000",
      };
      const sameKeyResults = await Promise.allSettled([
        finance.createPayout(seller._id.toString(), concurrentIdempotentInput),
        finance.createPayout(seller._id.toString(), concurrentIdempotentInput),
      ]);
      assert.equal(
        sameKeyResults.filter((result) => result.status === "fulfilled").length,
        2
      );
      const successfulSameKeyResults = sameKeyResults.filter(
        (result): result is PromiseFulfilledResult<
          Awaited<ReturnType<typeof finance.createPayout>>
        > => result.status === "fulfilled"
      );
      const sameKeyPayouts = successfulSameKeyResults.map(
        (result) => result.value.payout
      );
      assert.equal(sameKeyPayouts[0]?.id, sameKeyPayouts[1]?.id);
      assert.equal(
        await SellerPayout.countDocuments({
          sellerId: seller._id,
          requestKey: concurrentRequestKey,
        }),
        1
      );
      await finance.updateAdminPayout(
        admin._id.toString(),
        sameKeyPayouts[0]!.id,
        { action: "reject", note: "Release concurrent idempotency test payout." }
      );

      await assert.rejects(
        () => finance.createPayout(seller._id.toString(), {
          ...firstPayoutInput,
          amount: 55,
        }),
        (error: unknown) => error instanceof AppError && error.statusCode === 409
      );

      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 185);
      assert.equal(summary.reservedBalance, 50.25);

      const approved = await finance.updateAdminPayout(
        admin._id.toString(),
        firstRequest.payout.id,
        { action: "approve", note: "Seller payout details verified." }
      );
      assert.equal(approved.status, "approved");

      const paid = await finance.updateAdminPayout(
        admin._id.toString(),
        firstRequest.payout.id,
        {
          action: "mark_paid",
          note: "Bank transfer completed.",
          payoutReference: "BANK-SETTLEMENT-0001",
        }
      );
      assert.equal(paid.status, "paid");
      assert.equal(paid.payoutReference, "BANK-SETTLEMENT-0001");
      assert.deepEqual(
        paid.history.map((event) => event.action),
        ["requested", "approved", "paid"]
      );
      const storedPayout = await SellerPayout.findById(firstRequest.payout.id)
        .select("+accountNumber")
        .lean();
      assert.ok(storedPayout?.accountNumber.startsWith("v1."));
      assert.notEqual(storedPayout?.accountNumber, "01700000000");
      assert.equal(paid.accountNumber, undefined);

      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 185);
      assert.equal(summary.reservedBalance, 0);
      assert.equal(summary.paidOutTotal, 50.25);

      // Rejection releases the reservation to available funds exactly once.
      const rejectedRequest = await finance.createPayout(seller._id.toString(), {
        amount: 20,
        requestKey: randomUUID(),
        method: "nagad",
        accountName: "Finance Seller",
        accountNumber: "01800000000",
      });
      const rejected = await finance.updateAdminPayout(
        admin._id.toString(),
        rejectedRequest.payout.id,
        { action: "reject", note: "Destination details need correction." }
      );
      assert.equal(rejected.status, "rejected");
      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 185);
      assert.equal(summary.reservedBalance, 0);

      // Two simultaneous requests cannot reserve the same available money.
      const concurrentInputs = [randomUUID(), randomUUID()].map((requestKey) => ({
        amount: 120,
        requestKey,
        method: "bkash" as const,
        accountName: "Finance Seller",
        accountNumber: "01700000000",
      }));
      const concurrent = await Promise.allSettled(
        concurrentInputs.map((input) =>
          finance.createPayout(seller._id.toString(), input)
        )
      );
      assert.equal(concurrent.filter((result) => result.status === "fulfilled").length, 1);
      assert.equal(concurrent.filter((result) => result.status === "rejected").length, 1);

      const successfulConcurrent = concurrent.find(
        (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof finance.createPayout>>> =>
          result.status === "fulfilled"
      );
      assert.ok(successfulConcurrent);
      await finance.updateAdminPayout(
        admin._id.toString(),
        successfulConcurrent.value.payout.id,
        { action: "reject", note: "Concurrency test reservation released." }
      );
      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 185);
      assert.equal(summary.reservedBalance, 0);

      // A bank/mobile transfer reference cannot settle two payouts.
      const duplicateReferenceRequest = await finance.createPayout(
        seller._id.toString(),
        {
          amount: 185,
          requestKey: randomUUID(),
          method: "bank_transfer",
          accountName: "Finance Seller",
          accountNumber: "01700000000",
          bankName: "Eastern Bank",
        }
      );
      await finance.updateAdminPayout(
        admin._id.toString(),
        duplicateReferenceRequest.payout.id,
        { action: "approve", note: "Payout approved for reference collision test." }
      );
      await assert.rejects(
        () => finance.updateAdminPayout(
          admin._id.toString(),
          duplicateReferenceRequest.payout.id,
          {
            action: "mark_paid",
            note: "Attempt duplicate transfer reference.",
            payoutReference: "BANK-SETTLEMENT-0001",
          }
        ),
        (error: unknown) => error instanceof AppError && error.statusCode === 409
      );
      const stillApproved = await finance.getAdminPayout(
        admin._id.toString(),
        duplicateReferenceRequest.payout.id
      );
      assert.equal(stillApproved.status, "approved");
      // Keep this payout approved and reserved until after the refund.
      // The refund then creates a debit larger than the available balance.
      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 0);
      assert.equal(summary.reservedBalance, 185);

      await assert.rejects(
        () => finance.createPayout(seller._id.toString(), {
          amount: 1000,
          requestKey: randomUUID(),
          method: "bkash",
          accountName: "Finance Seller",
          accountNumber: "01700000000",
        }),
        (error: unknown) => error instanceof AppError && error.statusCode === 409
      );

      // Confirm an actual gateway refund after the seller earning exists.
      await Order.updateOne(
        { _id: earningOrder._id },
        {
          $set: {
            "payment.status": "refund_due",
            "payment.refund": {
              status: "processing",
              amount: 25.25,
              currency: "BDT",
              reason: "Approved partial refund.",
              refundTransactionId: "HMR-SELLER-FINANCE",
              refundReferenceId: "REF-SELLER-FINANCE",
              reference: "REF-SELLER-FINANCE",
              gatewayStatus: "processing",
              requestedAt: new Date(),
              updatedAt: new Date(),
            },
          },
        }
      );

      const adminPayment = createAdminPaymentService({
        gateway: {
          initiateRefund: async () => {
            throw new Error("Refund initiation is not used in this check test.");
          },
          queryRefund: async (input) => ({
            refundReferenceId: input.refundReferenceId,
            bankTransactionId: input.bankTransactionId ?? earningOrder.payment.bankTransactionId ?? "BANK",
            status: "refunded",
            initiatedAt: "2026-12-24 10:00:00",
            refundedAt: "2026-12-24 12:00:00",
            errorReason: null,
          }),
        },
      });

      const refundResult = await adminPayment.updateRefundStatus(
        admin._id.toString(),
        earningOrder._id.toString(),
        { action: "check", note: "Confirm gateway refund." }
      );
      assert.equal(refundResult.payment.status, "refunded");

      // Rechecking a gateway-confirmed refund must not debit the seller twice.
      await adminPayment.updateRefundStatus(
        admin._id.toString(),
        earningOrder._id.toString(),
        { action: "check", note: "Confirm already completed refund." }
      );

      // Refund debt blocks an already-approved reserved payout from being
      // marked paid. Rejecting it releases the funds back to available balance.
      await assert.rejects(
        () => finance.updateAdminPayout(
          admin._id.toString(),
          duplicateReferenceRequest.payout.id,
          {
            action: "mark_paid",
            note: "Attempt settlement while refund debt is outstanding.",
            payoutReference: "BANK-SETTLEMENT-0002",
          }
        ),
        (error: unknown) => error instanceof AppError && error.statusCode === 409
      );
      const debtBlockedPayout = await finance.getAdminPayout(
        admin._id.toString(),
        duplicateReferenceRequest.payout.id
      );
      assert.equal(debtBlockedPayout.status, "approved");
      await finance.updateAdminPayout(
        admin._id.toString(),
        duplicateReferenceRequest.payout.id,
        { action: "reject", note: "Release payout while refund debit is outstanding." }
      );

      summary = await finance.getEarnings(seller._id.toString());
      assert.equal(summary.availableBalance, 159.75);
      assert.equal(summary.refundedTotal, 25.25);
      assert.equal(summary.paidOutTotal, 50.25);

      ledger = await finance.listLedger(seller._id.toString(), {
        page: 1,
        limit: 100,
      });
      assert.equal(ledger.pagination.total, 13);
      assert.equal(
        ledger.entries.filter((entry) => entry.type === "refund_debit").length,
        1
      );
      assert.equal(
        ledger.entries.filter((entry) => entry.type === "payout_paid").length,
        1
      );

      const adminList = await finance.listAdminPayouts(admin._id.toString(), {
        page: 1,
        limit: 100,
      });
      assert.equal(adminList.pagination.total, 5);
      const adminDetail = await finance.getAdminPayout(admin._id.toString(), firstRequest.payout.id);
      assert.equal(adminDetail.accountNumber, "01700000000");

      const auditEvents = await SellerPayout.findById(firstRequest.payout.id).lean();
      assert.deepEqual(
        auditEvents?.history.map((event) => event.action),
        ["requested", "approved", "paid"]
      );

      // Non-seller accounts cannot inspect seller balances.
      await assert.rejects(
        () => finance.getEarnings(customer._id.toString()),
        (error: unknown) => error instanceof AppError && error.statusCode === 404
      );

      console.log(`Seller finance checks used isolated database: ${DATABASE_NAME}`);
    } finally {
      if (connected) {
        try {
          await Promise.all([
            SellerFinancialLedger.deleteMany({ sellerId: { $in: userIds } }),
            SellerPayout.deleteMany({ sellerId: { $in: userIds } }),
            SellerWallet.deleteMany({ sellerId: { $in: userIds } }),
            Order.deleteMany({
              $or: [
                { customerId: { $in: userIds } },
                { sellerId: { $in: userIds } },
              ],
            }),
            Product.deleteMany({ _id: { $in: productIds } }),
            User.deleteMany({ _id: { $in: userIds } }),
          ]);
        } finally {
          await mongoose.connection.dropDatabase();
          await mongoose.disconnect();
        }
      }
    }
  }
);
