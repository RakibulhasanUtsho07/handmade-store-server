import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adminPayoutsQuerySchema,
  createSellerPayoutSchema,
  reconcileSellerEarningsSchema,
  sellerLedgerQuerySchema,
  sellerPayoutsQuerySchema,
  updateSellerPayoutSchema,
} from "../src/validators/seller-finance.validators.js";

const validPayout = {
  amount: 125.5,
  requestKey: "4ad8fb3d-7711-4c77-96ee-7e6aaedcda9d",
  method: "bkash" as const,
  accountName: "Artisan Owner",
  accountNumber: "01700000000",
};

test("seller payout validator accepts a valid mobile wallet payout request", () => {
  const parsed = createSellerPayoutSchema.parse(validPayout);
  assert.equal(parsed.amount, 125.5);
  assert.equal(parsed.method, "bkash");
});

test("seller payout validator requires valid UUID idempotency keys and positive paisa precision", () => {
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, requestKey: "not-a-uuid" }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, amount: 0 }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, amount: 1.001 }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, amount: 0.000000005 }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, amount: 100000001 }).success, false);
});

test("bank transfers require a bank name and mobile wallets reject one", () => {
  assert.equal(createSellerPayoutSchema.safeParse({
    ...validPayout,
    method: "bank_transfer",
  }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({
    ...validPayout,
    bankName: "Bangladesh Bank",
  }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({
    ...validPayout,
    method: "bank_transfer",
    bankName: "Eastern Bank",
  }).success, true);
});

test("payout destination and note reject unsafe or unbounded values", () => {
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, accountNumber: "0170ABC0000" }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, accountNumber: "+++++" }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, accountName: "A" }).success, false);
  assert.equal(createSellerPayoutSchema.safeParse({ ...validPayout, unexpected: true }).success, false);
});

test("admin payout actions require a transfer reference only for mark_paid", () => {
  assert.equal(updateSellerPayoutSchema.safeParse({ action: "approve", note: "Documents verified." }).success, true);
  assert.equal(updateSellerPayoutSchema.safeParse({ action: "reject", note: "Account information is invalid." }).success, true);
  assert.equal(updateSellerPayoutSchema.safeParse({ action: "mark_paid", note: "Transfer completed." }).success, false);
  assert.equal(updateSellerPayoutSchema.safeParse({
    action: "mark_paid",
    note: "Transfer completed.",
    payoutReference: "BANK-REF-2026-001",
  }).success, true);
  assert.equal(updateSellerPayoutSchema.safeParse({
    action: "approve",
    note: "Documents verified.",
    payoutReference: "UNEXPECTED",
  }).success, false);
});

test("finance query validators apply pagination defaults and reject unknown inputs", () => {
  assert.deepEqual(sellerLedgerQuerySchema.parse({}), { page: 1, limit: 25 });
  assert.deepEqual(sellerPayoutsQuerySchema.parse({}), { page: 1, limit: 20 });
  assert.deepEqual(adminPayoutsQuerySchema.parse({}), { page: 1, limit: 20 });
  assert.equal(sellerLedgerQuerySchema.safeParse({ limit: 500 }).success, false);
  assert.equal(sellerLedgerQuerySchema.safeParse({ type: "payout_paid" }).success, true);
  assert.equal(sellerPayoutsQuerySchema.safeParse({ status: "processing" }).success, false);
  assert.equal(adminPayoutsQuerySchema.safeParse({ sellerId: "invalid" }).success, false);
});

test("earnings reconciliation accepts bounded batches and valid cursors only", () => {
  assert.deepEqual(reconcileSellerEarningsSchema.parse({}), { limit: 250 });
  assert.equal(reconcileSellerEarningsSchema.safeParse({ limit: 501 }).success, false);
  assert.equal(reconcileSellerEarningsSchema.safeParse({ afterOrderId: "bad" }).success, false);
});
